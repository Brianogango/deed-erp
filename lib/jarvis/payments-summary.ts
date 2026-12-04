/**
 * Money received in a period, for Dia, worked out from the same records and
 * rules as the dashboard's Revenue and the Cashbook. Pure.
 *
 * - Revenue received: payments on posted customer invoices, each on the day
 *   it came in (lib/dashboard/invoice-figures.ts receiptsOf). A POS sale is
 *   paid at the till, so it counts on its sale date. Reversed payments are
 *   not money received. This equals the dashboard's Revenue for the period.
 * - Part of that may be paid from a deposit or customer credit: the money
 *   came in earlier, so it is shown, but not counted again as new money.
 * - Deposits taken (lay-by / advance payments) are money in, but not yet
 *   revenue; they become revenue when applied to an invoice.
 */
import { invoiceDocState } from '@/lib/odoo-sales-flow'
import { nairobiDay } from '@/lib/dashboard/invoice-figures'

export type ReceivedRow = {
  date: string
  amount: number
  method: string
  /** POS sale, Repair, Sale order invoice, Invoice, Deposit. */
  source: string
  customer: string
  docRef: string
  reference?: string
  /** Paid from a deposit or customer credit received earlier. */
  fromCredit: boolean
  isDeposit: boolean
}

const r2 = (n: number) => Math.round(n * 100) / 100
const num = (v: unknown) => Number(v) || 0

/** Methods that move money already received instead of bringing new money. */
export function isCreditMethod(method: string): boolean {
  return /credit|deposit|advance|offset|wallet|points|loyalty/.test(method)
}

/** One spelling per method: "M-Pesa" and "mpesa" are the same. */
export function normaliseMethod(method: unknown): string {
  const m = String(method ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (!m) return 'not recorded'
  if (m === 'm_pesa' || m === 'mpesa' || m === 'mpesa_till' || m === 'mpesa_paybill') return 'mpesa'
  if (m === 'bank' || m === 'eft' || m === 'transfer' || m === 'rtgs') return 'bank_transfer'
  return m
}

export function paymentSource(inv: { isPosInvoice?: unknown; repairId?: unknown; saleOrderId?: unknown }): string {
  if (inv.isPosInvoice) return 'POS sale'
  if (inv.repairId) return 'Repair'
  if (inv.saleOrderId) return 'Sale order invoice'
  return 'Invoice'
}

type Row = Record<string, any>

/**
 * Receipts in [from, to] from the invoice and deposit lists. `posTenders`
 * gives the till tenders of a POS invoice that has no payment records (one
 * method, or a split such as cash + M-Pesa).
 */
export function receiptsInPeriod(
  invoices: Row[],
  deposits: Row[],
  from: string,
  to: string,
  posTenders?: (inv: Row) => Array<{ method: string; amount: number }> | undefined,
): ReceivedRow[] {
  const out: ReceivedRow[] = []
  const inRange = (d: string | null): d is string => !!d && d >= from && d <= to
  for (const inv of invoices) {
    if (!inv || inv.type === 'vendor_bill' || invoiceDocState(inv.status) !== 'posted') continue
    const base = { source: paymentSource(inv), customer: String(inv.partnerName ?? ''), docRef: String(inv.ref ?? ''), isDeposit: false }
    const live = (Array.isArray(inv.payments) ? inv.payments : []).filter((p: Row) => p && !p.reversedAt && !p.supplierRefund)
    if (live.length) {
      for (const p of live) {
        const date = nairobiDay(p.date)
        const amount = num(p.amount)
        if (!inRange(date) || !amount) continue
        const method = normaliseMethod(p.method)
        out.push({ ...base, date, amount, method, reference: p.reference, fromCredit: isCreditMethod(method) })
      }
      continue
    }
    // Paid with no payment records (POS sales, migrated invoices): the invoice date.
    const date = nairobiDay(inv.date)
    const amount = Math.min(num(inv.total), Math.max(0, num(inv.amountPaid)))
    if (!inRange(date) || amount <= 0) continue
    const tenders = (inv.isPosInvoice ? posTenders?.(inv) : undefined)?.filter(t => num(t.amount) > 0) ?? []
    const tenderTotal = tenders.reduce((s, t) => s + num(t.amount), 0)
    if (!tenders.length || tenderTotal <= 0) {
      out.push({ ...base, date, amount, method: 'not recorded', fromCredit: false })
      continue
    }
    // Split the paid amount over the tenders, in their proportions.
    for (const t of tenders) {
      const method = normaliseMethod(t.method)
      out.push({ ...base, date, amount: r2(amount * num(t.amount) / tenderTotal), method, fromCredit: isCreditMethod(method) })
    }
  }
  for (const dep of deposits) {
    for (const p of Array.isArray(dep?.payments) ? dep.payments : []) {
      const date = nairobiDay(p?.date)
      const amount = num(p?.amount)
      if (!inRange(date) || !amount) continue
      out.push({
        date, amount, method: normaliseMethod(p.method), source: 'Deposit', customer: String(dep.customerName ?? ''),
        docRef: String(dep.ref ?? ''), reference: p.ref, fromCredit: false, isDeposit: true,
      })
    }
  }
  return out
}

export type PaymentsSummary = {
  /** Equals the dashboard's Revenue for the period. */
  revenueReceived: number
  invoicePayments: number
  paidFromCredit: { amount: number; count: number }
  depositsTaken: { amount: number; count: number }
  /** New money: invoice payments not from credit, plus deposits taken. */
  newMoneyIn: number
  byMethod: Array<{ method: string; amount: number; count: number }>
  bySource: Array<{ source: string; amount: number; count: number }>
  byDay: Array<{ date: string; amount: number; count: number }>
  topCustomers: Array<{ customer: string; amount: number; count: number }>
  largest: ReceivedRow[]
}

function tally(rows: ReceivedRow[], key: (r: ReceivedRow) => string) {
  const m = new Map<string, { amount: number; count: number }>()
  for (const r of rows) {
    const k = key(r)
    const t = m.get(k) ?? { amount: 0, count: 0 }
    t.amount += r.amount
    t.count++
    m.set(k, t)
  }
  return [...m].map(([k, t]) => ({ k, amount: r2(t.amount), count: t.count }))
}

export function summarisePayments(rows: ReceivedRow[], opts: { topN?: number } = {}): PaymentsSummary {
  const invoiceRows = rows.filter(r => !r.isDeposit)
  const credit = invoiceRows.filter(r => r.fromCredit)
  const deposits = rows.filter(r => r.isDeposit)
  const cashIn = rows.filter(r => !r.fromCredit)
  const sum = (rs: ReceivedRow[]) => r2(rs.reduce((s, r) => s + r.amount, 0))
  const byAmount = (a: { amount: number }, b: { amount: number }) => b.amount - a.amount
  return {
    revenueReceived: sum(invoiceRows),
    invoicePayments: invoiceRows.length,
    paidFromCredit: { amount: sum(credit), count: credit.length },
    depositsTaken: { amount: sum(deposits), count: deposits.length },
    newMoneyIn: sum(cashIn),
    byMethod: tally(cashIn, r => r.method).map(({ k, ...t }) => ({ method: k, ...t })).sort(byAmount),
    bySource: tally(cashIn, r => r.source).map(({ k, ...t }) => ({ source: k, ...t })).sort(byAmount),
    byDay: tally(invoiceRows, r => r.date).map(({ k, ...t }) => ({ date: k, ...t })).sort((a, b) => a.date.localeCompare(b.date)),
    topCustomers: tally(invoiceRows, r => r.customer || 'Walk-in').map(({ k, ...t }) => ({ customer: k, ...t })).sort(byAmount).slice(0, opts.topN ?? 10),
    largest: [...invoiceRows].sort(byAmount).slice(0, 10),
  }
}
