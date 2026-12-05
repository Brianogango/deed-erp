import { describe, expect, it } from 'vitest'
import { etimsWasSent, reissueBlocker, revisableInPlaceProblem } from '@/lib/repair/invoice-reissue'

const clean = { amountPaid: 0, livePayments: 0, creditNotes: 0, etimsSent: false, fiscalLocked: false, isCustomerInvoice: true, cancelled: false }

describe('revisableInPlaceProblem', () => {
  it('allows an untouched booked invoice to be updated in place', () => {
    expect(revisableInPlaceProblem(clean)).toBeNull()
  })
  it('refuses once money, credit notes, KRA or a closed period are involved', () => {
    expect(revisableInPlaceProblem({ ...clean, amountPaid: 500 })).toMatch(/payments/)
    expect(revisableInPlaceProblem({ ...clean, livePayments: 1 })).toMatch(/payments/)
    expect(revisableInPlaceProblem({ ...clean, creditNotes: 1 })).toMatch(/credit note/)
    expect(revisableInPlaceProblem({ ...clean, etimsSent: true })).toMatch(/KRA/)
    expect(revisableInPlaceProblem({ ...clean, fiscalLocked: true })).toMatch(/period is closed/)
    expect(revisableInPlaceProblem({ ...clean, cancelled: true })).toMatch(/cancelled/)
    expect(revisableInPlaceProblem({ ...clean, isCustomerInvoice: false })).toMatch(/customer invoice/)
  })
})

describe('etimsWasSent', () => {
  it('reads the eTIMS fields', () => {
    expect(etimsWasSent({ etimsTransmissionStatus: 'not_required' })).toBe(false)
    expect(etimsWasSent({ etimsTransmissionStatus: 'transmitted' })).toBe(true)
    expect(etimsWasSent({ etimsInvoiceNumber: 'KRA123' })).toBe(true)
    expect(etimsWasSent({ etimsTransmittedAt: new Date() })).toBe(true)
  })
})

describe('reissueBlocker', () => {
  it('does not block a repair whose invoice was revised in place', () => {
    expect(reissueBlocker({ status: 'revised', invoiceId: 'x', invoiceRef: 'INV/1', previousTotal: 1000, revisedTotal: 1500, raisedAt: '2026-12-01' })).toBeNull()
  })
})
