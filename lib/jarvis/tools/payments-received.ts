import 'server-only'

import { z } from 'zod'
import type { ToolDefinition } from '../types'
import { hasPermission } from '@/lib/auth/authorization'
import { loadViewerState } from '@/lib/store-viewer-state.server'
import { posTenders } from '@/lib/pos-tenders'
import { normaliseMethod, receiptsInPeriod, summarisePayments } from '../payments-summary'

const inputSchema = z.object({
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  customer: z.string().max(100).optional(),
  method: z.string().max(30).optional(),
})

type Row = Record<string, any>
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v : [])

export const paymentsReceivedTool: ToolDefinition = {
  name: 'payments_received',
  description:
    'Money received (recorded payments) in a date range — the revenue-received figure, the same as the dashboard\'s Revenue. Reads the payments recorded on customer invoices '
    + '(POS sales, repairs, sale invoices) on the day each came in, plus deposits taken. Returns revenue received, how much of it was paid from deposits/customer credit, '
    + 'deposits taken, new money in, and the split by payment method (cash, M-Pesa, bank, card, cheque), by source, by day and by customer, and the largest payments. '
    + 'Use for "revenue", "collections", "how much did we receive", "M-Pesa this week". Read-only.',
  inputSchema: {
    type: 'object',
    properties: {
      fromDate: { type: 'string', description: 'Start date YYYY-MM-DD (Nairobi), the day the payment was received' },
      toDate: { type: 'string', description: 'End date YYYY-MM-DD (Nairobi), included' },
      customer: { type: 'string', description: 'Optional customer or company name (part of it is enough)' },
      method: { type: 'string', description: 'Optional method: cash, mpesa, bank_transfer, card, cheque' },
    },
    required: ['fromDate', 'toDate'],
  },
  requiredModule: 'accounting',
  requiredPermission: null,
  mutates: false,
  run: async (ctx, rawInput) => {
    const input = inputSchema.parse(rawInput)
    if (!hasPermission(ctx.user, 'recordPayment')) {
      return { ok: false, message: 'Payments received needs finance access (record payments). A Director or Finance can help.' }
    }
    if (input.fromDate > input.toDate) {
      return { ok: false, message: 'Invalid date range: fromDate must be on or before toDate.' }
    }

    // The same rows the dashboard and Cashbook read for this user.
    const state = await loadViewerState(ctx.user as never, ['deed_invoices', 'deed_deposits', 'deed_posOrders'])
    const posByInvoice = new Map<string, Row>()
    for (const o of rows(state.deed_posOrders)) if (o?.invoiceRef) posByInvoice.set(String(o.invoiceRef), o)
    const tendersOf = (inv: Row) => {
      const order = posByInvoice.get(String(inv.ref))
      if (!order) return undefined
      const credit = Number(order.customerCreditAmount) || 0
      return [
        ...posTenders(order as never).map(t => ({ method: t.method === 'bank' ? 'bank_transfer' : t.method, amount: t.amount })),
        ...(credit > 0 ? [{ method: 'customer_credit', amount: credit }] : []),
      ]
    }

    let received = receiptsInPeriod(rows(state.deed_invoices), rows(state.deed_deposits), input.fromDate, input.toDate, tendersOf)
    if (input.customer) {
      const q = input.customer.toLowerCase()
      received = received.filter(r => r.customer.toLowerCase().includes(q))
    }
    if (input.method) {
      const m = normaliseMethod(input.method)
      received = received.filter(r => r.method === m)
    }

    return {
      ok: true,
      fromDate: input.fromDate,
      toDate: input.toDate,
      ...(input.customer ? { customer: input.customer } : {}),
      ...(input.method ? { method: normaliseMethod(input.method) } : {}),
      ...summarisePayments(received),
      explain:
        'revenueReceived = payments recorded on customer invoices in the period, on the day received (the dashboard Revenue figure); POS sales count on their sale date. '
        + 'paidFromCredit = part of that paid from deposits or customer credit received earlier (not new money). depositsTaken = deposit/lay-by payments taken in the period (money in, not yet revenue). '
        + 'newMoneyIn = revenueReceived − paidFromCredit + depositsTaken. byMethod and bySource cover new money only.',
    }
  },
}
