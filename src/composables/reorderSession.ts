import { ref } from 'vue'

/** True while a list reorder hold or drag is in progress (blocks pull-to-refresh, etc.). */
export const reorderSessionActive = ref(false)

/** True while a row is picked up for drag — main scroll must stay off until drop. */
export const reorderScrollLocked = ref(false)