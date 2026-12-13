<script setup lang="ts">
import { ref } from 'vue'
import type { Task } from '@/domain/types'
import TaskRow from '@/components/TaskRow.vue'
import { useCatalogStore } from '@/stores/catalogStore'
import { reorderIds } from '@/utils/reorderIds'

const props = defineProps<{
  tasks: Task[]
  selectable?: boolean
  selectedIds?: string[]
  reorder?: boolean
}>()

const emit = defineEmits<{
  select: [id: string]
}>()

const catalog = useCatalogStore()
const draggingId = ref<string | null>(null)
const dragOverId = ref<string | null>(null)

function tagNames(task: Task): string[] {
  return (catalog.tagsByTask.get(task.id) ?? [])
    .map((tagId) => catalog.tags.find((tag) => tag.id === tagId)?.name)
    .filter((name): name is string => Boolean(name))
}

function listOf(task: Task) {
  return catalog.lists.find((list) => list.id === task.listId)
}

function onDragStart(event: DragEvent, id: string): void {
  if (!props.reorder) return
  draggingId.value = id
  const transfer = event.dataTransfer
  if (!transfer) return
  transfer.setData('text/plain', id)
  transfer.effectAllowed = 'move'
}

function onDragEnd(): void {
  draggingId.value = null
  dragOverId.value = null
}

function onDragOver(event: DragEvent, id: string): void {
  if (!props.reorder || !draggingId.value || draggingId.value === id) return
  event.preventDefault()
  dragOverId.value = id
}

function onDragLeave(id: string): void {
  if (dragOverId.value === id) dragOverId.value = null
}

function onDrop(event: DragEvent, targetId: string): void {
  if (!props.reorder) return
  event.preventDefault()
  const draggedId = draggingId.value ?? event.dataTransfer?.getData('text/plain') ?? ''
  onDragEnd()
  if (!draggedId) return
  const ids = props.tasks.map((item) => item.id)
  const next = reorderIds(ids, draggedId, targetId)
  if (next) void catalog.reorderTasksInDisplayOrder(next)
}
</script>

<template>
  <ul class="mt-3 space-y-2">
    <li
      v-for="task in tasks"
      :key="task.id"
      class="rounded-2xl transition-[box-shadow,opacity]"
      :class="[
        draggingId === task.id ? 'opacity-55' : '',
        dragOverId === task.id && draggingId !== task.id
          ? 'shadow-[inset_0_0_0_2px_var(--accent)]'
          : '',
      ]"
      @dragover="onDragOver($event, task.id)"
      @dragleave="onDragLeave(task.id)"
      @drop="onDrop($event, task.id)"
    >
      <TaskRow
        :task="task"
        :list="listOf(task)"
        :tags="tagNames(task)"
        :selectable="selectable"
        :selected="selectedIds?.includes(task.id)"
        :reorderable="reorder"
        @toggle="catalog.requestToggleComplete(task.id)"
        @edit="catalog.openEdit(task.id)"
        @remove="catalog.requestRemoveTask(task.id)"
        @select="emit('select', task.id)"
        @reorder-drag-start="onDragStart($event, task.id)"
        @reorder-drag-end="onDragEnd"
      />
    </li>
  </ul>
</template>