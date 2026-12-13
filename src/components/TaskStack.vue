<script setup lang="ts">
import { computed } from 'vue'
import type { Task } from '@/domain/types'
import TaskRow from '@/components/TaskRow.vue'
import { usePointerListReorder } from '@/composables/usePointerListReorder'
import { useCatalogStore } from '@/stores/catalogStore'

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

const { activeIds, draggingId, pendingReorderId, blockPointerClick, beginReorder } = usePointerListReorder(
  () => props.tasks.map((item) => item.id),
  {
    enabled: () => Boolean(props.reorder),
    onCommit: (ids) => {
      void catalog.reorderTasksInDisplayOrder(ids)
    },
  },
)

const displayTasks = computed(() => {
  const byId = new Map(props.tasks.map((task) => [task.id, task]))
  return activeIds.value.map((id) => byId.get(id)).filter((task): task is Task => Boolean(task))
})

function tagNames(task: Task): string[] {
  return (catalog.tagsByTask.get(task.id) ?? [])
    .map((tagId) => catalog.tags.find((tag) => tag.id === tagId)?.name)
    .filter((name): name is string => Boolean(name))
}

function listOf(task: Task) {
  return catalog.lists.find((list) => list.id === task.listId)
}

function onToggle(id: string): void {
  if (blockPointerClick.value) return
  catalog.requestToggleComplete(id)
}
</script>

<template>
  <TransitionGroup
    name="task-sort"
    tag="ul"
    data-reorder-list
    class="mt-3 flex flex-col gap-2"
    :class="[
      draggingId || pendingReorderId ? 'reorder-active' : '',
      draggingId ? 'touch-none select-none' : '',
    ]"
  >
    <li
      v-for="task in displayTasks"
      :key="task.id"
      data-reorder-row
      class="rounded-2xl"
    >
      <TaskRow
        :task="task"
        :list="listOf(task)"
        :tags="tagNames(task)"
        :selectable="selectable"
        :selected="selectedIds?.includes(task.id)"
        :reorderable="reorder"
        :dragging="draggingId === task.id"
        :reorder-holding="pendingReorderId === task.id"
        @toggle="onToggle(task.id)"
        @edit="catalog.openEdit(task.id)"
        @remove="catalog.requestRemoveTask(task.id)"
        @select="emit('select', task.id)"
        @reorder-pointer-down="beginReorder($event, task.id)"
      />
    </li>
  </TransitionGroup>
</template>

<style scoped>
:deep(.task-sort-move) {
  transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
}

.reorder-active :deep(.task-sort-move) {
  transition: none !important;
}
</style>