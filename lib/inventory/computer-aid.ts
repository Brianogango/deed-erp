import { isSerialOnlyCategory } from '@/lib/inventory-identifiers'

/**
 * Whether a product moves by serial number on the Computer Aid screens, by the
 * same rule as the rest of the ERP: the product says so, or its category is a
 * machine category (laptops, desktops…, lib/inventory-identifiers.ts).
 *
 * The products table stores QUANTITY by default, so a laptop not explicitly
 * marked used to get a quantity box here and then "Only 0 unit(s) available"
 * from the warehouse, where laptops are serials. A product with units listed
 * by serial and no quantity stock at all also moves by serial. Pure.
 */
export function productUsesSerials(
  product: { id: string; requiresSerial?: boolean; trackingMethod?: string; category?: string },
  serials: ReadonlyArray<{ productId: string }> = [],
  bulk: ReadonlyArray<{ productId: string; qty?: number }> = [],
): boolean {
  if (product.requiresSerial || String(product.trackingMethod ?? '').toUpperCase() === 'SERIAL') return true
  if (isSerialOnlyCategory(product.category)) return true
  const hasUnits = serials.some(s => s.productId === product.id)
  const hasQuantity = bulk.some(b => b.productId === product.id && Number(b.qty) > 0)
  return hasUnits && !hasQuantity
}
