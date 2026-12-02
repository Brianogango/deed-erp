import { beforeEach, describe, expect, it, vi } from 'vitest'

// Credit with a supplier from overpaying a bill is used on a later bill of theirs,
// only when someone chooses to (never automatically when a bill is confirmed).

const SUPPLIER = '11111111-1111-4111-8111-111111111111'
const h = vi.hoisted(() => ({
  bill: null as any,
  advances: [] as any[],
  created: [] as any[],
  journals: [] as any[],
  invoiceUpdates: [] as any[],
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/fiscal-lock.server', () => ({ checkFiscalLock: vi.fn(async () => ({ ok: true })) }))
vi.mock('@/lib/finance-audit', () => ({ writeFinancialAuditInTx: vi.fn(async () => {}) }))
vi.mock('@/lib/server-store', () => ({ notifyStoreKeysChanged: vi.fn(async () => {}) }))
vi.mock('@/lib/documents-broadcast.server', () => ({ refreshInvoicesBlob: vi.fn(async () => {}) }))
vi.mock('@/lib/accounting/ensure-template-accounts', () => ({ ensureTemplateAccounts: vi.fn(async () => {}) }))
vi.mock('@/lib/accounting/journal-service', () => ({
  createJournalEntryInTx: vi.fn(async (_tx: unknown, j: any) => { h.journals.push(j); return { id: `jrn-${h.journals.length}` } }),
}))
vi.mock('@/lib/prisma', () => {
  const tx = {
    payment: {
      create: vi.fn(async ({ data }: any) => { const row = { id: `p-${h.created.length + 1}`, ...data }; h.created.push(row); return row }),
      update: vi.fn(async () => ({})),
    },
    paymentAllocation: { create: vi.fn(async () => ({})) },
    invoice: { update: vi.fn(async (a: any) => { h.invoiceUpdates.push(a); return {} }) },
  }
  return {
    default: {
      invoice: { findUnique: vi.fn(async () => h.bill) },
      purchaseOrder: { findUnique: vi.fn(async () => null) },
      payment: {
        findMany: vi.fn(async ({ where }: any) => {
          if (where.paymentType === 'vendor_advance') return h.advances.filter(a => String(a.notes).startsWith(where.notes.startsWith) && (!where.partnerId || a.partnerId === where.partnerId))
          return []
        }),
      },
      $transaction: async (fn: any) => fn(tx),
    },
  }
})

import { applyAdvancesToBill, supplierCreditOpen } from '@/lib/purchase/vendor-advance.server'

beforeEach(() => {
  h.created.length = 0; h.journals.length = 0; h.invoiceUpdates.length = 0
  h.bill = { id: 'bill-2', documentType: 'vendor_bill', totalAmount: 20000, amountPaid: 0, status: 'approved', paymentBlocked: false, clientId: SUPPLIER, purchaseOrderId: null, invoiceNumber: 'BILL/2026/0050', currencyCode: 'KES' }
  h.advances = [{
    id: 'adv-1', paymentType: 'vendor_advance', partnerId: SUPPLIER, amount: 5000, paidAt: new Date('2026-12-01'),
    notes: `supplier:${SUPPLIER} · Overpaid on BILL/2026/0042`, externalReference: 'BILL/2026/0042', paymentMethod: 'bank_transfer', reference: null, allocations: [],
  }]
})

describe('supplier credit from an overpaid bill', () => {
  it('shows what the supplier can still use', async () => {
    const prisma = (await import('@/lib/prisma')).default
    expect(await supplierCreditOpen(prisma as any, SUPPLIER)).toBe(5000)
    expect(await supplierCreditOpen(prisma as any, null)).toBe(0)
  })

  it('is not used when a bill is confirmed (no choice made)', async () => {
    expect(await applyAdvancesToBill('bill-2', 'u1')).toEqual({ applied: 0, billRef: 'BILL/2026/0050' })
    expect(h.created).toHaveLength(0)
  })

  it('pays a later bill when chosen: Dr Payables / Cr Advances to Suppliers', async () => {
    const result = await applyAdvancesToBill('bill-2', 'u1', { includeSupplierCredit: true })
    expect(result.applied).toBe(5000)
    expect(h.created[0]).toMatchObject({ invoiceId: 'bill-2', amount: 5000, reference: 'Credit from overpaying BILL/2026/0042' })
    expect(h.journals[0].lines[0]).toMatchObject({ debit: 5000, credit: 0 })
    expect(h.journals[0].lines[1]).toMatchObject({ accountLabel: '1934 - Advances to Suppliers', debit: 0, credit: 5000 })
    expect(h.invoiceUpdates[0].data.amountPaid).toBe(5000)
  })

  it('never uses more than the bill owes', async () => {
    h.bill = { ...h.bill, totalAmount: 3000 }
    const result = await applyAdvancesToBill('bill-2', 'u1', { includeSupplierCredit: true })
    expect(result.applied).toBe(3000)
  })
})
