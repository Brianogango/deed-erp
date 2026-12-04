import 'server-only'

import { z } from 'zod'
import prisma from '@/lib/prisma'
import type { ToolDefinition } from '../types'
import { userCan } from '@/lib/auth/can'
import { canSeeMargin, quoteOutcome } from './analyze-document-lines'

const inputSchema = z.object({
  quoteNumber: z.string().min(1).max(60),
})

export const readQuotationTool: ToolDefinition = {
  name: 'read_quotation',
  description:
    'Look up one sales quotation by its number and return its lines (item, qty, unit price, discount, VAT, line total), totals, status, validity, and whether it became an invoice. Read-only.',
  inputSchema: {
    type: 'object',
    properties: {
      quoteNumber: { type: 'string', description: 'Quotation number, e.g. QUO/0123 or S00456' },
    },
    required: ['quoteNumber'],
  },
  requiredModule: 'sales',
  requiredPermission: null,
  mutates: false,
  run: async (ctx, rawInput) => {
    const { quoteNumber } = inputSchema.parse(rawInput)
    const ownOnly = !userCan(ctx.user, 'sales.view_all')
    const quote = await prisma.quote.findFirst({
      where: {
        quoteNumber: { equals: quoteNumber.trim(), mode: 'insensitive' },
        ...(ownOnly ? { OR: [{ createdById: ctx.user.id }, { assignedToId: ctx.user.id }] } : {}),
      },
      include: {
        client: { select: { name: true, companyName: true, phone: true } },
        items: { orderBy: { sortOrder: 'asc' }, include: { product: { select: { name: true, costPrice: true } } } },
        convertedTo: { select: { invoiceNumber: true, status: true } },
      },
    })
    if (!quote) return { found: false, message: `No quotation found with number ${quoteNumber}` }

    const showMargin = canSeeMargin(ctx.user)
    return {
      found: true,
      quotation: {
        quoteNumber: quote.quoteNumber,
        status: quote.status,
        outcome: quoteOutcome(quote),
        quoteDate: quote.quoteDate.toISOString().slice(0, 10),
        validUntil: quote.validUntil?.toISOString().slice(0, 10) ?? null,
        customer: quote.client.companyName ?? quote.client.name,
        subject: quote.subject,
        subtotal: quote.subtotal.toString(),
        discountAmount: quote.discountAmount.toString(),
        taxAmount: quote.taxAmount.toString(),
        totalAmount: quote.totalAmount.toString(),
        currency: quote.currencyCode,
        invoice: quote.convertedTo ? { invoiceNumber: quote.convertedTo.invoiceNumber, status: quote.convertedTo.status } : null,
        lineItems: quote.items.map(i => ({
          item: i.product?.name ?? i.description,
          description: i.description,
          qty: i.qty,
          unitPrice: i.unitPrice.toString(),
          discountPct: i.discountPct.toString(),
          taxRate: i.taxRate.toString(),
          lineTotal: i.lineTotal.toString(),
          ...(showMargin && i.product && Number(i.product.costPrice) > 0 ? { unitCost: i.product.costPrice.toString() } : {}),
        })),
      },
    }
  },
}
