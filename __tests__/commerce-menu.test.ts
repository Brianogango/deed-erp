import { describe, expect, it } from 'vitest'
import { departmentForCategory, resolveStoreMenu, sanitizeStoreMenu, suggestStoreMenu, unassignedCategories } from '@/lib/commerce/menu'

describe('store menu', () => {
  it('places ERP categories in the department their name suggests', () => {
    expect(departmentForCategory('Laptops')).toBe('laptops')
    expect(departmentForCategory('Printers')).toBe('printers')
    expect(departmentForCategory('Toner & Ink')).toBe('printers')
    expect(departmentForCategory('CCTV Cameras')).toBe('cctv')
    expect(departmentForCategory('Software Licences')).toBe('software')
    expect(departmentForCategory('IT Support Services')).toBe('it-services')
    expect(departmentForCategory('RAM')).toBe('parts')
    expect(departmentForCategory('Furniture')).toBeNull()
    const menu = suggestStoreMenu(['Laptops', 'Printers', 'CCTV Cameras', 'Furniture'])
    expect(menu.departments.find(d => d.id === 'printers')?.categories).toEqual(['Printers'])
    expect(unassignedCategories(menu, ['Laptops', 'Furniture', 'furniture'])).toEqual(['Furniture'])
  })

  it('cleans what the settings screen sends', () => {
    const menu = sanitizeStoreMenu({
      departments: [
        { id: 'x', label: '  Printers  ', icon: 'print', kind: 'products', visible: true, categories: ['Printers', 'printers', ' '] },
        { id: 'x', label: 'Services', icon: 'not-an-icon', kind: 'services', categories: 'nope' },
        { label: '' },
        null,
      ],
    })
    expect(menu.departments.map(d => d.id)).toEqual(['x', 'x-2'])
    expect(menu.departments[0]).toMatchObject({ label: 'Printers', categories: ['Printers'] })
    expect(menu.departments[1]).toMatchObject({ icon: 'tags', kind: 'services', visible: true, categories: [] })
    expect(sanitizeStoreMenu('junk')).toEqual({ departments: [] })
  })

  it('serves visible departments in order, hiding empty product aisles but keeping services', () => {
    const menu = sanitizeStoreMenu({
      departments: [
        { id: 'laptops', label: 'Laptops', icon: 'laptop', categories: ['Laptops'] },
        { id: 'printers', label: 'Printers', icon: 'print', categories: ['Printers'] },
        { id: 'cctv', label: 'CCTV', icon: 'video', categories: ['CCTV'], visible: false },
        { id: 'svc', label: 'IT services', icon: 'headset', kind: 'services', categories: ['Support'] },
      ],
    })
    const out = resolveStoreMenu(menu, [{ category: 'laptops', inStock: 12, listed: 15 }, { category: 'CCTV', inStock: 4, listed: 4 }, { category: 'Printers', inStock: 0, listed: 3 }, { category: 'support', inStock: 0, listed: 5 }])
    expect(out.map(d => d.id)).toEqual(['laptops', 'svc'])
    expect(out[0]).toMatchObject({ items: 12, categories: [{ name: 'Laptops', items: 12 }] })
    expect(out[1]).toMatchObject({ kind: 'services', items: 5, categories: [{ name: 'Support', items: 5 }] })
  })
})
