/**
 * Deed Commerce store menu — the departments the online store shows in its
 * Shop menu, set in Settings → Online store and served by the commerce API.
 *
 * A department either sells products (fed by ERP product categories) or offers
 * services (outsourced IT support, installations, licensing…) that customers
 * request a quote for. The ERP stays the source of truth: the store never
 * invents departments, it renders this list.
 *
 * Pure: storage lives in company settings (`storeMenu`), the route loads it.
 */

export type DepartmentKind = 'products' | 'services'

/** Font Awesome icon names the store can show next to a department. */
export const STORE_MENU_ICONS = [
  'laptop', 'desktop', 'print', 'video', 'network-wired', 'compact-disc', 'memory', 'headset',
  'screwdriver-wrench', 'server', 'mobile-screen-button', 'tv', 'keyboard', 'shield-halved',
  'cloud', 'plug', 'hard-drive', 'wifi', 'building', 'tags',
] as const
export type StoreMenuIcon = typeof STORE_MENU_ICONS[number]

export interface StoreDepartment {
  id: string
  label: string
  icon: StoreMenuIcon
  kind: DepartmentKind
  /** Shown in the Shop menu; hidden departments keep their setup. */
  visible: boolean
  /** ERP product category names (case-insensitive) that feed this department. */
  categories: string[]
  /** One short line under the label, e.g. "Supply, install and support". */
  blurb?: string
}

export interface StoreMenu {
  departments: StoreDepartment[]
}

export const MAX_DEPARTMENTS = 14
const MAX_LABEL = 40
const MAX_BLURB = 90

/** Departments a new store starts with; categories are matched by name (see `suggestCategories`). */
export const DEFAULT_DEPARTMENTS: Omit<StoreDepartment, 'categories'>[] = [
  { id: 'laptops', label: 'Laptops', icon: 'laptop', kind: 'products', visible: true, blurb: 'Renewed and new, every one tested' },
  { id: 'desktops-monitors', label: 'Desktops & monitors', icon: 'desktop', kind: 'products', visible: true },
  { id: 'printers', label: 'Printers & scanners', icon: 'print', kind: 'products', visible: true, blurb: 'Printers, ink and toner' },
  { id: 'cctv', label: 'CCTV & security', icon: 'video', kind: 'products', visible: true, blurb: 'Cameras, recorders and alarms' },
  { id: 'networking', label: 'Networking', icon: 'network-wired', kind: 'products', visible: true, blurb: 'Routers, switches and cabling' },
  { id: 'software', label: 'Software', icon: 'compact-disc', kind: 'products', visible: true, blurb: 'Windows, Office and antivirus licences' },
  { id: 'parts', label: 'Parts & accessories', icon: 'memory', kind: 'products', visible: true },
  { id: 'it-services', label: 'IT services', icon: 'headset', kind: 'services', visible: true, blurb: 'Outsourced support, installation and maintenance' },
]

/** Words in a category name that point to a default department. First match wins. */
const KEYWORDS: [string, RegExp][] = [
  ['it-services', /\b(service|services|support|installation|maintenance|amc|outsourc|consult|labou?r)\b/i],
  ['software', /\b(software|licen[cs]e|windows|office|antivirus|microsoft 365|os)\b/i],
  ['cctv', /\b(cctv|camera|dvr|nvr|surveillance|security|alarm|access control)\b/i],
  ['printers', /\b(printer|printers|scanner|toner|ink|cartridge|copier|photocopier)\b/i],
  ['networking', /\b(network|networking|router|switch|access point|cable|cabling|wifi|wi-fi|rack)\b/i],
  ['desktops-monitors', /\b(desktop|desktops|monitor|monitors|all[- ]in[- ]one|pc|tower)\b/i],
  ['laptops', /\b(laptop|laptops|notebook|ultrabook|macbook|chromebook)\b/i],
  ['parts', /\b(part|parts|ram|memory|ssd|hdd|storage|battery|batteries|charger|adapter|accessor|keyboard|mouse|bag)\w*/i],
]

const clean = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const slug = (v: string) => v.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'department'

/** Drop blanks and case-insensitive repeats, keeping the first spelling. */
function firstSpelling(names: string[]): string[] {
  const seen = new Set<string>()
  return names.filter(n => n && !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase()))
}

/** Which default department a category name belongs to, if any. */
export function departmentForCategory(category: string): string | null {
  for (const [id, re] of KEYWORDS) if (re.test(category)) return id
  return null
}

/** Default menu with each ERP category placed in the department its name suggests. */
export function suggestStoreMenu(categories: string[]): StoreMenu {
  const byDept = new Map<string, string[]>()
  for (const c of categories) {
    const name = clean(c, 80)
    if (!name) continue
    const id = departmentForCategory(name)
    if (id) byDept.set(id, [...(byDept.get(id) ?? []), name])
  }
  return { departments: DEFAULT_DEPARTMENTS.map(d => ({ ...d, categories: byDept.get(d.id) ?? [] })) }
}

/** Validate a menu coming from the settings screen or storage. Unknown fields are dropped. */
export function sanitizeStoreMenu(input: unknown): StoreMenu {
  const raw = input && typeof input === 'object' && Array.isArray((input as StoreMenu).departments) ? (input as StoreMenu).departments : []
  const seen = new Set<string>()
  const departments: StoreDepartment[] = []
  for (const d of raw.slice(0, MAX_DEPARTMENTS)) {
    if (!d || typeof d !== 'object') continue
    const label = clean(d.label, MAX_LABEL)
    if (!label) continue
    let id = slug(clean(d.id, 40) || label)
    while (seen.has(id)) id = `${id}-2`
    seen.add(id)
    const icon = (STORE_MENU_ICONS as readonly string[]).includes(d.icon) ? d.icon : 'tags'
    const categories = firstSpelling((Array.isArray(d.categories) ? d.categories : []).map(c => clean(c, 80)))
    const blurb = clean(d.blurb, MAX_BLURB)
    departments.push({
      id, label, icon, kind: d.kind === 'services' ? 'services' : 'products', visible: d.visible !== false, categories,
      ...(blurb ? { blurb } : {}),
    })
  }
  return { departments }
}

/** Categories that exist in the ERP but are in no department, so the store cannot show them. */
export function unassignedCategories(menu: StoreMenu, categories: string[]): string[] {
  const used = new Set(menu.departments.flatMap(d => d.categories.map(c => c.toLowerCase())))
  return firstSpelling(categories.map(c => clean(c, 80))).filter(c => !used.has(c.toLowerCase())).sort((a, b) => a.localeCompare(b))
}

/** Per ERP category: products in stock at a collection point, and everything listed (services carry no stock). */
export interface CategoryCount { category: string; inStock: number; listed: number }

export interface ResolvedDepartment {
  id: string
  label: string
  icon: StoreMenuIcon
  kind: DepartmentKind
  blurb: string | null
  /** Items the store can show: in-stock products, or listed services. */
  items: number
  categories: { name: string; items: number }[]
}

/**
 * The menu the store renders: visible departments in order, each with its
 * categories and counts. A product department with nothing to sell is left
 * out so customers never open an empty aisle; service departments always show.
 */
export function resolveStoreMenu(menu: StoreMenu, counts: CategoryCount[]): ResolvedDepartment[] {
  const byName = new Map(counts.map(c => [c.category.trim().toLowerCase(), c]))
  return menu.departments.filter(d => d.visible).flatMap(d => {
    const categories = d.categories.map(name => {
      const c = byName.get(name.toLowerCase())
      return { name, items: (d.kind === 'services' ? c?.listed : c?.inStock) ?? 0 }
    })
    const items = categories.reduce((n, c) => n + c.items, 0)
    if (d.kind === 'products' && items === 0) return []
    return [{ id: d.id, label: d.label, icon: d.icon, kind: d.kind, blurb: d.blurb ?? null, items, categories: categories.filter(c => d.kind === 'services' || c.items > 0) }]
  })
}
