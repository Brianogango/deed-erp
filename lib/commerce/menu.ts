/**
 * Deed Commerce store menu — the departments the online store shows in its
 * Shop menu, set in Settings → Online store and served by the commerce API.
 *
 * Three levels: department (Laptops) → group heading (Laptops, AI PCs) → ERP product
 * categories shown as links under it (Business laptops, Ultrabooks…). A group
 * whose only category has the group's own name shows as a heading alone
 * (Scanners, Projectors).
 *
 * A department either sells products or offers services (outsourced IT
 * support, installations…) that customers request a quote for. The ERP stays
 * the source of truth: the store never invents departments, it renders this.
 *
 * Pure: storage lives in company settings (`storeMenu`), the route loads it.
 */

export type DepartmentKind = 'products' | 'services'

/** Font Awesome icon names the store can show next to a department. */
export const STORE_MENU_ICONS = [
  'laptop', 'desktop', 'print', 'video', 'network-wired', 'compact-disc', 'memory', 'headset',
  'screwdriver-wrench', 'server', 'mobile-screen-button', 'tv', 'keyboard', 'shield-halved',
  'cloud', 'plug', 'hard-drive', 'wifi', 'building', 'tags', 'battery-full', 'microchip', 'headphones',
] as const
export type StoreMenuIcon = typeof STORE_MENU_ICONS[number]

export interface StoreGroup {
  /** Heading in the Shop menu, e.g. "Laptops". */
  label: string
  /** ERP product category names (case-insensitive), shown as links under the heading. */
  categories: string[]
  /** Group headings to suggest add-ons from on this group's product pages; unset = the defaults in addons.ts. */
  suggest?: string[]
}

export interface StoreDepartment {
  id: string
  label: string
  icon: StoreMenuIcon
  kind: DepartmentKind
  /** Shown in the Shop menu; hidden departments keep their setup. */
  visible: boolean
  groups: StoreGroup[]
  /** Every category in the department's groups (derived; kept for older readers). */
  categories: string[]
  /** One short line under the label, e.g. "Supply, install and support". */
  blurb?: string
  /** Shorter name for the store's header bar, e.g. "Printers" for "Printers & scanners". */
  navLabel?: string
}

export interface StoreMenu {
  departments: StoreDepartment[]
  /** How many departments get their own button in the header bar; the rest are under All categories. */
  barCount?: number
}

export const MAX_DEPARTMENTS = 14
export const MAX_GROUPS = 8
const MAX_LABEL = 40
const MAX_BLURB = 90
export const MAX_NAV_LABEL = 16
export const MAX_BAR = 8
export const DEFAULT_BAR = 6

type DefaultDepartment = Omit<StoreDepartment, 'groups' | 'categories'> & { groups: string[] }

/** Departments and group headings a new store starts with; categories are placed by name (see `placeCategory`). */
export const DEFAULT_DEPARTMENTS: DefaultDepartment[] = [
  { id: 'laptops', label: 'Laptops', icon: 'laptop', kind: 'products', visible: true, blurb: 'Renewed and new, every one tested',
    groups: ['Laptops', 'AI PCs'] },
  { id: 'desktops-monitors', label: 'Desktops & monitors', icon: 'desktop', kind: 'products', visible: true, navLabel: 'Desktops', blurb: 'Office desktops, monitors and docks',
    groups: ['Desktops', 'Monitors'] },
  { id: 'printers', label: 'Printers & scanners', icon: 'print', kind: 'products', visible: true, navLabel: 'Printers', blurb: 'Printers, ink, toner, scanners and projectors',
    groups: ['Printers', 'Printer ink & toner', 'Scanners', 'Projectors'] },
  { id: 'cctv', label: 'CCTV & security', icon: 'video', kind: 'products', visible: true, navLabel: 'CCTV', blurb: 'Cameras, recorders and alarms',
    groups: ['Cameras', 'Recorders', 'Kits & alarms'] },
  { id: 'networking', label: 'Networking', icon: 'network-wired', kind: 'products', visible: true, blurb: 'Routers, switches and cabling',
    groups: ['Routers & Wi-Fi', 'Switches', 'Cabling & racks'] },
  { id: 'software', label: 'Software', icon: 'compact-disc', kind: 'products', visible: true, blurb: 'Genuine licences, installed on request',
    groups: ['Operating systems', 'Office & productivity', 'Security'] },
  { id: 'parts', label: 'Parts & accessories', icon: 'memory', kind: 'products', visible: true, navLabel: 'Accessories', blurb: 'Storage, input, power, audio, cables and bags',
    groups: ['Storage & memory', 'Input accessories', 'Power & charging', 'Audio & video', 'Cables & adapters', 'Laptop bags & sleeves'] },
  { id: 'ups', label: 'UPS & power backups', icon: 'battery-full', kind: 'products', visible: true, navLabel: 'Power backups', blurb: 'Keep working through power cuts',
    groups: ['UPS & power backups'] },
  { id: 'it-services', label: 'IT services', icon: 'headset', kind: 'services', visible: true, blurb: 'Outsourced support, installation and maintenance',
    groups: ['IT services'] },
]

/**
 * Where a category name belongs: [department id, group heading]. Order matters —
 * specific words come before general ones (toner before printer, laptop
 * charger before laptop, gaming mouse before mouse). First match wins.
 */
const PLACES: [string, string, RegExp][] = [
  ['it-services', 'IT services', /\b(service|services|support|installation|maintenance|amc|outsourc|consult|labou?r)\b/i],
  ['ups', 'UPS & power backups', /\b(ups|power backup|inverter|line[- ]interactive|online ups|rack[- ]mount ups|stabili[sz]er)\b/i],
  ['printers', 'Printer ink & toner', /\b(toner|ink|cartridge|drum)\b/i],
  ['printers', 'Scanners', /\bscanners?\b/i],
  ['printers', 'Projectors', /\bprojectors?\b/i],
  ['printers', 'Printers', /\b(printer|printers|copier|photocopier|laser|inkjet|plotter)\b/i],
  ['parts', 'Laptop bags & sleeves', /\b(bag|bags|sleeve|sleeves|backpack)\b/i],
  ['parts', 'Power & charging', /\b(charger|chargers|adapter power|power bank|power banks|battery|batteries)\b/i],
  ['parts', 'Storage & memory', /\b(ssd|hdd|hard drive|storage|flash|memory card|sd card|ram|memory)\b/i],
  ['parts', 'Input accessories', /\b(keyboard|keyboards|mouse|mice|gaming mice|touchpad|stylus)\b/i],
  ['parts', 'Audio & video', /\b(headphone|headphones|headset|speaker|speakers|webcam|webcams|mic|mics|microphone)\b/i],
  ['parts', 'Cables & adapters', /\b(cable|cables|hdmi|usb|adapter|adapters|converter|converters|dock|docking)\b/i],
  ['cctv', 'Recorders', /\b(dvr|nvr|recorder)\b/i],
  ['cctv', 'Kits & alarms', /\b(cctv kit|kit|kits|alarm|alarms|access control|biometric)\b/i],
  ['cctv', 'Cameras', /\b(cctv|camera|cameras|surveillance|ip cam)\b/i],
  ['networking', 'Switches', /\bswitch(es)?\b/i],
  ['networking', 'Cabling & racks', /\b(cabling|rack|racks|patch|keystone|cat6|cat5)\b/i],
  ['networking', 'Routers & Wi-Fi', /\b(network|networking|router|routers|access point|wifi|wi-fi|mesh)\b/i],
  ['software', 'Security', /\b(antivirus|security software|endpoint)\b/i],
  ['software', 'Office & productivity', /\b(office|microsoft 365|m365|productivity|accounting software)\b/i],
  ['software', 'Operating systems', /\b(software|licen[cs]e|windows|operating system)\b/i],
  ['laptops', 'AI PCs', /\b(ai pcs?|ai workstations?|creator pcs?|npu)\b/i],
  ['desktops-monitors', 'Monitors', /\b(monitor|monitors|display|displays)\b/i],
  ['desktops-monitors', 'Desktops', /\b(desktop|desktops|all[- ]in[- ]one|workstation|workstations|tower|custom build|mini pc)\b/i],
  ['laptops', 'Laptops', /\b(laptop|laptops|notebook|ultrabook|ultrabooks|macbook|macbooks|chromebook|gaming laptop)\b/i],
]

const clean = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const slug = (v: string) => v.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'department'

/** Drop blanks and case-insensitive repeats, keeping the first spelling. */
function firstSpelling(names: string[]): string[] {
  const seen = new Set<string>()
  return names.filter(n => n && !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase()))
}

/** Where a category name belongs by default, if anywhere. */
export function placeCategory(category: string): { department: string; group: string } | null {
  for (const [department, group, re] of PLACES) if (re.test(category)) return { department, group }
  return null
}

/** Which default department a category name belongs to, if any. */
export function departmentForCategory(category: string): string | null {
  return placeCategory(category)?.department ?? null
}

const withCategories = (d: Omit<StoreDepartment, 'categories'>): StoreDepartment =>
  ({ ...d, categories: firstSpelling(d.groups.flatMap(g => g.categories)) })

/** Default menu with each ERP category placed in the department and group its name suggests. */
export function suggestStoreMenu(categories: string[]): StoreMenu {
  const placed = new Map<string, string[]>() // "dept|group" → categories
  for (const c of categories) {
    const name = clean(c, 80)
    const at = name ? placeCategory(name) : null
    if (at) placed.set(`${at.department}|${at.group}`, [...(placed.get(`${at.department}|${at.group}`) ?? []), name])
  }
  return {
    departments: DEFAULT_DEPARTMENTS.map(({ groups, ...d }) => withCategories({
      ...d, groups: groups.map(label => ({ label, categories: firstSpelling(placed.get(`${d.id}|${label}`) ?? []) })),
    })),
  }
}

/** Validate a menu coming from the settings screen or storage. Unknown fields are dropped; older flat menus become one group. */
export function sanitizeStoreMenu(input: unknown): StoreMenu {
  const raw = input && typeof input === 'object' && Array.isArray((input as StoreMenu).departments) ? (input as StoreMenu).departments : []
  const seenIds = new Set<string>()
  const seenCats = new Set<string>() // a category lives in one place only
  const departments: StoreDepartment[] = []
  for (const d of raw.slice(0, MAX_DEPARTMENTS)) {
    if (!d || typeof d !== 'object') continue
    const label = clean(d.label, MAX_LABEL)
    if (!label) continue
    let id = slug(clean(d.id, 40) || label)
    while (seenIds.has(id)) id = `${id}-2`
    seenIds.add(id)
    const icon = (STORE_MENU_ICONS as readonly string[]).includes(d.icon) ? d.icon : 'tags'
    const rawGroups: unknown[] = Array.isArray(d.groups) ? d.groups
      : Array.isArray(d.categories) && d.categories.length ? [{ label, categories: d.categories }] : []
    const groups: StoreGroup[] = []
    for (const g of rawGroups.slice(0, MAX_GROUPS)) {
      if (!g || typeof g !== 'object') continue
      const gl = clean((g as StoreGroup).label, MAX_LABEL)
      if (!gl) continue
      const cats = firstSpelling((Array.isArray((g as StoreGroup).categories) ? (g as StoreGroup).categories : []).map(c => clean(c, 80)))
        .filter(c => !seenCats.has(c.toLowerCase()) && seenCats.add(c.toLowerCase()))
      const sug = Array.isArray((g as StoreGroup).suggest)
        ? firstSpelling(((g as StoreGroup).suggest as unknown[]).map(x => clean(x, MAX_LABEL))).slice(0, 6) : undefined
      groups.push({ label: gl, categories: cats, ...(sug ? { suggest: sug } : {}) })
    }
    const blurb = clean(d.blurb, MAX_BLURB)
    const navLabel = clean(d.navLabel, MAX_NAV_LABEL)
    departments.push(withCategories({
      id, label, icon, kind: d.kind === 'services' ? 'services' : 'products', visible: d.visible !== false, groups,
      ...(blurb ? { blurb } : {}),
      ...(navLabel && navLabel !== label ? { navLabel } : {}),
    }))
  }
  const bar = Number((input as StoreMenu | null)?.barCount)
  return { departments, ...(Number.isInteger(bar) && bar >= 0 && bar <= MAX_BAR ? { barCount: bar } : {}) }
}

/** Categories that exist in the ERP but are in no group, so the store cannot show them. */
export function unassignedCategories(menu: StoreMenu, categories: string[]): string[] {
  const used = new Set(menu.departments.flatMap(d => d.groups.flatMap(g => g.categories.map(c => c.toLowerCase()))))
  return firstSpelling(categories.map(c => clean(c, 80))).filter(c => !used.has(c.toLowerCase())).sort((a, b) => a.localeCompare(b))
}

/** Per ERP category: products in stock at a collection point, and everything listed (services carry no stock). */
export interface CategoryCount { category: string; inStock: number; listed: number }

export interface ResolvedGroup {
  label: string
  items: number
  /** Links under the heading. Empty when the group is a single category of the same name (heading only). */
  categories: { name: string; items: number }[]
}

export interface ResolvedDepartment {
  id: string
  label: string
  icon: StoreMenuIcon
  kind: DepartmentKind
  blurb: string | null
  /** Name for the header bar (the short name, or the label). */
  navLabel: string
  /** Has its own button in the header bar; otherwise reached from All categories. */
  inBar: boolean
  /** Items the store can show: in-stock products, or listed services. */
  items: number
  groups: ResolvedGroup[]
  /** Flat list of every category with items (for older readers). */
  categories: { name: string; items: number }[]
}

/**
 * The menu the store renders: visible departments in order, each with its
 * groups, categories and counts. Product departments, groups and categories
 * with nothing to sell are left out so customers never open an empty aisle;
 * service departments always show.
 */
export function resolveStoreMenu(menu: StoreMenu, counts: CategoryCount[]): ResolvedDepartment[] {
  const byName = new Map(counts.map(c => [c.category.trim().toLowerCase(), c]))
  const bar = menu.barCount ?? DEFAULT_BAR
  let shown = 0
  return menu.departments.filter(d => d.visible).flatMap(d => {
    const services = d.kind === 'services'
    const groups = d.groups.flatMap(g => {
      const cats = g.categories.map(name => {
        const c = byName.get(name.toLowerCase())
        return { name, items: (services ? c?.listed : c?.inStock) ?? 0 }
      }).filter(c => services || c.items > 0)
      const items = cats.reduce((n, c) => n + c.items, 0)
      if (!services && items === 0) return []
      const headingOnly = cats.length === 1 && cats[0].name.toLowerCase() === g.label.toLowerCase()
      return [{ label: g.label, items, categories: headingOnly ? [] : cats }]
    })
    const items = groups.reduce((n, g) => n + g.items, 0)
    if (!services && items === 0) return []
    const categories = groups.flatMap(g => g.categories.length ? g.categories : [{ name: g.label, items: g.items }])
    const inBar = shown++ < bar
    return [{ id: d.id, label: d.label, icon: d.icon, kind: d.kind, blurb: d.blurb ?? null, navLabel: d.navLabel || d.label, inBar, items, groups, categories }]
  })
}
