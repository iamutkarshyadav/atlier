import test from 'node:test'
import assert from 'node:assert/strict'
import {
  evaluateAsnException,
  evaluateBoltException,
  evaluateWaveException,
  filterExceptions,
  formatAgeLabel,
  sortExceptions,
  summarizeExceptions,
} from './exceptions'

test('formatAgeLabel formats minutes, hours, and days cleanly', () => {
  assert.equal(formatAgeLabel(18), '18m')
  assert.equal(formatAgeLabel(60), '1h')
  assert.equal(formatAgeLabel(95), '1h 35m')
  assert.equal(formatAgeLabel(1500), '1d 1h')
})

test('evaluateBoltException returns null under 30m, warning at 35m, critical at 50m', () => {
  const now = Date.parse('2026-12-20T12:00:00Z')
  assert.equal(
    evaluateBoltException({
      id: '1',
      orderNumber: 'ORD-1',
      status: 'out_for_delivery',
      locationId: 'loc-1',
      locationCode: 'BLR-WH01',
      anchorIso: '2026-12-20T11:45:00Z',
      nowMs: now,
    }),
    null
  )
  const warn = evaluateBoltException({
    id: '2',
    orderNumber: 'ORD-2',
    status: 'out_for_delivery',
    locationId: 'loc-1',
    locationCode: 'BLR-WH01',
    anchorIso: '2026-12-20T11:25:00Z',
    nowMs: now,
  })
  assert.equal(warn?.severity, 'warning')
  assert.equal(warn?.slaLabel, '10m left')

  const crit = evaluateBoltException({
    id: '3',
    orderNumber: 'ORD-3',
    status: 'out_for_delivery',
    locationId: 'loc-1',
    locationCode: 'BLR-WH01',
    anchorIso: '2026-12-20T11:10:00Z',
    courierName: 'Arjun',
    nowMs: now,
  })
  assert.equal(crit?.severity, 'critical')
  assert.equal(crit?.slaLabel, '5m past 45m SLA')
})

test('evaluateWaveException uses tighter SLA for bolt_sla waves', () => {
  const now = Date.parse('2026-12-20T12:00:00Z')
  const boltWave = evaluateWaveException({
    id: 'w1',
    waveNumber: 'WAVE-1',
    waveType: 'bolt_sla',
    status: 'open',
    locationId: 'loc-1',
    locationCode: 'BLR-WH01',
    anchorIso: '2026-12-20T11:15:00Z',
    nowMs: now,
  })
  assert.equal(boltWave?.severity, 'critical')

  const batchWave = evaluateWaveException({
    id: 'w2',
    waveNumber: 'WAVE-2',
    waveType: 'batch',
    status: 'open',
    locationId: 'loc-1',
    locationCode: 'BLR-WH01',
    anchorIso: '2026-12-20T11:15:00Z',
    nowMs: now,
  })
  assert.equal(batchWave, null)
})

test('evaluateAsnException flags overdue ETAs accurately', () => {
  const now = Date.parse('2026-12-20T12:00:00Z')
  const future = evaluateAsnException({
    id: 'a1',
    reference: 'ASN-1',
    asnStatus: 'expected',
    locationId: 'loc-1',
    locationCode: 'BLR-WH01',
    expectedArrivalAt: '2026-12-21T12:00:00Z',
    createdAt: '2026-12-19T12:00:00Z',
    nowMs: now,
  })
  assert.equal(future, null)

  const late = evaluateAsnException({
    id: 'a2',
    reference: 'ASN-2',
    asnStatus: 'expected',
    locationId: 'loc-1',
    locationCode: 'BLR-WH01',
    expectedArrivalAt: '2026-12-18T10:00:00Z',
    createdAt: '2026-12-17T10:00:00Z',
    nowMs: now,
  })
  assert.equal(late?.severity, 'critical')
})

test('sortExceptions, filterExceptions, and summarizeExceptions agree', () => {
  const items = [
    evaluateBoltException({
      id: 'b1',
      orderNumber: 'ORD-WARN',
      status: 'out_for_delivery',
      locationId: 'loc-a',
      locationCode: 'BLR-WH01',
      anchorIso: '2026-12-20T11:25:00Z',
      nowMs: Date.parse('2026-12-20T12:00:00Z'),
    })!,
    evaluateBoltException({
      id: 'b2',
      orderNumber: 'ORD-CRIT',
      status: 'out_for_delivery',
      locationId: 'loc-b',
      locationCode: 'BOM-ST01',
      anchorIso: '2026-12-20T10:50:00Z',
      nowMs: Date.parse('2026-12-20T12:00:00Z'),
    })!,
  ]
  const sorted = sortExceptions(items)
  assert.equal(sorted[0]!.reference, 'ORD-CRIT')
  const summary = summarizeExceptions(sorted)
  assert.equal(summary.total, 2)
  assert.equal(summary.critical, 1)
  assert.equal(summary.warning, 1)
  assert.equal(summary.byCategory.bolt, 2)

  const filtered = filterExceptions(sorted, { locationId: 'loc-a', severity: 'warning' })
  assert.equal(filtered.length, 1)
  assert.equal(filtered[0]!.reference, 'ORD-WARN')
})
