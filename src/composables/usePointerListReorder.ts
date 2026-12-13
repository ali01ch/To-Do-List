import { computed, onUnmounted, ref } from 'vue'
import { moveIdToIndex } from '@/utils/reorderIds'

const HOLD_MS_TOUCH = 480
const HOLD_MS_MOUSE = 340
const CANCEL_MOVE_PX = 14
const AUTO_SCROLL_ZONE_PX = 72
const AUTO_SCROLL_MAX_STEP = 16

function scrollParent(element: HTMLElement | null): HTMLElement | null {
  let node = element?.parentElement ?? null
  while (node) {
    const style = getComputedStyle(node)
    if (/(auto|scroll)/.test(style.overflowY)) return node
    node = node.parentElement
  }
  return null
}

export function usePointerListReorder(
  sourceIds: () => readonly string[],
  options: {
    enabled: () => boolean
    onCommit: (ids: string[]) => void
  },
) {
  const previewIds = ref<string[] | null>(null)
  const draggingId = ref<string | null>(null)
  const pendingReorderId = ref<string | null>(null)
  const blockPointerClick = ref(false)

  let listRoot: HTMLElement | null = null
  let scrollContainer: HTMLElement | null = null
  let startOrder: string[] = []
  let moved = false
  let cleanupListeners: (() => void) | null = null
  let clickBlockTimer = 0
  let holdTimer = 0
  let autoScrollFrame = 0
  let lastPointerY = 0
  let pendingTaskId: string | null = null
  let activePointerId: number | null = null
  let startX = 0
  let startY = 0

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

  function stopAutoScroll(): void {
    if (autoScrollFrame) window.cancelAnimationFrame(autoScrollFrame)
    autoScrollFrame = 0
  }

  function tickAutoScroll(): void {
    autoScrollFrame = 0
    if (!draggingId.value || !scrollContainer) return
    const rect = scrollContainer.getBoundingClientRect()
    let delta = 0
    if (lastPointerY < rect.top + AUTO_SCROLL_ZONE_PX) {
      const pull = (rect.top + AUTO_SCROLL_ZONE_PX - lastPointerY) / AUTO_SCROLL_ZONE_PX
      delta = -AUTO_SCROLL_MAX_STEP * pull
    } else if (lastPointerY > rect.bottom - AUTO_SCROLL_ZONE_PX) {
      const pull = (lastPointerY - (rect.bottom - AUTO_SCROLL_ZONE_PX)) / AUTO_SCROLL_ZONE_PX
      delta = AUTO_SCROLL_MAX_STEP * pull
    }
    if (delta !== 0) {
      scrollContainer.scrollTop += delta
      autoScrollFrame = window.requestAnimationFrame(tickAutoScroll)
    }
  }

  function queueAutoScroll(): void {
    if (!autoScrollFrame) autoScrollFrame = window.requestAnimationFrame(tickAutoScroll)
  }

  function onDragMove(event: PointerEvent): void {
    if (!draggingId.value || event.pointerId !== activePointerId) return
    event.preventDefault()
    lastPointerY = event.clientY
    const current = previewIds.value ?? startOrder
    const targetIndex = rowIndexAt(event.clientY)
    const next = moveIdToIndex(current, draggingId.value, targetIndex)
    if (next.join(',') !== current.join(',')) {
      previewIds.value = next
      moved = true
    }
    queueAutoScroll()
  }

  function clearDragStyles(): void {
    document.body.style.removeProperty('user-select')
    document.body.style.removeProperty('touch-action')
  }

  function finishDragSession(commit: boolean): void {
    window.clearTimeout(holdTimer)
    stopAutoScroll()
    cleanupListeners?.()
    cleanupListeners = null
    clearDragStyles()

    const wasDragging = draggingId.value !== null
    const final = previewIds.value
    const hadMoved = moved
    const orderAtStart = startOrder

    draggingId.value = null
    previewIds.value = null
    pendingReorderId.value = null
    pendingTaskId = null
    listRoot = null
    scrollContainer = null
    activePointerId = null
    startOrder = []
    moved = false

    if (commit && wasDragging && final && hadMoved && final.join(',') !== orderAtStart.join(',')) {
      options.onCommit(final)
    }

    if (wasDragging && hadMoved) {
      blockPointerClick.value = true
      window.clearTimeout(clickBlockTimer)
      clickBlockTimer = window.setTimeout(() => {
        blockPointerClick.value = false
      }, 280)
    }
  }

  function attachDragListeners(): void {
    const onMove = (event: PointerEvent) => onDragMove(event)
    const onEnd = (event: PointerEvent) => {
      if (activePointerId !== null && event.pointerId !== activePointerId) return
      finishDragSession(true)
    }

    window.addEventListener('pointermove', onMove, { passive: false })
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
    cleanupListeners = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
    }
  }

  function activateDrag(id: string): void {
    if (pendingTaskId !== id) return
    pendingTaskId = null
    pendingReorderId.value = null
    draggingId.value = id
    previewIds.value = [...startOrder]
    scrollContainer = scrollParent(listRoot)
    document.body.style.userSelect = 'none'
    document.body.style.touchAction = 'none'
    cleanupListeners?.()
    attachDragListeners()
  }

  function beginReorder(event: PointerEvent, id: string): void {
    if (!options.enabled() || event.button !== 0) return
    finishDragSession(false)

    listRoot = (event.target as HTMLElement | null)?.closest('[data-reorder-list]') ?? null
    if (!listRoot) return

    moved = false
    startOrder = [...sourceIds()]
    pendingTaskId = id
    pendingReorderId.value = id
    activePointerId = event.pointerId
    startX = event.clientX
    startY = event.clientY
    lastPointerY = event.clientY

    const holdMs = event.pointerType === 'touch' ? HOLD_MS_TOUCH : HOLD_MS_MOUSE

    const onPendingMove = (pointerEvent: PointerEvent) => {
      if (pointerEvent.pointerId !== activePointerId || pendingTaskId !== id) return
      const dx = pointerEvent.clientX - startX
      const dy = pointerEvent.clientY - startY
      if (dx * dx + dy * dy >= CANCEL_MOVE_PX * CANCEL_MOVE_PX) {
        finishDragSession(false)
      }
    }

    const onPendingEnd = (pointerEvent: PointerEvent) => {
      if (activePointerId !== null && pointerEvent.pointerId !== activePointerId) return
      finishDragSession(false)
    }

    window.addEventListener('pointermove', onPendingMove, { passive: true })
    window.addEventListener('pointerup', onPendingEnd)
    window.addEventListener('pointercancel', onPendingEnd)
    cleanupListeners = () => {
      window.removeEventListener('pointermove', onPendingMove)
      window.removeEventListener('pointerup', onPendingEnd)
      window.removeEventListener('pointercancel', onPendingEnd)
    }

    holdTimer = window.setTimeout(() => activateDrag(id), holdMs)
  }

  onUnmounted(() => {
    window.clearTimeout(clickBlockTimer)
    finishDragSession(false)
  })

  return {
    activeIds,
    draggingId,
    pendingReorderId,
    blockPointerClick,
    beginReorder,
  }
}