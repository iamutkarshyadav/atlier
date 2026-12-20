import crypto from 'node:crypto'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  evaluateNoticeRadar,
  routeCreditNotesForGstr1,
  runFourWayMatchPure,
  verifyGstinWebhookSignature,
} from './gstOutwardUtils'

describe('Closed-Loop GST Phases 2-4 unit tests', () => {
  it('Phase 2: runFourWayMatchPure categorizes all 4 buckets and respects tolerance & QRMP', () => {
    const res = runFourWayMatchPure({
      tolerance: 2,
      inwardDebitNoteRefs: new Set(['inv-dbn']),
      bookInvoices: [
        {
          id: 'inv-match',
          supplier_gstin: '27AAPFU0939F1ZV',
          supplier_inv_no: 'MN/PI-003377',
          normalized_inv_no: 'MNPI3377',
          taxable_value: 1000,
          igst: 50,
          cgst: 0,
          sgst: 0,
          ret_period: '122026',
        },
        {
          id: 'inv-dbn',
          supplier_gstin: '27AAPFU0939F1ZV',
          supplier_inv_no: 'INV-2',
          normalized_inv_no: 'INV2',
          taxable_value: 500,
          igst: 25,
          cgst: 0,
          sgst: 0,
          ret_period: '122026',
        },
        {
          id: 'inv-qrmp',
          supplier_gstin: '24BBBBB1111B1Z6',
          supplier_inv_no: 'QRMP-1',
          normalized_inv_no: 'QRMP1',
          taxable_value: 2000,
          igst: 100,
          cgst: 0,
          sgst: 0,
          ret_period: '122026',
          supplier: { filing_frequency: 'Quarterly', name: 'QRMP Mill' },
        },
      ],
      gstnRows: [
        { stin: '27AAPFU0939F1ZV', inum: 'mn-pi/3377', idt: '01-12-2026', txval: 1001, iamt: 50.5, camt: 0, samt: 0, raw: {} },
        { stin: '27AAPFU0939F1ZV', inum: 'INV-2', idt: '02-12-2026', txval: 500, iamt: 25, camt: 0, samt: 0, raw: {} },
        { stin: '29GHOST0000A1Z5', inum: 'GHOST-9', idt: '03-12-2026', txval: 999, iamt: 0, camt: 50, samt: 50, raw: {} },
      ],
    })

    assert.equal(res.summary.matched, 1)
    assert.equal(res.summary.valueMismatch, 1) // flagged because of inwardDebitNoteRefs
    assert.equal(res.summary.missingInBooks, 1)
    assert.equal(res.summary.missingInGstn, 1)
    assert.equal(res.summary.qrmpPending, 1)
  })

  it('Fix #2: routeCreditNotesForGstr1 separates B2B cdnr, inter-state B2CL cdnur, and B2C b2cs netting', () => {
    const b2csMap = new Map([
      [
        '29:INTRA:12',
        { sply_ty: 'INTRA', rt: 12, typ: 'OE', pos: '29', txval: 10000, iamt: 0, camt: 600, samt: 600, csamt: 0 },
      ],
    ])
    const routed = routeCreditNotesForGstr1({
      sellerState: '29',
      b2csMap,
      creditNotes: [
        {
          note_no: 'CRN-B2B-1',
          note_date: '2026-12-10',
          counterparty_gstin: '27AAPFU0939F1ZV',
          is_inter_state: true,
          taxable_value: 1000,
          igst: 120,
          cgst: 0,
          sgst: 0,
        },
        {
          note_no: 'CRN-B2CL-1',
          note_date: '2026-12-11',
          counterparty_gstin: null,
          place_of_supply: '27',
          is_inter_state: true,
          taxable_value: 300000,
          igst: 36000,
          cgst: 0,
          sgst: 0,
        },
        {
          note_no: 'CRN-B2C-1',
          note_date: '2026-12-12',
          counterparty_gstin: null,
          place_of_supply: '29',
          is_inter_state: false,
          taxable_value: 1000,
          igst: 0,
          cgst: 60,
          sgst: 60,
        },
      ],
    })

    assert.equal(routed.cdnr.length, 1)
    assert.equal(routed.cdnur.length, 1)
    assert.equal(b2csMap.get('29:INTRA:12')?.txval, 9000)
    assert.equal(b2csMap.get('29:INTRA:12')?.camt, 540)
  })

  it('Phase 3: evaluateNoticeRadar detects DRC-01B, DRC-01C, and cancelled suppliers', () => {
    const clean = evaluateNoticeRadar({
      gstr1OutwardTax: 1200,
      gstr3bOutwardTax: 1200,
      gstr3bClaimedItc: 800,
      gstr2bAvailableItc: 900,
      ewbTaxableTurnover: 10000,
      gstr1TaxableTurnover: 10000,
      cancelledSupplierInvoices: [],
    })
    assert.equal(clean.pass, true)
    assert.equal(clean.blockers.length, 0)

    const blocked = evaluateNoticeRadar({
      gstr1OutwardTax: 1200,
      gstr3bOutwardTax: 1000,
      gstr3bClaimedItc: 1100,
      gstr2bAvailableItc: 900,
      ewbTaxableTurnover: 25000,
      gstr1TaxableTurnover: 10000,
      cancelledSupplierInvoices: [{ supplier_inv_no: 'BAD-1', supplier_gstin: '27CANCEL0001Z1' }],
    })
    assert.equal(blocked.pass, false)
    assert.equal(blocked.blockers.length, 3)
    assert.equal(blocked.warnings.length, 1)
  })

  it('Fix #6: verifyGstinWebhookSignature validates HMAC-SHA256 safely including length mismatch', () => {
    const secret = 'whsec_test_123456'
    const timestamp = '1767520000'
    const rawBody = '{"type":"monitoring.changes","events":[]}'
    const validSig =
      'sha256=' +
      crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')

    assert.equal(
      verifyGstinWebhookSignature({ secret, timestamp, rawBody, signatureHeader: validSig }),
      true
    )
    assert.equal(
      verifyGstinWebhookSignature({ secret, timestamp, rawBody: rawBody + ' ', signatureHeader: validSig }),
      false
    )
    assert.equal(
      verifyGstinWebhookSignature({ secret, timestamp, rawBody, signatureHeader: 'sha256=short' }),
      false
    )
    assert.equal(
      verifyGstinWebhookSignature({ secret: 'wrong', timestamp, rawBody, signatureHeader: validSig }),
      false
    )
  })
})
