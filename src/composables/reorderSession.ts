import { ref } from 'vue'

/** True while a list reorder hold or drag is in progress (blocks pull-to-refresh, etc.). */
export const reorderSessionActive = ref(false)