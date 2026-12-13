export function moveIdToIndex(ids: readonly string[], draggedId: string, toIndex: number): string[] {
  const from = ids.indexOf(draggedId)
  if (from === -1) return [...ids]
  const target = Math.max(0, Math.min(toIndex, ids.length - 1))
  if (from === target) return [...ids]
  const next = [...ids]
  next.splice(from, 1)
  next.splice(target, 0, draggedId)
  return next
}

/** Move `draggedId` onto `targetId` in list order (before target when moving up, after when moving down). */
export function reorderIds(ids: readonly string[], draggedId: string, targetId: string): string[] | null {
  const from = ids.indexOf(draggedId)
  const to = ids.indexOf(targetId)
  if (from === -1 || to === -1 || from === to) return null
  const next = [...ids]
  next.splice(from, 1)
  const targetIndex = next.indexOf(targetId)
  const insertAt = from < to ? targetIndex + 1 : targetIndex
  next.splice(insertAt, 0, draggedId)
  return next
}