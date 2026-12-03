import { beforeEach, describe, expect, it, vi } from 'vitest'

// Paying more than a document owes: the extra becomes a credit (lib/accounting/overpayment.ts).
// Setup copied from invoice-withholding.test.ts.
//
// a posted invoice hydrated from Prisma carries status 'approved'/'invoiced'
// (see INVOICE_STATUS_MAP in the invoice route), which the UI badge and the
// "Register payment" button already treat as Posted. The payment guard must
// agree, otherwise the button appears but the payment is rejected.
//
// `invoiceDocState` is intentionally NOT mocked so the test exercises the real
// document-state projection the fix relies on.

const {
  mockRequireRole,
  mockCheckFiscalLock,
  mockFindUnique,
  mockFindFirst,
  mockUpdateInvoice,
  mockRecordPayment,
  mockLoadAppState,
  mockResolveMirror,
  mockPostJournal,
  mockNotify,
  mockGate,
  mockSod,
} = vi.hoisted(() => ({
  mockRequireRole: vi.fn(),
  mockCheckFiscalLock: vi.fn(),
  mockFindUnique: vi.fn(),
  mockFindFirst: vi.fn(),
  mockUpdateInvoice: vi.fn(),
  mockRecordPayment: vi.fn(),
  mockLoadAppState: vi.fn(),
  mockResolveMirror: vi.fn(),
  mockPostJournal: vi.fn(),
  mockNotify: vi.fn(),
  mockGate: vi.fn(),
  mockSod: vi.fn(),
}))

vi.mock('@/lib/auth/api', () => ({
  withApiErrorHandling: async (handler: () => Promise<any>) => {
    try {
      return await handler()
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500
      return new Response(JSON.stringify({ error: err?.message ?? 'error' }), { status })
    }
  },
  requireRole: mockRequireRole,
  requirePermission: mockRequireRole,
}))
vi.mock('@/lib/prisma', () => ({
  default: {
    invoice: { findUnique: mockFindUnique, update: mockUpdateInvoice },
    payment: { findFirst: mockFindFirst },
    client: { findUnique: vi.fn(async () => ({ name: 'Amani Traders' })) },
    accountCode: { findMany: vi.fn(async () => [{ code: '6519' }]) },
  },
}))
vi.mock('@/lib/finance-audit', () => ({ writeFinancialAudit: vi.fn(), writeFinancialAuditInTx: vi.fn() }))
vi.mock('@/lib/server-store', () => ({ loadAppState: mockLoadAppState }))
vi.mock('@/lib/finance-controls', () => ({
  canPostOrPayCustomerInvoice: mockGate,
  canPayOwnPostedInvoice: mockSod,
  DEFAULT_ADMIN_OFFICER_CUSTOMER_INVOICE_LIMIT_KES: 100_000,
}))
vi.mock('@/lib/fiscal-lock.server', () => ({ checkFiscalLock: mockCheckFiscalLock }))
vi.mock('@/lib/accounting/resolve-invoice-mirror', () => ({ resolveBlobInvoiceMirror: mockResolveMirror }))
vi.mock('@/lib/accounting/payment-allocations', () => ({ recordPaymentWithAllocations: mockRecordPayment }))
vi.mock('@/lib/accounting/invoice-journals', () => ({ postInvoicePaymentJournalToPrisma: mockPostJournal }))
vi.mock('@/lib/accounting/ensure-template-accounts', () => ({ ensureTemplateAccounts: vi.fn(async () => {}) }))
vi.mock('@/lib/notifications/business-events', () => ({ notifyInvoicePayment: vi.fn(async () => {}) }))
vi.mock('@/lib/finance/payment-receipt-notify', () => ({ notifyCustomerPaymentReceived: mockNotify }))
const { mockJournalInTx, mockAddCredit } = vi.hoisted(() => ({ mockJournalInTx: vi.fn(async (_tx: unknown, _j: any) => ({ id: 'jrn-x' })), mockAddCredit: vi.fn(async (_c: unknown) => {}) }))
vi.mock('@/lib/accounting/journal-service', () => ({ createJournalEntryInTx: mockJournalInTx }))
vi.mock('@/lib/accounting/customer-credit-balance.server', () => ({ addCustomerCreditBalance: mockAddCredit }))

import { POST } from '@/app/api/invoices/[id]/payments/route'
import { splitPayment } from '@/lib/accounting/overpayment'

const payReq = (body: unknown) => new Request('http://localhost/api/invoices/inv-1/payments', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
const params = { params: Promise.resolve({ id: 'inv-1' }) }
const invoice = (over: Record<string, unknown> = {}) => ({
  id: 'inv-1', status: 'approved', totalAmount: 45000, amountPaid: 0, paymentBlocked: false,
  invoiceNumber: 'INV/2026/0300', clientId: '11111111-1111-4111-8111-111111111111', currencyCode: 'KES', ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  mockRequireRole.mockResolvedValue({ id: 'u1', role: 'finance_officer', name: 'Fin' })
  mockCheckFiscalLock.mockResolvedValue({ ok: true })
  mockLoadAppState.mockResolvedValue({ deed_invoices: [], deed_systemSettings: {} })
  mockGate.mockReturnValue({ ok: true })
  mockSod.mockReturnValue({ ok: true })
  mockResolveMirror.mockResolvedValue({ type: 'customer_invoice', partnerName: 'Amani' })
  mockRecordPayment.mockResolvedValue({ payment: { id: 'pay-12345678', paidAt: new Date() }, allocations: [{ id: 'alloc-1' }] })
  mockFindUnique.mockResolvedValue(invoice())
})

describe('splitPayment', () => {
  it('applies the balance and keeps the rest as credit only when asked, for cash that moved', () => {
    expect(splitPayment({ amount: 50000, balance: 45000, method: 'bank_transfer', excess: 'credit' })).toEqual({ applied: 45000, credit: 5000, dropped: 0 })
    expect(splitPayment({ amount: 50000, balance: 45000, method: 'mpesa', excess: 'ignore' })).toEqual({ applied: 45000, credit: 0, dropped: 5000 })
    expect(splitPayment({ amount: 50000, balance: 45000, method: 'cash' })).toEqual({ applied: 45000, credit: 0, dropped: 5000 })
    expect(splitPayment({ amount: 40000, balance: 45000, method: 'cash', excess: 'credit' })).toEqual({ applied: 40000, credit: 0, dropped: 0 })
    // No cash moved: no extra money to keep.
    expect(splitPayment({ amount: 5000, balance: 1000, method: 'customer_credit', excess: 'credit' }).credit).toBe(0)
    expect(splitPayment({ amount: 5000, balance: 1000, method: 'withheld_vat', excess: 'credit' }).credit).toBe(0)
    expect(splitPayment({ amount: 5000, balance: 1000, method: 'paid_to_rider', excess: 'credit' }).credit).toBe(0)
  })
})

describe('customer pays more than the invoice', () => {
  it('settles the invoice and books the extra as customer credit, in the same transaction', async () => {
    const res = await POST(payReq({ amount: 50000, paymentMethod: 'bank_transfer', excess: 'credit' }), params)
    expect(res.status).toBe(200)
    expect((await res.json()).credit).toBe(5000)
    const opts = mockRecordPayment.mock.calls[0][0]
    expect(opts.amount).toBe(45000)
    expect(opts.allocations).toEqual([{ invoiceId: 'inv-1', amount: 45000 }])
    const receipt = opts.journal('pay-1')
    expect(receipt.lines[0]).toMatchObject({ accountLabel: '2201 - ABSA Bank', debit: 45000 })
    expect(receipt.lines[1]).toMatchObject({ accountLabel: '1800 - Accounts Receivable', credit: 45000 })
    // The extra journal is posted inside the payment's transaction.
    const tx = { taxTransaction: { create: vi.fn() } }
    await opts.audit(tx, { id: 'pay-12345678', paymentMethod: 'bank_transfer' }, [])
    const extra = mockJournalInTx.mock.calls[0][1]
    expect(extra.lines[0]).toMatchObject({ accountLabel: '2201 - ABSA Bank', debit: 5000, credit: 0 })
    expect(extra.lines[1]).toMatchObject({ accountLabel: '3313 - Customer Credits', debit: 0, credit: 5000 })
    // And listed where "Apply credit" and refunds read it.
    expect(mockAddCredit).toHaveBeenCalledWith(expect.objectContaining({ amount: 5000, sourceType: 'overpayment', customerName: 'Amani Traders', sourceInvoiceRef: 'INV/2026/0300' }))
  })

  it('records only the balance when the extra was handed back, or when nothing is said', async () => {
    for (const excess of ['ignore', undefined]) {
      vi.clearAllMocks()
      mockRecordPayment.mockResolvedValue({ payment: { id: 'pay-12345678', paidAt: new Date() }, allocations: [] })
      mockFindUnique.mockResolvedValue(invoice())
      mockRequireRole.mockResolvedValue({ id: 'u1', role: 'finance_officer', name: 'Fin' })
      mockCheckFiscalLock.mockResolvedValue({ ok: true }); mockGate.mockReturnValue({ ok: true }); mockSod.mockReturnValue({ ok: true })
      mockLoadAppState.mockResolvedValue({ deed_invoices: [], deed_systemSettings: {} }); mockResolveMirror.mockResolvedValue({})
      const res = await POST(payReq({ amount: 50000, paymentMethod: 'cash', ...(excess ? { excess } : {}) }), params)
      expect((await res.json()).credit).toBe(0)
      const opts = mockRecordPayment.mock.calls[0][0]
      expect(opts.amount).toBe(45000)
      await opts.audit({ taxTransaction: { create: vi.fn() } }, { id: 'pay-12345678' }, [])
      expect(mockJournalInTx).not.toHaveBeenCalled()
      expect(mockAddCredit).not.toHaveBeenCalled()
    }
  })
})

describe('we pay a supplier more than the bill', () => {
  it('settles the bill and books the extra as an advance to that supplier', async () => {
    mockFindUnique.mockResolvedValue(invoice({ documentType: 'vendor_bill', invoiceNumber: 'BILL/2026/0042' }))
    const res = await POST(payReq({ amount: 50000, paymentMethod: 'bank_transfer', excess: 'credit' }), params)
    expect((await res.json()).credit).toBe(5000)
    const opts = mockRecordPayment.mock.calls[0][0]
    expect(opts.amount).toBe(45000)
    expect(opts.paymentType).toBe('vendor_payment')
    const create = vi.fn(async ({ data }: any) => ({ id: 'adv-abcdef12', ...data }))
    const update = vi.fn()
    await opts.audit({ payment: { create, update }, taxTransaction: { create: vi.fn() } }, { id: 'pay-12345678', paymentMethod: 'bank_transfer', bankAccountId: null }, [])
    expect(create.mock.calls[0][0].data).toMatchObject({
      amount: 5000, paymentType: 'vendor_advance', partnerId: '11111111-1111-4111-8111-111111111111',
      notes: 'supplier:11111111-1111-4111-8111-111111111111 · Overpaid on BILL/2026/0042',
    })
    const extra = mockJournalInTx.mock.calls[0][1]
    expect(extra.lines[0]).toMatchObject({ accountLabel: '1934 - Advances to Suppliers', debit: 5000 })
    expect(extra.lines[1]).toMatchObject({ accountLabel: '2201 - ABSA Bank', credit: 5000 })
    expect(update).toHaveBeenCalledWith({ where: { id: 'adv-abcdef12' }, data: { journalId: 'jrn-x', postingStatus: 'posted' } })
    expect(mockAddCredit).not.toHaveBeenCalled()
  })
})
