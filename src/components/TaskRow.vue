<script setup lang="ts">
import { GripVertical, Pencil, Trash2 } from '@lucide/vue'
import TaskPriorityIcon from '@/components/TaskPriorityIcon.vue'
import type { Task, TaskList } from '@/domain/types'
import { fa } from '@/locales/fa'
import { formatDueWithState } from '@/services/duePhrase'
import { todayDueOn } from '@/utils/dates'
import { toPersianDigits } from '@/utils/digits'
import { formatWeekdayShorts } from '@/utils/weekdays'

defineProps<{
  task: Task
  list?: TaskList
  tags: string[]
  selectable?: boolean
  selected?: boolean
  reorderable?: boolean
  dragging?: boolean
  reorderHolding?: boolean
}>()

const emit = defineEmits<{
  toggle: []
  edit: []
  remove: []
  select: []
  reorderPointerDown: [event: PointerEvent]
}>()

const today = todayDueOn()
</script>

<template>
  <article
    class="flex cursor-pointer items-start gap-2 rounded-2xl border bg-surface px-3 py-3 transition-[box-shadow,transform,border-color,opacity]"
    :class="[
      dragging
        ? 'relative z-20 scale-[1.02] border-accent bg-surface shadow-[var(--shadow)] ring-2 ring-accent/35'
        : 'border-line',
      task.completedAt ? 'opacity-70' : '',
    ]"
    @click="emit('toggle')"
  >
    <label v-if="selectable" class="mt-1 flex size-11 shrink-0 items-center justify-center" @click.stop>
      <input
        type="checkbox"
        class="size-5 accent-accent"
        :checked="selected"
        :aria-label="fa.task.selected"
        @change="emit('select')"
      />
    </label>
    <button
      v-if="reorderable"
      type="button"
      class="mt-1 grid size-11 shrink-0 cursor-grab touch-pan-y place-items-center text-muted active:cursor-grabbing"
      :class="[
        dragging ? 'text-accent touch-none' : '',
        reorderHolding ? 'scale-110 text-accent' : '',
      ]"
      :aria-label="fa.task.reorderHandle"
      @click.stop
      @pointerdown="emit('reorderPointerDown', $event)"
    >
      <GripVertical :size="18" :stroke-width="1.75" aria-hidden="true" />
    </button>
    <button
      type="button"
      role="checkbox"
      class="mt-1 grid size-11 shrink-0 place-items-center rounded-full border border-line"
      :class="task.completedAt ? 'bg-accent text-accent-ink' : 'bg-surface'"
      :aria-checked="task.completedAt ? 'true' : 'false'"
      :aria-label="task.completedAt ? fa.task.uncomplete : fa.task.complete"
      @click.stop="emit('toggle')"
    >
      <span v-if="task.completedAt" aria-hidden="true">✓</span>
    </button>
    <div class="min-w-0 flex-1 py-1 text-start">
      <span class="block truncate text-sm font-medium" :class="task.completedAt ? 'line-through' : ''">{{ task.title }}</span>
      <span class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
        <span v-if="formatDueWithState(task.dueOn, today)" :class="task.dueOn && task.dueOn < today && !task.completedAt ? 'text-overdue' : ''">
          {{ formatDueWithState(task.dueOn, today) }}
          <span v-if="task.dueTime"> {{ toPersianDigits(task.dueTime) }}</span>
        </span>
        <span
          v-if="task.recurrence?.frequency === 'weekly' && task.recurrence.weekdays?.length"
          class="rounded-md bg-accent-soft px-1.5 py-0.5 text-accent"
        >
          {{ fa.task.routine }}
          {{ formatWeekdayShorts(task.recurrence.weekdays) }}
        </span>
        <span v-if="list">{{ list.name }}</span>
        <span v-for="tag in tags" :key="tag">#{{ tag }}</span>
      </span>
    </div>
    <div class="flex shrink-0" dir="ltr" @click.stop>
      <button type="button" class="grid size-11 place-items-center text-muted" :aria-label="fa.task.remove" @click="emit('remove')">
        <Trash2 :size="18" :stroke-width="1.75" aria-hidden="true" />
      </button>
      <button type="button" class="grid size-11 place-items-center text-muted" :aria-label="fa.task.edit" @click="emit('edit')">
        <Pencil :size="18" :stroke-width="1.75" aria-hidden="true" />
      </button>
      <TaskPriorityIcon :priority="task.priority" />
    </div>
  </article>
</template>