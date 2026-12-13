import { computed, onUnmounted, ref } from 'vue'
import { reorderScrollLocked, reorderSessionActive } from '@/composables/reorderSession'
import { moveIdToIndex } from '@/utils/reorderIds'

const HOLD_MS_TOUCH = 520
const HOLD_MS_MOUSE = 340
const CANCEL_SCROLL_PX_TOUCH = 30
const CANCEL_SCROLL_PX_MOUSE = 18
const AUTO_SCROLL_ZONE_PX = 80
const AUTO_SCROLL_MAX_STEP = 18

function scrollParent(element: HTMLElement | null): HTMLElement | null {
  let node = element?.parentElement ?? null
  while (node) {
    const style = getComputedStyle(node)
    if (/(auto|scroll)/.test(style.overflowY)) return node
    node = node.parentElement
  }
  return null
}

function isScrollCancel(pointerType: string, dx: number, dy: number): boolean {
  const limit = pointerType === 'touch' ? CANCEL_SCROLL_PX_TOUCH : CANCEL_SCROLL_PX_MOUSE
  if (Math.abs(dy) < limit) return false
  return Math.abs(dy) >= Math.abs(dx) * 1.15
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
  let scrollOverflowBefore = ''
  let scrollTouchActionBefore = ''
  let scrollOverscrollBefore = ''
  let scrollTouchMoveBlocker: ((event: TouchEvent) => void) | null = null
  let startOrder: string[] = []
  let moved = false
  let cleanupListeners: (() => void) | null = null
  let clickBlockTimer = 0
  let holdTimer = 0
  let autoScrollFrame = 0
  let dragMoveFrame = 0
  let pendingMoveY = 0
  let lastPointerY = 0
  let pendingTaskId: string | null = null
  let activePointerId: number | null = null
  let activePointerType = 'mouse'
  let captureTarget: HTMLElement | null = null
  let startX = 0
  let startY = 0

  const activeIds = computed(() => previewIds.value ?? [...sourceIds()])

  function setSessionActive(active: boolean): void {
    reorderSessionActive.value = active
  }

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

  function applyDragMove(clientY: number): void {
    if (!draggingId.value) return
    lastPointerY = clientY
    const current = previewIds.value ?? startOrder
    const targetIndex = rowIndexAt(clientY)
    const next = moveIdToIndex(current, draggingId.value, targetIndex)
    if (next.join(',') !== current.join(',')) {
      previewIds.value = next
      moved = true
    }
    queueAutoScroll()
  }

  function onDragMove(event: PointerEvent): void {
    if (!draggingId.value || event.pointerId !== activePointerId) return
    event.preventDefault()
    pendingMoveY = event.clientY
    if (!dragMoveFrame) {
      dragMoveFrame = window.requestAnimationFrame(() => {
        dragMoveFrame = 0
        applyDragMove(pendingMoveY)
      })
    }
  }

  function onTouchMoveWhileDragging(event: TouchEvent): void {
    if (!reorderScrollLocked.value) return
    event.preventDefault()
  }

  function lockScrollContainer(): void {
    scrollContainer = scrollParent(listRoot) ?? document.getElementById('main')
    if (!scrollContainer) return
    scrollOverflowBefore = scrollContainer.style.overflow
    scrollTouchActionBefore = scrollContainer.style.touchAction
    scrollOverscrollBefore = scrollContainer.style.overscrollBehavior
    scrollContainer.style.overflow = 'hidden'
    scrollContainer.style.touchAction = 'none'
    scrollContainer.style.overscrollBehavior = 'none'

    scrollTouchMoveBlocker = (event: TouchEvent) => {
      if (reorderScrollLocked.value) event.preventDefault()
    }
    scrollContainer.addEventListener('touchmove', scrollTouchMoveBlocker, { passive: false })
  }

  function unlockScrollContainer(): void {
    if (scrollContainer && scrollTouchMoveBlocker) {
      scrollContainer.removeEventListener('touchmove', scrollTouchMoveBlocker)
    }
    scrollTouchMoveBlocker = null
    if (scrollContainer) {
      scrollContainer.style.overflow = scrollOverflowBefore
      scrollContainer.style.touchAction = scrollTouchActionBefore
      scrollContainer.style.overscrollBehavior = scrollOverscrollBefore
    }
    scrollContainer = null
    scrollOverflowBefore = ''
    scrollTouchActionBefore = ''
    scrollOverscrollBefore = ''
    reorderScrollLocked.value = false
  }

  function releaseCapture(): void {
    if (captureTarget && activePointerId !== null) {
      try {
        if (captureTarget.hasPointerCapture(activePointerId)) {
          captureTarget.releasePointerCapture(activePointerId)
        }
      } catch {
        // ignore release errors when the pointer is already gone
      }
    }
    captureTarget = null
  }

  function clearDragStyles(): void {
    document.body.style.removeProperty('user-select')
    document.body.style.removeProperty('touch-action')
  }

  function finishDragSession(commit: boolean): void {
    window.clearTimeout(holdTimer)
    stopAutoScroll()
    if (dragMoveFrame) {
      window.cancelAnimationFrame(dragMoveFrame)
      dragMoveFrame = 0
    }
    cleanupListeners?.()
    cleanupListeners = null
    releaseCapture()
    unlockScrollContainer()
    clearDragStyles()
    setSessionActive(false)

    const wasDragging = draggingId.value !== null
    const final = previewIds.value
    const hadMoved = moved
    const orderAtStart = [...startOrder]

    draggingId.value = null
    previewIds.value = null
    pendingReorderId.value = null
    pendingTaskId = null
    listRoot = null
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
      }, 320)
    }
  }

  function attachDragListeners(): void {
    const onMove = (event: PointerEvent) => onDragMove(event)
    const onEnd = (event: PointerEvent) => {
      if (activePointerId !== null && event.pointerId !== activePointerId) return
      finishDragSession(true)
    }
    const onTouchMove = (event: TouchEvent) => onTouchMoveWhileDragging(event)

    window.addEventListener('pointermove', onMove, { passive: false })
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
    document.addEventListener('touchmove', onTouchMove, { passive: false })
    cleanupListeners = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
      document.removeEventListener('touchmove', onTouchMove)
    }
  }

  function activateDrag(id: string): void {
    if (pendingTaskId !== id) return
    pendingTaskId = null
    pendingReorderId.value = null
    draggingId.value = id
    previewIds.value = [...startOrder]
    reorderScrollLocked.value = true
    lockScrollContainer()
    document.body.style.userSelect = 'none'
    document.body.style.touchAction = 'none'

    if (captureTarget && activePointerId !== null) {
      try {
        captureTarget.setPointerCapture(activePointerId)
      } catch {
        // some browsers reject capture on buttons; pointer listeners still run
      }
    }

    if (activePointerType === 'touch' && 'vibrate' in navigator) {
      navigator.vibrate(12)
    }

    cleanupListeners?.()
    attachDragListeners()
    applyDragMove(lastPointerY)
  }

  function beginReorder(event: PointerEvent, id: string): void {
    if (!options.enabled() || event.button !== 0) return
    finishDragSession(false)

    listRoot = (event.target as HTMLElement | null)?.closest('[data-reorder-list]') ?? null
    if (!listRoot) return

    captureTarget = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
    moved = false
    startOrder = [...sourceIds()]
    pendingTaskId = id
    pendingReorderId.value = id
    activePointerId = event.pointerId
    activePointerType = event.pointerType
    startX = event.clientX
    startY = event.clientY
    lastPointerY = event.clientY
    setSessionActive(true)

    const holdMs = event.pointerType === 'touch' ? HOLD_MS_TOUCH : HOLD_MS_MOUSE

    const onPendingMove = (pointerEvent: PointerEvent) => {
      if (pointerEvent.pointerId !== activePointerId || pendingTaskId !== id) return
      lastPointerY = pointerEvent.clientY
      const dx = pointerEvent.clientX - startX
      const dy = pointerEvent.clientY - startY
      if (isScrollCancel(activePointerType, dx, dy)) {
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