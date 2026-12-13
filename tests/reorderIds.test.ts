import { describe, expect, it } from 'vitest'
import { moveIdToIndex, reorderIds } from '@/utils/reorderIds'

describe('moveIdToIndex', () => {
  it('inserts the id at the requested index', () => {
    expect(moveIdToIndex(['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b'])
    expect(moveIdToIndex(['a', 'b', 'c'], 'a', 2)).toEqual(['b', 'c', 'a'])
  })
})

describe('reorderIds', () => {
  it('moves an id to the target position', () => {
    expect(reorderIds(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b'])
    expect(reorderIds(['a', 'b', 'c'], 'a', 'c')).toEqual(['b', 'c', 'a'])
  })

  it('returns null when ids are missing or unchanged', () => {
    expect(reorderIds(['a', 'b'], 'x', 'a')).toBeNull()
    expect(reorderIds(['a', 'b'], 'a', 'a')).toBeNull()
  })
})