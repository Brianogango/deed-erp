import 'server-only'

import { z } from 'zod'
import prisma from '@/lib/prisma'
import type { ToolDefinition } from '../types'
import { hasModuleAccess } from '@/lib/auth/access'
import { hasFullStoreContentAccess } from '@/lib/auth/authorization'
import { userCan } from '@/lib/auth/can'
import { analyseLines, repairQuoteLines, type AnalysedLine } from '../line-analysis'

const MAX_DOCS = 2000

const inputSchema = z.object({
  kind: z.enum(['invoice', 'quotation', 'repair_quote']),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  search: z.string().max(100).optional(),
  customer: z.string().max(100).optional(),
  sortBy: z.enum(['value', 'qty', 'docs']).optional(),
  limit: z.number().int().min(1).max(50).optional(),
})

/** Who may see buying cost and margin. */
export const canSeeMargin = (user: Parameters<typeof userCan>[0]) => userCan(user, 'dia.view_margin')

const MODULE_FOR = { invoice: 'accounting', quotation: 'sales', repair_quote: 'repair' } as const

export function quoteOutcome(q: { status: string; convertedToId?: string | null; validUntil?: Date | null }, today = new Date()): string {
  if (q.convertedToId || q.status === 'invoiced') return 'became an invoice'
  if (q.status === 'cancelled' || q.status === 'rejected' || q.status === 'voided') return 'lost'
  if (q.validUntil && q.validUntil < today) return 'expired'
  return 'open'
}

const clientName = (c: { name: string; companyName: string | null }) => c.companyName ?? c.name

export const analyzeDocumentLinesTool: ToolDefinition = {
  name: 'analyze_document_lines',
  description:
    'Read the lines on many invoices, quotations or repair quotes in a date range and summarise them per item: how many, how often, total value, average/lowest/highest price, and (where allowed) cost and margin. '
    + 'Quotations also show whether each quote became an invoice, was lost, expired or is still open; repair quotes show which lines customers approved, declined or deferred, and totals per line type (part, labour, service…). '
    + 'Use it for decisions such as what sells most, which prices we charge, which quotes we lose, which repair parts customers decline, or what to stock. '
    + 'Filter with search (item words) and customer. Read-only, from real records.',
  inputSchema: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: ['invoice', 'quotation', 'repair_quote'], description: 'Which lines to read: customer invoices, sales quotations, or repair job quotes' },
      fromDate: { type: 'string', description: 'Start date YYYY-MM-DD (Africa/Nairobi). Invoice date, quote date, or repair intake date.' },
      toDate: { type: 'string', description: 'End date YYYY-MM-DD (Africa/Nairobi), included' },
      search: { type: 'string', description: 'Optional words the item must contain, e.g. "840 g5" or "battery"' },
      customer: { type: 'string', description: 'Optional customer or company name (part of it is enough)' },
      sortBy: { type: 'string', enum: ['value', 'qty', 'docs'], description: 'Rank items by value (default), quantity, or number of documents' },
      limit: { type: 'number', description: 'How many items to return (default 25, max 50)' },
    },
    required: ['kind', 'fromDate', 'toDate'],
  },
  requiredModule: null,
  requiredPermission: null,
  mutates: false,
  run: async (ctx, rawInput) => {
    const input = inputSchema.parse(rawInput)
    const module = MODULE_FOR[input.kind]
    if (!hasModuleAccess(ctx.user, module)) {
      return { ok: false, message: `You need access to ${module === 'accounting' ? 'Accounting / invoices' : module === 'sales' ? 'Sales' : 'Repairs'} to read these lines.` }
    }
    const from = new Date(`${input.fromDate}T00:00:00+03:00`)
    const to = new Date(`${input.toDate}T23:59:59.999+03:00`)
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
      return { ok: false, message: 'Invalid date range. Use YYYY-MM-DD with fromDate on or before toDate.' }
    }
    const showMargin = canSeeMargin(ctx.user)
    const customerWhere = input.customer
      ? { client: { OR: [{ name: { contains: input.customer, mode: 'insensitive' as const } }, { companyName: { contains: input.customer, mode: 'insensitive' as const } }] } }
      : {}
    const ownOnly = !userCan(ctx.user, 'sales.view_all')
    const lines: AnalysedLine[] = []
    let truncated = false
    let scope = 'all'

    if (input.kind === 'invoice') {
      const docs = await prisma.invoice.findMany({
        where: {
          documentType: 'customer_invoice',
          purchaseOrderId: null,
          isDownPayment: false,
          status: { notIn: ['draft', 'cancelled', 'voided'] },
          invoiceDate: { gte: new Date(`${input.fromDate}T00:00:00Z`), lte: new Date(`${input.toDate}T00:00:00Z`) },
          ...customerWhere,
          ...(ownOnly ? { OR: [{ createdById: ctx.user.id }, { salespersonId: ctx.user.id }, { assignedToId: ctx.user.id }] } : {}),
        },
        orderBy: { invoiceDate: 'desc' },
        take: MAX_DOCS + 1,
        select: {
          invoiceNumber: true, invoiceDate: true,
          client: { select: { name: true, companyName: true } },
          items: { select: { description: true, productId: true, qty: true, unitPrice: true, lineSubtotal: true, product: { select: { name: true, costPrice: true } } } },
        },
      })
      truncated = docs.length > MAX_DOCS
      if (ownOnly) scope = 'your invoices'
      for (const d of docs.slice(0, MAX_DOCS)) {
        for (const i of d.items) {
          lines.push({
            docRef: d.invoiceNumber,
            docDate: d.invoiceDate.toISOString().slice(0, 10),
            customer: clientName(d.client),
            item: i.product?.name ?? i.description,
            productId: i.productId,
            qty: i.qty,
            unitPrice: Number(i.unitPrice),
            // Before VAT, so margin compares like with like.
            lineTotal: Number(i.lineSubtotal),
            unitCost: showMargin && i.product ? Number(i.product.costPrice) : null,
          })
        }
      }
    } else if (input.kind === 'quotation') {
      const docs = await prisma.quote.findMany({
        where: {
          quoteDate: { gte: new Date(`${input.fromDate}T00:00:00Z`), lte: new Date(`${input.toDate}T00:00:00Z`) },
          ...customerWhere,
          ...(ownOnly ? { OR: [{ createdById: ctx.user.id }, { assignedToId: ctx.user.id }] } : {}),
        },
        orderBy: { quoteDate: 'desc' },
        take: MAX_DOCS + 1,
        select: {
          quoteNumber: true, quoteDate: true, status: true, convertedToId: true, validUntil: true,
          client: { select: { name: true, companyName: true } },
          items: { select: { description: true, productId: true, qty: true, unitPrice: true, lineTotal: true, product: { select: { name: true, costPrice: true } } } },
        },
      })
      truncated = docs.length > MAX_DOCS
      if (ownOnly) scope = 'your quotations'
      for (const d of docs.slice(0, MAX_DOCS)) {
        const outcome = quoteOutcome(d)
        for (const i of d.items) {
          lines.push({
            docRef: d.quoteNumber,
            docDate: d.quoteDate.toISOString().slice(0, 10),
            customer: clientName(d.client),
            item: i.product?.name ?? i.description,
            productId: i.productId,
            qty: i.qty,
            unitPrice: Number(i.unitPrice),
            lineTotal: Number(i.lineTotal),
            unitCost: showMargin && i.product ? Number(i.product.costPrice) : null,
            outcome,
          })
        }
      }
    } else {
      const ownJobsOnly = !hasFullStoreContentAccess(ctx.user, 'deed_repairs_v2')
      const docs = await prisma.repair.findMany({
        where: {
          intakeDate: { gte: from, lte: to },
          ...customerWhere,
          ...(ownJobsOnly ? { OR: [{ assignedToId: ctx.user.id }, { payload: { path: ['createdByUserId'], equals: ctx.user.id } }] } : {}),
        },
        orderBy: { intakeDate: 'desc' },
        take: MAX_DOCS + 1,
        select: { jobNumber: true, intakeDate: true, payload: true, client: { select: { name: true, companyName: true } } },
      })
      truncated = docs.length > MAX_DOCS
      if (ownJobsOnly) scope = 'your repair jobs'
      const repairs = docs.slice(0, MAX_DOCS)
      const productIds = new Set<string>()
      for (const r of repairs) for (const l of ((r.payload as any)?.quote?.lines ?? [])) if (l?.productId) productIds.add(String(l.productId))
      const costs = new Map<string, number>()
      if (showMargin && productIds.size) {
        const products = await prisma.product.findMany({ where: { id: { in: [...productIds].filter(id => /^[0-9a-f-]{36}$/i.test(id)) } }, select: { id: true, costPrice: true } })
        for (const p of products) costs.set(p.id, Number(p.costPrice))
      }
      for (const r of repairs) {
        lines.push(...repairQuoteLines(
          { jobNumber: r.jobNumber, intakeDate: r.intakeDate.toISOString(), customer: clientName(r.client), quote: (r.payload as any)?.quote },
          showMargin ? id => costs.get(id) ?? null : undefined,
        ))
      }
    }

    const analysis = analyseLines(lines, { search: input.search, sortBy: input.sortBy, limit: input.limit })
    return {
      ok: true,
      kind: input.kind,
      fromDate: input.fromDate,
      toDate: input.toDate,
      scope,
      ...(truncated ? { note: `Only the newest ${MAX_DOCS} documents were read. Narrow the dates for a complete answer.` } : {}),
      ...(showMargin ? { marginNote: 'Margin uses the cost on each product card (cost price) and amounts before VAT on invoices; lines without a cost show no margin.' } : {}),
      ...analysis,
    }
  },
}
