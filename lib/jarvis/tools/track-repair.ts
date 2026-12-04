import 'server-only'

import { z } from 'zod'
import prisma from '@/lib/prisma'
import type { ToolDefinition } from '../types'
import { hasFullStoreContentAccess } from '@/lib/auth/authorization'
import { repairLineOutcome } from '../line-analysis'

const inputSchema = z.object({
  query: z.string().min(1).max(100),
})

export const trackRepairTool: ToolDefinition = {
  name: 'track_repair',
  description:
    'Look up a repair job by job number, device serial number, or IMEI. Returns status, technician, dates, parts used, the repair quote lines (item, type, qty, price, and whether the customer approved, declined or deferred each line), and the lines on the repair invoice. Read-only.',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Job number (e.g. REP-7K3M9X2Q or REP/0275), serial number, or IMEI' },
    },
    required: ['query'],
  },
  requiredModule: 'repair',
  requiredPermission: null,
  mutates: false,
  run: async (ctx, rawInput) => {
    const { query } = inputSchema.parse(rawInput)
    // Technicians see only jobs assigned to them or booked by them, as in
    // GET /api/repairs.
    const ownJobsOnly = !hasFullStoreContentAccess(ctx.user, 'deed_repairs_v2')

    const repair = await prisma.repair.findFirst({
      where: {
        OR: [
          { jobNumber: { equals: query, mode: 'insensitive' } },
          { serialNumber: { equals: query, mode: 'insensitive' } },
          { imei: { equals: query, mode: 'insensitive' } },
        ],
        ...(ownJobsOnly
          ? { AND: [{ OR: [{ assignedToId: ctx.user.id }, { payload: { path: ['createdByUserId'], equals: ctx.user.id } }] }] }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      include: {
        client: { select: { name: true, companyName: true, phone: true } },
        assignedTo: { select: { username: true } },
        parts: { include: { product: { select: { name: true } } } },
        stages: { orderBy: { changedAt: 'desc' }, take: 5 },
        invoice: { select: { invoiceNumber: true, status: true, totalAmount: true, amountPaid: true, items: { orderBy: { sortOrder: 'asc' }, select: { description: true, qty: true, unitPrice: true, lineTotal: true } } } },
      },
    })

    if (!repair) {
      return { found: false, message: `No repair job found matching "${query}"` }
    }

    return {
      found: true,
      repair: {
        jobNumber: repair.jobNumber,
        status: repair.status,
        customer: repair.client.companyName ?? repair.client.name,
        device: [repair.deviceBrand, repair.deviceModel, repair.deviceType].filter(Boolean).join(' '),
        serialNumber: repair.serialNumber,
        reportedFault: repair.reportedFault,
        technician: repair.assignedTo?.username ?? 'Unassigned',
        intakeDate: repair.intakeDate.toISOString().slice(0, 10),
        promisedDate: repair.promisedDate?.toISOString().slice(0, 10) ?? null,
        completedDate: repair.completedDate?.toISOString().slice(0, 10) ?? null,
        estimatedCost: repair.estimatedCost?.toString() ?? null,
        labourCost: repair.labourCost.toString(),
        partsCost: repair.partsCost.toString(),
        partsUsed: repair.parts.map(p => ({ product: p.product.name, qty: p.qty })),
        quote: quoteSummary((repair.payload as any)?.quote),
        invoice: repair.invoice ? {
          invoiceNumber: repair.invoice.invoiceNumber,
          status: repair.invoice.status,
          totalAmount: repair.invoice.totalAmount.toString(),
          balanceDue: (Number(repair.invoice.totalAmount) - Number(repair.invoice.amountPaid)).toFixed(2),
          lineItems: repair.invoice.items.map(i => ({ description: i.description, qty: i.qty, unitPrice: i.unitPrice.toString(), lineTotal: i.lineTotal.toString() })),
        } : null,
        recentStageHistory: repair.stages.map(s => ({
          status: s.status,
          notes: s.notes,
          changedAt: s.changedAt.toISOString(),
        })),
      },
    }
  },
}

/** The repair quote as Dia reads it: lines with what the customer decided. */
function quoteSummary(quote: any) {
  if (!quote || !Array.isArray(quote.lines) || !quote.lines.length) return null
  return {
    sentDate: quote.sentDate ? String(quote.sentDate).slice(0, 10) : null,
    approvedDate: quote.approvedDate ? String(quote.approvedDate).slice(0, 10) : null,
    rejectedDate: quote.rejectedDate ? String(quote.rejectedDate).slice(0, 10) : null,
    rejectionReason: quote.rejectionReason ?? null,
    subtotal: Number(quote.subtotal) || 0,
    tax: Number(quote.tax) || 0,
    total: Number(quote.total) || 0,
    approvedTotal: quote.approvedTotal ?? null,
    lines: quote.lines.map((l: any) => ({
      item: l.productName || l.description || l.type,
      description: l.description,
      type: l.isDiagnosisFee ? 'diagnosis fee' : l.type,
      qty: Number(l.qty) || 0,
      unitPrice: Number(l.unitPrice) || 0,
      subtotal: Number(l.subtotal) || 0,
      outcome: repairLineOutcome(quote, l.decision),
    })),
  }
}
