/**
 * Recommended add-ons, suggested automatically. Each Shop-menu group says
 * which other groups to suggest from (laptops → bags, mice, audio, chargers,
 * storage; printers → ink and toner). The store shows in-stock items from
 * those groups — one per group first so the suggestions differ — priced
 * sensibly next to the main item. Pure.
 */
import type { StoreMenu } from './menu'

/** Group heading → groups to suggest add-ons from, in order. Used as defaults for new menus. */
export const DEFAULT_SUGGEST: Record<string, string[]> = {
  'Laptops': ['Laptop bags & sleeves', 'Input accessories', 'Audio & video', 'Power & charging', 'Storage & memory'],
  'AI PCs': ['Laptop bags & sleeves', 'Input accessories', 'Storage & memory', 'Audio & video'],
  'Desktops': ['Input accessories', 'Monitors', 'UPS & power backups', 'Audio & video'],
  'Monitors': ['Cables & adapters', 'Input accessories'],
  'Printers': ['Printer ink & toner', 'Cables & adapters', 'UPS & power backups'],
  'Scanners': ['Cables & adapters'],
  'Projectors': ['Cables & adapters', 'Audio & video'],
  'Cameras': ['Recorders', 'Storage & memory', 'Cables & adapters'],
  'Recorders': ['Storage & memory', 'UPS & power backups'],
  'Kits & alarms': ['Storage & memory', 'UPS & power backups'],
  'Routers & Wi-Fi': ['Cabling & racks', 'UPS & power backups'],
  'Switches': ['Cabling & racks', 'UPS & power backups'],
}

export interface AddonCandidate {
  id: string
  name: string
  category: string | null
  price: number
  dealPrice?: number | null
  inStock: boolean
  stock?: { total: number }
}

/** A suggested add-on never costs more than this share of the main item (but cheap items still get cheap add-ons). */
export const MAX_ADDON_SHARE = 0.25
const MIN_CEILING = 3000

/**
 * Up to `max` add-ons for an item: in stock, not the item itself, from the
 * groups its own group suggests, one per group before any group repeats.
 * Within a group the best-stocked item comes first, then the cheaper one.
 */
export function suggestAddons<T extends AddonCandidate>(item: AddonCandidate, catalog: T[], menu: StoreMenu, max = 3): T[] {
  if (!item.category) return []
  const cat = item.category.toLowerCase()
  const groups = menu.departments.flatMap(d => d.groups)
  const own = groups.find(g => g.categories.some(c => c.toLowerCase() === cat))
  const targets = (own?.suggest ?? DEFAULT_SUGGEST[own?.label ?? ''] ?? [])
    .map(label => groups.find(g => g.label.toLowerCase() === label.toLowerCase()))
    .filter((g): g is NonNullable<typeof g> => Boolean(g))
  if (!targets.length) return []
  const price = (x: AddonCandidate) => x.dealPrice ?? x.price
  const ceiling = Math.max(price(item) * MAX_ADDON_SHARE, MIN_CEILING)
  const pools = targets.map(g => {
    const cats = new Set(g.categories.map(c => c.toLowerCase()))
    return catalog
      .filter(x => x.id !== item.id && x.inStock && price(x) > 0 && price(x) <= ceiling && x.category && cats.has(x.category.toLowerCase()))
      .sort((a, b) => (b.stock?.total ?? 0) - (a.stock?.total ?? 0) || price(a) - price(b))
  })
  const out: T[] = []
  for (let round = 0; out.length < max && pools.some(p => p.length > round); round++) {
    for (const pool of pools) {
      const pick = pool[round]
      if (pick && !out.includes(pick)) out.push(pick)
      if (out.length >= max) break
    }
  }
  return out
}
