import { describe, expect, it } from 'vitest'
import { addPosition, childrenOf, managersFromPositions, movePosition, removePosition, sanitizePositions, shiftPosition, starterPositions, type OrgPosition } from '@/lib/hr/org-positions'

const p = (id: string, parentId: string | null, order = 0, employeeIds: string[] = []): OrgPosition => ({ id, title: id.toUpperCase(), parentId, order, employeeIds })

describe('org positions', () => {
  it('starts from the shared company chart', () => {
    const list = starterPositions()
    const top = childrenOf(list, null)
    expect(top.map(x => x.title)).toEqual(['C.E.O', 'C.O.O'])
    expect(childrenOf(list, top[1].id).map(x => x.title)).toEqual(['HR Lead', 'Customer Success Lead', 'Marketing Lead', 'Sales Lead', 'Finance Lead', 'Technical Lead'])
  })

  it('moves a position with everything under it, but never under itself', () => {
    const list = [p('a', null), p('b', 'a', 0), p('c', 'b', 0), p('d', 'a', 1)]
    const moved = movePosition(list, 'b', 'd')
    expect(moved.find(x => x.id === 'b')!.parentId).toBe('d')
    expect(moved.find(x => x.id === 'c')!.parentId).toBe('b')
    expect(movePosition(list, 'b', 'c')).toBe(list)
  })

  it('reorders siblings and deletes by lifting children up', () => {
    const list = [p('a', null), p('b', 'a', 0), p('c', 'a', 1), p('d', 'c', 0)]
    expect(childrenOf(shiftPosition(list, 'c', -1), 'a').map(x => x.id)).toEqual(['c', 'b'])
    const removed = removePosition(list, 'c')
    expect(removed.find(x => x.id === 'd')!.parentId).toBe('a')
    expect(addPosition(list, 'New', 'b').filter(x => x.parentId === 'b')).toHaveLength(1)
  })

  it('cleans bad input and breaks loops', () => {
    const list = sanitizePositions([{ id: 'x', title: 'X', parentId: 'y' }, { id: 'y', title: 'Y', parentId: 'x' }, { id: 'bad id!', title: 'Z' }, null])
    expect(list).toHaveLength(2)
    expect(list.some(x => x.parentId === null)).toBe(true)
  })

  it('derives managers from the people in the positions above', () => {
    const list = [p('coo', null, 0, ['dennis']), p('ops', 'coo', 0, ['edwin']), p('tech', 'coo', 1), p('tech2', 'tech', 0, ['kevin'])]
    const m = managersFromPositions(list)
    expect(m.get('dennis')).toBeNull()
    expect(m.get('edwin')).toBe('dennis')
    expect(m.get('kevin')).toBe('dennis')
  })
})
