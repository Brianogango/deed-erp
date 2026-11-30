#!/usr/bin/env node
/**
 * Fill the TEST database with made-up data for e-commerce testing:
 *   - 10 made-up customers (TST-0001 …), none of them real people;
 *   - stock for every active product in the copied catalogue: 5 units of
 *     each quantity product, and 2 made-up serial numbers (TEST-…) for each
 *     serialised product, all in Ready for Sale (warehouse).
 *
 *   DATABASE_URL=postgres://deed_test:…@localhost/deed_erp_test pnpm test-env:seed
 *
 * Only writes to a database whose name ends in _test. Safe to run again:
 * existing customers, stock rows and serials are left as they are.
 */
import 'dotenv/config'
import { fail, requireTestTarget } from './guard'

const FIRST = ['Amina', 'Brian', 'Cynthia', 'David', 'Esther', 'Felix', 'Grace', 'Hassan', 'Irene', 'James']
const LAST = ['Test', 'Sample', 'Demo', 'Trial', 'Example']

async function main() {
  const target = requireTestTarget()
  // Imported after the check, so Prisma only ever connects to the test database.
  const { default: prisma } = await import('../../lib/prisma')
  console.log(`Seeding "${target.name}" with made-up customers and stock…`)

  let customers = 0
  for (let i = 0; i < FIRST.length; i++) {
    const clientNumber = `TST-${String(i + 1).padStart(4, '0')}`
    const exists = await prisma.client.findUnique({ where: { clientNumber }, select: { id: true } })
    if (exists) continue
    await prisma.client.create({
      data: {
        clientNumber,
        name: `${FIRST[i]} ${LAST[i % LAST.length]}`,
        clientType: 'individual',
        // example.com never delivers mail; the 0700 000 1xx numbers are not real lines.
        email: `customer${i + 1}@example.com`,
        phone: `0700000${String(100 + i)}`,
        city: 'Nairobi',
        notes: 'Made-up customer for the test environment',
      },
    })
    customers++
  }

  const products = await prisma.product.findMany({
    where: { isActive: true },
    select: { id: true, sku: true, trackingMethod: true, trackStock: true },
  })
  let bulk = 0
  let serials = 0
  for (const p of products) {
    if (!p.trackStock || p.trackingMethod === 'NONE') continue
    if (p.trackingMethod === 'SERIAL') {
      for (let n = 1; n <= 2; n++) {
        const serialNumber = `TEST-${p.sku}-${n}`.slice(0, 100)
        const exists = await prisma.serialNumber.findUnique({ where: { serialNumber }, select: { id: true } })
        if (exists) continue
        await prisma.serialNumber.create({ data: { productId: p.id, serialNumber, status: 'in_stock', location: 'warehouse' } })
        serials++
      }
    } else {
      const exists = await prisma.bulkStockLevel.findUnique({ where: { productId_location: { productId: p.id, location: 'warehouse' } }, select: { id: true } })
      if (exists) continue
      await prisma.bulkStockLevel.create({ data: { productId: p.id, location: 'warehouse', qty: 5 } })
      bulk++
    }
  }

  console.log(`  customers added       ${customers}`)
  console.log(`  quantity stock rows   ${bulk}  (5 units each, Ready for Sale)`)
  console.log(`  serial numbers added  ${serials}  (2 per serialised product)`)
  console.log(`\n✔ Done. ${products.length ? '' : 'No products found — run pnpm test-env:copy-catalogue first. '}Sign in, then create the shop's partner API key in Settings.`)
  await prisma.$disconnect()
}

main().catch(err => fail(err instanceof Error ? err.message : String(err)))
