import { describe, expect, it } from 'vitest'
import { departmentForCategory, placeCategory, resolveStoreMenu, sanitizeStoreMenu, suggestStoreMenu, unassignedCategories } from '@/lib/commerce/menu'

describe('store menu', () => {
  it('places ERP categories in the department and group their name suggests, specific words first', () => {
    expect(placeCategory('Business laptops')).toEqual({ department: 'laptops', group: 'Laptops' })
    expect(placeCategory('Laptop chargers')).toEqual({ department: 'parts', group: 'Power & charging' })
    expect(placeCategory('Laptop bags & sleeves')).toEqual({ department: 'parts', group: 'Laptop bags & sleeves' })
    expect(placeCategory('Toner cartridges')).toEqual({ department: 'printers', group: 'Printer ink & toner' })
    expect(placeCategory('Laser printers')).toEqual({ department: 'printers', group: 'Printers' })
    expect(placeCategory('Gaming mice')).toEqual({ department: 'parts', group: 'Input accessories' })
    expect(placeCategory('Online UPS')).toEqual({ department: 'ups', group: 'UPS & power backups' })
    expect(placeCategory('AI workstations')).toEqual({ department: 'laptops', group: 'AI PCs' })
    expect(placeCategory('4K monitors')).toEqual({ department: 'desktops-monitors', group: 'Monitors' })
    expect(departmentForCategory('IT Support Services')).toBe('it-services')
    expect(departmentForCategory('Furniture')).toBeNull()
    const menu = suggestStoreMenu(['Business laptops', 'Ultrabooks', 'Scanners', 'Furniture'])
    const computers = menu.departments.find(d => d.id === 'laptops')!
    expect(computers.groups.find(g => g.label === 'Laptops')?.categories).toEqual(['Business laptops', 'Ultrabooks'])
    expect(computers.categories).toEqual(['Business laptops', 'Ultrabooks'])
    expect(unassignedCategories(menu, ['Ultrabooks', 'Furniture', 'furniture'])).toEqual(['Furniture'])
  })

  it('cleans what the settings screen sends, turns older flat menus into one group, and keeps each category in one place', () => {
    const menu = sanitizeStoreMenu({
      departments: [
        { id: 'x', label: '  Printers  ', icon: 'print', kind: 'products', visible: true, categories: ['Printers', 'printers', ' '] },
        { id: 'x', label: 'Services', icon: 'not-an-icon', kind: 'services', groups: [{ label: 'Support', categories: ['Printers', 'Managed IT'] }, { label: '' }] },
        { label: '' },
        null,
      ],
    })
    expect(menu.departments.map(d => d.id)).toEqual(['x', 'x-2'])
    expect(menu.departments[0]).toMatchObject({ label: 'Printers', groups: [{ label: 'Printers', categories: ['Printers'] }], categories: ['Printers'] })
    expect(menu.departments[1]).toMatchObject({ icon: 'tags', kind: 'services', visible: true, groups: [{ label: 'Support', categories: ['Managed IT'] }] })
    expect(sanitizeStoreMenu('junk')).toEqual({ departments: [] })
  })

  it('serves visible departments with their groups, hiding empty product aisles but keeping services', () => {
    const menu = sanitizeStoreMenu({
      departments: [
        { id: 'computers', label: 'Computers', icon: 'laptop', groups: [
          { label: 'Laptops', categories: ['Business laptops', 'MacBooks'] },
          { label: 'Monitors', categories: ['Monitors'] },
          { label: 'AI PCs', categories: ['AI workstations'] },
        ] },
        { id: 'printers', label: 'Printers', icon: 'print', groups: [{ label: 'Printers', categories: ['Printers'] }] },
        { id: 'cctv', label: 'CCTV', icon: 'video', groups: [{ label: 'Cameras', categories: ['CCTV'] }], visible: false },
        { id: 'svc', label: 'IT services', icon: 'headset', kind: 'services', groups: [{ label: 'IT services', categories: ['Support'] }] },
      ],
    })
    const out = resolveStoreMenu(menu, [
      { category: 'business laptops', inStock: 12, listed: 15 }, { category: 'MacBooks', inStock: 0, listed: 2 },
      { category: 'Monitors', inStock: 5, listed: 5 }, { category: 'CCTV', inStock: 4, listed: 4 },
      { category: 'Printers', inStock: 0, listed: 3 }, { category: 'support', inStock: 0, listed: 5 },
    ])
    expect(out.map(d => d.id)).toEqual(['computers', 'svc'])
    expect(out[0].items).toBe(17)
    expect(out[0].groups).toEqual([
      { label: 'Laptops', items: 12, categories: [{ name: 'Business laptops', items: 12 }] },
      { label: 'Monitors', items: 5, categories: [] }, // heading only: its single category has its own name
    ])
    expect(out[1]).toMatchObject({ kind: 'services', items: 5, groups: [{ label: 'IT services', items: 5, categories: [{ name: 'Support', items: 5 }] }] })
  })
})
