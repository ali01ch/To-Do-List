import { computed, onUnmounted, ref } from 'vue'
import { moveIdToIndex } from '@/utils/reorderIds'

export function usePointerListReorder(
  sourceIds: () => readonly string[],
  options: {
    enabled: () => boolean
    onCommit: (ids: string[]) => void
  },
) {
  const previewIds = ref<string[] | null>(null)
  const draggingId = ref<string | null>(null)
  const blockPointerClick = ref(false)

  let listRoot: HTMLElement | null = null
  let startOrder: string[] = []
  let moved = false
  let cleanupListeners: (() => void) | null = null
  let clickBlockTimer = 0

  const activeIds = computed(() => previewIds.value ?? [...sourceIds()])

  function rowIndexAt(clientY: number): number {
    if (!listRoot) return 0
    const rows = listRoot.querySelectorAll<HTMLElement>('[data-reorder-row]')
    if (rows.length === 0) return 0
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index]
      if (!row) continue
      const rect = row.getBoundingClientRect()
      if (clientY < rect.top + rect.height / 2) return index
    }
    return rows.length - 1
  }

  function onPointerMove(event: PointerEvent): void {
    if (!draggingId.value) return
    event.preventDefault()
    const current = previewIds.value ?? startOrder
    const targetIndex = rowIndexAt(event.clientY)
    const next = moveIdToIndex(current, draggingId.value, targetIndex)
    if (next.join(',') !== current.join(',')) {
      previewIds.value = next
      moved = true
    }
  }

  function stopDrag(): void {
    cleanupListeners?.()
    cleanupListeners = null
    document.body.style.removeProperty('user-select')
    document.body.style.removeProperty('touch-action')

    const final = previewIds.value
    draggingId.value = null
    previewIds.value = null
    listRoot = null

    if (final && moved && final.join(',') !== startOrder.join(',')) {
      options.onCommit(final)
    }

    if (moved) {
      blockPointerClick.value = true
      window.clearTimeout(clickBlockTimer)
      clickBlockTimer = window.setTimeout(() => {
        blockPointerClick.value = false
      }, 280)
    }

    startOrder = []
    moved = false
  }

  function beginReorder(event: PointerEvent, id: string): void {
    if (!options.enabled() || event.button !== 0) return
    cleanupListeners?.()
    cleanupListeners = null

    listRoot = (event.target as HTMLElement | null)?.closest('[data-reorder-list]') ?? null
    if (!listRoot) return

    moved = false
    startOrder = [...sourceIds()]
    draggingId.value = id
    previewIds.value = [...startOrder]
    document.body.style.userSelect = 'none'
    document.body.style.touchAction = 'none'

    const onMove = (pointerEvent: PointerEvent) => onPointerMove(pointerEvent)
    const onEnd = () => stopDrag()

    window.addEventListener('pointermove', onMove, { passive: false })
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
    cleanupListeners = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
    }

    event.preventDefault()
  }

  onUnmounted(() => {
    window.clearTimeout(clickBlockTimer)
    stopDrag()
  })

  return {
    activeIds,
    draggingId,
    blockPointerClick,
    beginReorder,
  }
}