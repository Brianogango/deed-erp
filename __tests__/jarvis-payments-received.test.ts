import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/store-viewer-state.server', () => ({ loadViewerState: vi.fn() }))

import { moneyReceivedByPeriod } from '@/lib/dashboard/invoice-figures'
import { isCreditMethod, normaliseMethod, receiptsInPeriod, summarisePayments } from '@/lib/jarvis/payments-summary'
import { isToolAllowedForRole } from '@/lib/jarvis/permissions'
import { getTool } from '@/lib/jarvis/tools'

const invoices = [
  // Paid in two parts: one last week, one this week (Nairobi days).
  { id: 'i1', ref: 'INV/1', type: 'customer_invoice', status: 'posted', partnerName: 'Acme', date: '2026-11-20', total: 50000, amountPaid: 50000,
    payments: [
      { id: 'p1', date: '2026-11-27T10:00:00.000Z', amount: 20000, method: 'mpesa' },
      { id: 'p2', date: '2026-11-30T22:30:00.000Z', amount: 30000, method: 'Bank Transfer' }, // 1 Dec in Nairobi
    ] },
  // Repair invoice paid from a deposit.
  { id: 'i2', ref: 'INV/2', type: 'customer_invoice', status: 'posted', partnerName: 'Jane', repairId: 'r1', date: '2026-12-01', total: 8000, amountPaid: 8000,
    payments: [{ id: 'p3', date: '2026-12-02', amount: 8000, method: 'deposit_apply' }] },
  // POS sale with no payment records, split cash + M-Pesa.
  { id: 'i3', ref: 'POS/7', type: 'customer_invoice', status: 'posted', isPosInvoice: true, partnerName: '', date: '2026-12-03', total: 10000, amountPaid: 10000 },
  // Reversed payment, draft invoice and a vendor bill never count.
  { id: 'i4', ref: 'INV/4', type: 'customer_invoice', status: 'posted', partnerName: 'Bob', date: '2026-12-01', total: 5000, amountPaid: 0,
    payments: [{ id: 'p4', date: '2026-12-02', amount: 5000, method: 'cash', reversedAt: '2026-12-02' }] },
  { id: 'i5', ref: 'INV/5', type: 'customer_invoice', status: 'draft', partnerName: 'X', date: '2026-12-01', total: 1000, amountPaid: 1000 },
  { id: 'i6', ref: 'BILL/1', type: 'vendor_bill', status: 'posted', partnerName: 'Supplier', date: '2026-12-01', total: 9000, amountPaid: 9000 },
]
const deposits = [{ ref: 'DEP/1', customerName: 'Mary', payments: [{ id: 'd1', date: '2026-12-02', amount: 4000, method: 'cash' }] }]
const tenders = (inv: any) => (inv.ref === 'POS/7' ? [{ method: 'cash', amount: 6000 }, { method: 'mpesa', amount: 4000 }] : undefined)

describe('payments received', () => {
  const thisWeek = summarisePayments(receiptsInPeriod(invoices, deposits, '2026-11-30', '2026-12-04', tenders))

  it('counts each payment on the day it came in, Nairobi time', () => {
    const lastWeek = summarisePayments(receiptsInPeriod(invoices, deposits, '2026-11-23', '2026-11-29', tenders))
    expect(lastWeek.revenueReceived).toBe(20000)
    expect(thisWeek.byDay.map(d => d.date)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03'])
  })
  it('separates credit-paid invoices and deposits from new money', () => {
    expect(thisWeek.revenueReceived).toBe(48000)
    expect(thisWeek.paidFromCredit).toEqual({ amount: 8000, count: 1 })
    expect(thisWeek.depositsTaken).toEqual({ amount: 4000, count: 1 })
    expect(thisWeek.newMoneyIn).toBe(44000)
  })
  it('splits by method and source, POS split tenders included', () => {
    expect(thisWeek.byMethod).toEqual([
      { method: 'bank_transfer', amount: 30000, count: 1 },
      { method: 'cash', amount: 10000, count: 2 },
      { method: 'mpesa', amount: 4000, count: 1 },
    ])
    expect(thisWeek.bySource.map(s => s.source)).toEqual(['Invoice', 'POS sale', 'Deposit'])
  })
  it('matches the dashboard Revenue figure', () => {
    // Dashboard on Friday 4 Dec: this week = 30 Nov – 4 Dec.
    expect(moneyReceivedByPeriod(invoices as never, '2026-12-04').week).toBe(thisWeek.revenueReceived)
  })
  it('names methods one way', () => {
    expect(normaliseMethod('M-Pesa')).toBe('mpesa')
    expect(normaliseMethod('Bank Transfer')).toBe('bank_transfer')
    expect(normaliseMethod('')).toBe('not recorded')
    expect(isCreditMethod('customer_credit')).toBe(true)
    expect(isCreditMethod('mpesa')).toBe(false)
  })
  it('is a finance tool', () => {
    expect(getTool('payments_received')).toBeTruthy()
    expect(isToolAllowedForRole('payments_received', 'director')).toBe(true)
    expect(isToolAllowedForRole('payments_received', 'finance_officer')).toBe(true)
    expect(isToolAllowedForRole('payments_received', 'sales_rep')).toBe(false)
    expect(isToolAllowedForRole('payments_received', 'technician')).toBe(false)
  })
})
