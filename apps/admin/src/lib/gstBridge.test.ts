import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  computeComplianceScore,
  computeMsmeDueDate,
  deriveFinancialYear,
  deriveRetPeriod,
  deriveTaxRegime,
  normalizeFilingFrequency,
  normalizeGstStatus,
  normalizeInvoiceNo,
  validateIrnFormat,
  verifySupplierIrnForInbound,
  writePurchaseTaxInvoiceFromReceipt,
} from './gstBridge'

describe('gstBridge Phase 1 helpers', () => {
  it('normalizeInvoiceNo strips punctuation and trailing numeric zero-padding', () => {
    assert.equal(normalizeInvoiceNo('MN/PI-003377'), 'MNPI3377')
    assert.equal(normalizeInvoiceNo(' mn-pi/3377 '), 'MNPI3377')
    assert.equal(normalizeInvoiceNo('0005324'), '5324')
    assert.equal(normalizeInvoiceNo(''), '')
  })

  it('validateIrnFormat enforces strict 64-char hex', () => {
    const validIrn = 'a1b2c3d4'.repeat(8)
    assert.deepEqual(validateIrnFormat(validIrn), { valid: true, irn: validIrn })
    assert.equal(validateIrnFormat(validIrn.toUpperCase()).valid, true)
    assert.equal(validateIrnFormat('too-short').valid, false)
    assert.equal(validateIrnFormat('g'.repeat(64)).valid, false)
    assert.equal(validateIrnFormat('').valid, false)
  })

  it('deriveTaxRegime locks intra-state vs inter-state', () => {
    assert.equal(deriveTaxRegime('29', '29'), 'cgst_sgst')
    assert.equal(deriveTaxRegime('27', '29'), 'igst')
    assert.equal(deriveTaxRegime('7', '07'), 'cgst_sgst')
    assert.equal(deriveTaxRegime('', '29'), 'igst')
  })

  it('deriveFinancialYear and deriveRetPeriod handle April boundary', () => {
    assert.equal(deriveFinancialYear('2026-03-31'), '2025-26')
    assert.equal(deriveFinancialYear('2026-04-01'), '2026-27')
    assert.equal(deriveFinancialYear('2026-12-20'), '2026-27')
    assert.equal(deriveRetPeriod('2026-03-31'), '032026')
    assert.equal(deriveRetPeriod('2026-12-20'), '122026')
  })

  it('computeMsmeDueDate adds 45 days only for Micro and Small', () => {
    assert.equal(computeMsmeDueDate('2026-04-01', 'Micro'), '2026-05-16')
    assert.equal(computeMsmeDueDate('2026-04-01', 'Small'), '2026-05-16')
    assert.equal(computeMsmeDueDate('2026-04-01', 'Medium'), null)
    assert.equal(computeMsmeDueDate('2026-04-01', null), null)
  })

  it('computeComplianceScore scores timely filers higher than delayed ones', () => {
    const good = computeComplianceScore({
      compliance: {
        total_filed: 24,
        by_type: {
          'GSTR-1': { avg_filing_lag_days: 9, months_since_last_period: 1 },
          'GSTR-3B': { avg_filing_lag_days: 10, months_since_last_period: 1 },
        },
      },
    })
    const poor = computeComplianceScore({
      compliance: {
        total_filed: 4,
        by_type: {
          'GSTR-3B': { avg_filing_lag_days: 35, months_since_last_period: 6 },
        },
      },
    })
    assert.ok(good !== null && good >= 95)
    assert.ok(poor !== null && poor < 40)
  })

  it('normalizeFilingFrequency and normalizeGstStatus parse upstream values', () => {
    assert.equal(
      normalizeFilingFrequency({
        filing_preference: [
          { quarter: 'Q1', preference: 'Monthly' },
          { quarter: 'Q2', preference: 'Quarterly (QRMP)' },
        ],
      }),
      'Quarterly'
    )
    assert.equal(normalizeFilingFrequency({ filing_preference: [] }), 'Unknown')
    assert.equal(normalizeGstStatus('Active'), 'Active')
    assert.equal(normalizeGstStatus('Cancelled'), 'Cancelled')
    assert.equal(normalizeGstStatus('Suspended'), 'Suspended')
    assert.equal(normalizeGstStatus(''), 'Unknown')
  })

  it('verifySupplierIrnForInbound implements Fix #3 (format check + defer when no creds)', async () => {
    const bad = await verifySupplierIrnForInbound({
      supplierEinvoiceEnabled: true,
      supplierIrn: 'not-a-valid-irn',
      entity: null,
    })
    assert.equal(bad.ok, false)
    assert.equal(bad.status, 'invalid')

    const validIrn = '0123456789abcdef'.repeat(4)
    const deferred = await verifySupplierIrnForInbound({
      supplierEinvoiceEnabled: true,
      supplierIrn: validIrn,
      entity: { gstin: '29ABCDE1234F1Z5', encrypted_einv_creds: null },
    })
    assert.equal(deferred.ok, true)
    assert.equal(deferred.status, 'format_only_pending_2b')
    assert.equal(deferred.itcEligibility, 'eligible')

    const missing = await verifySupplierIrnForInbound({
      supplierEinvoiceEnabled: true,
      supplierIrn: '',
      entity: null,
    })
    assert.equal(missing.ok, true)
    assert.equal(missing.status, 'missing')
    assert.equal(missing.itcEligibility, 'blocked_no_irn')
  })

  it('writePurchaseTaxInvoiceFromReceipt passes FY & normalized key and handles duplicate 23505', async () => {
    const captured: any[] = []
    const mockSupabase = {
      from(table: string) {
        return {
          insert(payload: any) {
            captured.push({ table, payload })
            return {
              select() {
                return {
                  async single() {
                    if (captured.length === 1) {
                      return { data: { id: 'pti-1' }, error: null }
                    }
                    return { data: null, error: { code: '23505', message: 'duplicate key' } }
                  },
                }
              },
            }
          },
        }
      },
    }

    const first = await writePurchaseTaxInvoiceFromReceipt(mockSupabase, {
      supplierId: 'sup-1',
      entityGstin: '29abcde1234f1z5',
      supplierGstin: '27fghij5678k1z2',
      supplierInvNo: 'MN/PI-003377',
      supplierInvDate: '2026-04-15',
      irnVerificationStatus: 'format_only_pending_2b',
      itcEligibility: 'eligible',
      msmeCategory: 'Micro',
      lines: [
        {
          sku: 'SKU-1',
          hsn_code: '62064000',
          qty_accepted: 2,
          taxable_value: 1000,
          gst_rate: 5,
          igst: 50,
          cgst: 0,
          sgst: 0,
        },
      ],
    })
    assert.equal(first.success, true)
    assert.equal(captured[0].payload.fy, '2026-27')
    assert.equal(captured[0].payload.ret_period, '042026')
    assert.equal(captured[0].payload.normalized_inv_no, 'MNPI3377')
    assert.equal(captured[0].payload.msme_due_date, '2026-05-30')
    assert.equal(captured[0].payload.entity_gstin, '29ABCDE1234F1Z5')

    const dup = await writePurchaseTaxInvoiceFromReceipt(mockSupabase, {
      supplierId: 'sup-1',
      entityGstin: '29ABCDE1234F1Z5',
      supplierGstin: '27FGHIJ5678K1Z2',
      supplierInvNo: 'MNPI3377',
      supplierInvDate: '2026-05-02',
      irnVerificationStatus: 'not_required',
      itcEligibility: 'eligible',
      lines: [],
    })
    assert.equal(dup.success, false)
    assert.equal(dup.duplicate, true)
  })
})
