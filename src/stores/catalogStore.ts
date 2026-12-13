import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { toDataError, type DataErrorCode } from '@/domain/errors'
import type {
  FocusSession,
  NewProject,
  NewProjectTask,
  NewTask,
  NewTaskList,
  Project,
  ProjectTask,
  ProjectTaskPatch,
  Tag,
  Task,
  TaskList,
  TaskPatch,
  TaskTag,
} from '@/domain/types'
import { fa } from '@/locales/fa'
import {
  focusRepository,
  listRepository,
  projectRepository,
  projectTaskRepository,
  tagRepository,
  taskRepository,
} from '@/repositories/container'
import { nextWeeklyDueOn } from '@/services/recurrence'
import { nowIso } from '@/utils/dates'
import { toPersianDigits } from '@/utils/digits'

export interface CreatePreset {
  title?: string
  dueOn?: string | null
  listId?: string | null
}

export type EditorState = { mode: 'create'; title: string; dueOn: string | null; listId: string | null } | { mode: 'edit'; taskId: string }

export type ProjectTaskEditorState = { mode: 'edit'; taskId: string }

interface PendingTaskToggle {
  id: string
  label: string
  completing: boolean
}

type PendingProjectTaskToggle = PendingTaskToggle

export type PendingDelete =
  | { kind: 'task'; id: string; label: string }
  | { kind: 'tasks'; ids: string[]; count: number }
  | { kind: 'list'; id: string; label: string }
  | { kind: 'tag'; id: string; label: string }
  | { kind: 'project'; id: string; label: string }
  | { kind: 'projectTask'; id: string; label: string }

interface UndoEntry {
  message: string
  undo: () => Promise<void>
}

export const NOTICE_DURATION_MS = 2200
export const UNDO_DURATION_MS = 3500

export const useCatalogStore = defineStore('catalog', () => {
  const tasks = ref<Task[]>([])
  const lists = ref<TaskList[]>([])
  const projects = ref<Project[]>([])
  const projectTasks = ref<ProjectTask[]>([])
  const tags = ref<Tag[]>([])
  const links = ref<TaskTag[]>([])
  const sessions = ref<FocusSession[]>([])
  const status = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const actionError = ref<DataErrorCode | null>(null)
  const editor = ref<EditorState | null>(null)
  const projectTaskEditor = ref<ProjectTaskEditorState | null>(null)
  const undoEntry = ref<UndoEntry | null>(null)
  const notice = ref<string | null>(null)
  const pendingDelete = ref<PendingDelete | null>(null)
  const deleteBusy = ref(false)
  const pendingTaskToggle = ref<PendingTaskToggle | null>(null)
  const taskToggleBusy = ref(false)
  const pendingProjectTaskToggle = ref<PendingProjectTaskToggle | null>(null)
  const projectTaskToggleBusy = ref(false)
  let createLock = false
  let undoTimer = 0
  let noticeTimer = 0
  let resolvePendingDelete: ((confirmed: boolean) => void) | null = null
  let resolvePendingTaskToggle: ((confirmed: boolean) => void) | null = null
  let resolvePendingProjectTaskToggle: ((confirmed: boolean) => void) | null = null

  function dismissPendingConfirmDialogs(): void {
    if (resolvePendingDelete) resolvePendingDelete(false)
    resolvePendingDelete = null
    pendingDelete.value = null
    if (resolvePendingTaskToggle) resolvePendingTaskToggle(false)
    resolvePendingTaskToggle = null
    pendingTaskToggle.value = null
    if (resolvePendingProjectTaskToggle) resolvePendingProjectTaskToggle(false)
    resolvePendingProjectTaskToggle = null
    pendingProjectTaskToggle.value = null
  }

  const taskToggleDialog = computed(() => {
    const pending = pendingTaskToggle.value
    if (!pending) return null
    return pending.completing
      ? {
          title: fa.task.confirmCompleteNamed.replace('{title}', pending.label),
          body: fa.task.confirmToggleBody,
          confirmLabel: fa.task.complete,
        }
      : {
          title: fa.task.confirmUncompleteNamed.replace('{title}', pending.label),
          body: fa.task.confirmToggleBody,
          confirmLabel: fa.task.uncomplete,
        }
  })

  const projectTaskToggleDialog = computed(() => {
    const pending = pendingProjectTaskToggle.value
    if (!pending) return null
    return pending.completing
      ? {
          title: fa.project.confirmCompleteNamed.replace('{title}', pending.label),
          body: fa.project.confirmToggleBody,
          confirmLabel: fa.task.complete,
        }
      : {
          title: fa.project.confirmUncompleteNamed.replace('{title}', pending.label),
          body: fa.project.confirmToggleBody,
          confirmLabel: fa.task.uncomplete,
        }
  })

  const deleteDialog = computed(() => {
    const pending = pendingDelete.value
    if (!pending) return null
    if (pending.kind === 'task') {
      return {
        title: fa.task.confirmTaskNamed.replace('{title}', pending.label),
        body: fa.task.confirmTaskBody,
      }
    }
    if (pending.kind === 'tasks') {
      return {
        title: fa.task.confirmTasks,
        body: `${toPersianDigits(pending.count)} کار انتخاب شده است.\n${fa.task.confirmTasksBody}`,
      }
    }
    if (pending.kind === 'list') {
      return {
        title: fa.task.confirmListNamed.replace('{title}', pending.label),
        body: fa.task.confirmListBody,
      }
    }
    if (pending.kind === 'project') {
      return {
        title: fa.project.confirmNamed.replace('{title}', pending.label),
        body: fa.project.confirmBody,
      }
    }
    if (pending.kind === 'projectTask') {
      return {
        title: fa.project.confirmTaskNamed.replace('{title}', pending.label),
        body: fa.project.confirmTaskBody,
      }
    }
    return {
      title: fa.task.confirmTagNamed.replace('{title}', pending.label),
      body: fa.task.confirmTagBody,
    }
  })

  const tagsByTask = computed(() => {
    const map = new Map<string, string[]>()
    for (const link of links.value) {
      const current = map.get(link.taskId) ?? []
      current.push(link.tagId)
      map.set(link.taskId, current)
    }
    return map
  })

  const activeLists = computed(() => lists.value.filter((list) => list.archivedAt === null))

  function replaceTask(task: Task): void {
    const index = tasks.value.findIndex((item) => item.id === task.id)
    if (index === -1) tasks.value.push(task)
    else tasks.value.splice(index, 1, task)
  }

  function replaceProjectTask(task: ProjectTask): void {
    const index = projectTasks.value.findIndex((item) => item.id === task.id)
    if (index === -1) projectTasks.value.push(task)
    else projectTasks.value.splice(index, 1, task)
  }

  function showNotice(message: string): void {
    undoEntry.value = null
    window.clearTimeout(undoTimer)
    notice.value = message
    window.clearTimeout(noticeTimer)
    noticeTimer = window.setTimeout(() => {
      notice.value = null
    }, NOTICE_DURATION_MS)
  }

  function showUndo(entry: UndoEntry): void {
    notice.value = null
    window.clearTimeout(noticeTimer)
    undoEntry.value = entry
    window.clearTimeout(undoTimer)
    undoTimer = window.setTimeout(() => {
      undoEntry.value = null
    }, UNDO_DURATION_MS)
  }

  async function undo(): Promise<void> {
    const entry = undoEntry.value
    undoEntry.value = null
    window.clearTimeout(undoTimer)
    if (!entry) return
    try {
      await entry.undo()
    } catch (error) {
      actionError.value = toDataError(error).code
    }
  }

  async function load(): Promise<void> {
    status.value = 'loading'
    actionError.value = null
    try {
      const [taskRows, listRows, projectRows, projectTaskRows, tagRows, linkRows, sessionRows] = await Promise.all([
        taskRepository.list(),
        listRepository.list(),
        projectRepository.list(),
        projectTaskRepository.list(),
        tagRepository.list(),
        taskRepository.listLinks(),
        focusRepository.list(),
      ])
      tasks.value = taskRows
      lists.value = listRows
      projects.value = projectRows
      projectTasks.value = projectTaskRows
      tags.value = tagRows
      links.value = linkRows
      sessions.value = sessionRows
      status.value = 'ready'
    } catch (error) {
      status.value = 'error'
      actionError.value = toDataError(error).code
    }
  }

  function openCreate(preset: CreatePreset = {}): void {
    editor.value = {
      mode: 'create',
      title: preset.title?.trim() ?? '',
      dueOn: preset.dueOn === undefined ? null : preset.dueOn,
      listId: preset.listId ?? null,
    }
  }

  function openEdit(taskId: string): void {
    editor.value = { mode: 'edit', taskId }
  }

  function closeEditor(): void {
    editor.value = null
  }

  async function createTask(input: NewTask, tagIds: string[] = []): Promise<Task | undefined> {
    if (createLock) return undefined
    createLock = true
    actionError.value = null
    try {
      const task = await taskRepository.create(input)
      if (tagIds.length > 0) await taskRepository.setTags(task.id, tagIds)
      replaceTask(task)
      links.value = links.value.filter((link) => link.taskId !== task.id).concat(tagIds.map((tagId) => ({ taskId: task.id, tagId })))
      showNotice('کار ثبت شد')
      return task
    } catch (error) {
      actionError.value = toDataError(error).code
      return undefined
    } finally {
      createLock = false
    }
  }

  async function updateTask(id: string, patch: TaskPatch, tagIds?: string[]): Promise<void> {
    actionError.value = null
    try {
      const task = await taskRepository.update(id, patch)
      if (tagIds) await taskRepository.setTags(id, tagIds)
      replaceTask(task)
      if (tagIds) {
        links.value = links.value.filter((link) => link.taskId !== id).concat(tagIds.map((tagId) => ({ taskId: id, tagId })))
      }
    } catch (error) {
      actionError.value = toDataError(error).code
    }
  }

  async function spawnNextOccurrence(source: Task): Promise<void> {
    if (!source.recurrence || !source.dueOn || source.recurrence.frequency !== 'weekly') return
    const nextDue = nextWeeklyDueOn(source.dueOn, source.recurrence)
    if (!nextDue) return
    const next = await taskRepository.create({
      title: source.title,
      description: source.description,
      notes: source.notes,
      dueOn: nextDue,
      dueTime: source.dueTime,
      priority: source.priority,
      listId: source.listId,
      recurrence: {
        ...source.recurrence,
        generatedCount: source.recurrence.generatedCount + 1,
      },
    })
    const sourceTags = tagsByTask.value.get(source.id) ?? []
    if (sourceTags.length > 0) {
      await taskRepository.setTags(next.id, sourceTags)
      links.value = links.value.concat(sourceTags.map((tagId) => ({ taskId: next.id, tagId })))
    }
    replaceTask(next)
  }

  async function toggleComplete(id: string): Promise<void> {
    const task = tasks.value.find((item) => item.id === id)
    if (!task) return
    const previous = task.completedAt
    const shouldSpawn = !previous && task.recurrence !== null
    task.completedAt = previous ? null : nowIso()
    try {
      const saved = previous ? await taskRepository.uncomplete(id) : await taskRepository.complete(id)
      replaceTask(saved)
      if (shouldSpawn) await spawnNextOccurrence(saved)
    } catch (error) {
      task.completedAt = previous
      actionError.value = toDataError(error).code
    }
  }

  function askTaskToggle(pending: PendingTaskToggle): Promise<boolean> {
    dismissPendingConfirmDialogs()
    pendingTaskToggle.value = pending
    return new Promise((resolve) => {
      resolvePendingTaskToggle = resolve
    })
  }

  function cancelPendingTaskToggle(): void {
    if (taskToggleBusy.value) return
    pendingTaskToggle.value = null
    resolvePendingTaskToggle?.(false)
    resolvePendingTaskToggle = null
  }

  async function confirmPendingTaskToggle(): Promise<void> {
    const pending = pendingTaskToggle.value
    const resolve = resolvePendingTaskToggle
    if (!pending || taskToggleBusy.value) {
      if (!pending) {
        resolvePendingTaskToggle = null
        resolve?.(false)
      }
      return
    }
    taskToggleBusy.value = true
    try {
      await toggleComplete(pending.id)
      pendingTaskToggle.value = null
      resolvePendingTaskToggle = null
      resolve?.(actionError.value === null)
    } finally {
      taskToggleBusy.value = false
    }
  }

  function requestToggleComplete(id: string): void {
    const task = tasks.value.find((item) => item.id === id)
    if (!task) return
    void askTaskToggle({
      id,
      label: task.title,
      completing: task.completedAt === null,
    })
  }

  function askDelete(pending: PendingDelete): Promise<boolean> {
    dismissPendingConfirmDialogs()
    pendingDelete.value = pending
    return new Promise((resolve) => {
      resolvePendingDelete = resolve
    })
  }

  function cancelPendingDelete(): void {
    if (deleteBusy.value) return
    pendingDelete.value = null
    resolvePendingDelete?.(false)
    resolvePendingDelete = null
  }

  async function confirmPendingDelete(): Promise<void> {
    const pending = pendingDelete.value
    const resolve = resolvePendingDelete
    if (!pending || deleteBusy.value) {
      if (!pending) {
        resolvePendingDelete = null
        resolve?.(false)
      }
      return
    }
    deleteBusy.value = true
    try {
      if (pending.kind === 'task') await removeTask(pending.id)
      else if (pending.kind === 'tasks') await removeTasks(pending.ids)
      else if (pending.kind === 'list') await removeList(pending.id)
      else if (pending.kind === 'project') await removeProject(pending.id)
      else if (pending.kind === 'projectTask') await removeProjectTask(pending.id)
      else await removeTag(pending.id)
      pendingDelete.value = null
      resolvePendingDelete = null
      resolve?.(actionError.value === null)
    } finally {
      deleteBusy.value = false
    }
  }

  async function requestRemoveTask(id: string): Promise<boolean> {
    const task = tasks.value.find((item) => item.id === id)
    if (!task) return false
    return askDelete({ kind: 'task', id, label: task.title })
  }

  async function requestRemoveTasks(ids: string[]): Promise<boolean> {
    if (ids.length === 0) return false
    return askDelete({ kind: 'tasks', ids: [...ids], count: ids.length })
  }

  async function requestRemoveList(id: string): Promise<boolean> {
    const list = lists.value.find((item) => item.id === id)
    if (!list) return false
    return askDelete({ kind: 'list', id, label: list.name })
  }

  async function requestRemoveTag(id: string): Promise<boolean> {
    const tag = tags.value.find((item) => item.id === id)
    if (!tag) return false
    return askDelete({ kind: 'tag', id, label: tag.name })
  }

  async function removeTask(id: string): Promise<void> {
    const task = tasks.value.find((item) => item.id === id)
    if (!task) return
    actionError.value = null
    try {
      await taskRepository.softDelete(id)
      tasks.value = tasks.value.filter((item) => item.id !== id)
      if (editor.value?.mode === 'edit' && editor.value.taskId === id) editor.value = null
      showUndo({
        message: `«${task.title}» حذف شد`,
        undo: async () => {
          const restored = await taskRepository.restore(id)
          replaceTask(restored)
        },
      })
    } catch (error) {
      actionError.value = toDataError(error).code
    }
  }

  async function removeTasks(ids: string[]): Promise<void> {
    if (ids.length === 0) return
    const snapshot = tasks.value.filter((task) => ids.includes(task.id))
    actionError.value = null
    try {
      for (const id of ids) await taskRepository.softDelete(id)
      const idSet = new Set(ids)
      tasks.value = tasks.value.filter((task) => !idSet.has(task.id))
      showUndo({
        message: 'کارهای انتخاب‌شده حذف شدند',
        undo: async () => {
          for (const task of snapshot) replaceTask(await taskRepository.restore(task.id))
        },
      })
    } catch (error) {
      actionError.value = toDataError(error).code
      await load()
    }
  }

  async function completeTasks(ids: string[]): Promise<void> {
    actionError.value = null
    try {
      for (const id of ids) {
        const task = tasks.value.find((item) => item.id === id)
        if (!task || task.completedAt) continue
        replaceTask(await taskRepository.complete(id))
      }
    } catch (error) {
      actionError.value = toDataError(error).code
      await load()
    }
  }

  async function duplicateTask(id: string): Promise<void> {
    actionError.value = null
    try {
      const copy = await taskRepository.duplicate(id)
      const tagIds = await taskRepository.tagIds(copy.id)
      replaceTask(copy)
      links.value.push(...tagIds.map((tagId) => ({ taskId: copy.id, tagId })))
      showNotice('یک کپی ساخته شد')
    } catch (error) {
      actionError.value = toDataError(error).code
    }
  }

  async function reorderTasksInDisplayOrder(orderedIds: string[]): Promise<void> {
    if (orderedIds.length < 2) return
    const tasksInOrder = orderedIds
      .map((id) => tasks.value.find((item) => item.id === id))
      .filter((item): item is Task => Boolean(item))
    if (tasksInOrder.length !== orderedIds.length) return

    const sortOrders = tasksInOrder.map((item) => item.sortOrder).sort((left, right) => left - right)
    const previous = new Map(tasksInOrder.map((item) => [item.id, item.sortOrder]))
    const patches: { id: string; sortOrder: number }[] = []

    for (let index = 0; index < orderedIds.length; index += 1) {
      const id = orderedIds[index]
      if (!id) continue
      const newOrder = sortOrders[index]
      if (newOrder === undefined) continue
      const task = tasks.value.find((item) => item.id === id)
      if (task && task.sortOrder !== newOrder) {
        task.sortOrder = newOrder
        patches.push({ id, sortOrder: newOrder })
      }
    }
    if (patches.length === 0) return

    actionError.value = null
    try {
      const saved = await Promise.all(patches.map((patch) => taskRepository.update(patch.id, { sortOrder: patch.sortOrder })))
      for (const task of saved) replaceTask(task)
    } catch (error) {
      for (const [id, sortOrder] of previous) {
        const task = tasks.value.find((item) => item.id === id)
        if (task) task.sortOrder = sortOrder
      }
      actionError.value = toDataError(error).code
    }
  }

  async function createList(input: NewTaskList): Promise<TaskList | undefined> {
    actionError.value = null
    try {
      const list = await listRepository.create(input)
      lists.value.push(list)
      lists.value.sort((left, right) => left.sortOrder - right.sortOrder)
      return list
    } catch (error) {
      actionError.value = toDataError(error).code
      return undefined
    }
  }

  async function updateList(id: string, patch: Partial<Pick<TaskList, 'name' | 'color' | 'icon'>>): Promise<void> {
    actionError.value = null
    try {
      const list = await listRepository.update(id, patch)
      const index = lists.value.findIndex((item) => item.id === id)
      if (index >= 0) lists.value.splice(index, 1, list)
    } catch (error) {
      actionError.value = toDataError(error).code
    }
  }

  async function setListArchived(id: string, archived: boolean): Promise<void> {
    actionError.value = null
    try {
      const list = await listRepository.setArchived(id, archived)
      const index = lists.value.findIndex((item) => item.id === id)
      if (index >= 0) lists.value.splice(index, 1, list)
    } catch (error) {
      actionError.value = toDataError(error).code
    }
  }

  async function removeList(id: string): Promise<void> {
    actionError.value = null
    try {
      await listRepository.remove(id)
      lists.value = lists.value.filter((list) => list.id !== id)
      const now = nowIso()
      tasks.value = tasks.value.map((task) => (task.listId === id ? { ...task, listId: null, updatedAt: now } : task))
    } catch (error) {
      actionError.value = toDataError(error).code
    }
  }

  async function createProject(input: NewProject): Promise<Project | undefined> {
    actionError.value = null
    try {
      const project = await projectRepository.create(input)
      projects.value.push(project)
      projects.value.sort((left, right) => left.sortOrder - right.sortOrder)
      showNotice(fa.project.created)
      return project
    } catch (error) {
      actionError.value = toDataError(error).code
      return undefined
    }
  }

  async function updateProject(id: string, patch: Partial<Pick<Project, 'name' | 'description' | 'color' | 'icon' | 'targetOn'>>): Promise<void> {
    actionError.value = null
    try {
      const project = await projectRepository.update(id, patch)
      const index = projects.value.findIndex((item) => item.id === id)
      if (index >= 0) projects.value.splice(index, 1, project)
    } catch (error) {
      actionError.value = toDataError(error).code
    }
  }

  async function setProjectArchived(id: string, archived: boolean): Promise<void> {
    actionError.value = null
    try {
      const project = await projectRepository.setArchived(id, archived)
      const index = projects.value.findIndex((item) => item.id === id)
      if (index >= 0) projects.value.splice(index, 1, project)
    } catch (error) {
      actionError.value = toDataError(error).code
    }
  }

  async function requestRemoveProject(id: string): Promise<boolean> {
    const project = projects.value.find((item) => item.id === id)
    if (!project) return false
    return askDelete({ kind: 'project', id, label: project.name })
  }

  async function removeProject(id: string): Promise<void> {
    actionError.value = null
    try {
      await projectRepository.remove(id)
      projects.value = projects.value.filter((project) => project.id !== id)
      projectTasks.value = projectTasks.value.filter((task) => task.projectId !== id)
    } catch (error) {
      actionError.value = toDataError(error).code
    }
  }

  async function createProjectTask(input: NewProjectTask): Promise<ProjectTask | undefined> {
    actionError.value = null
    try {
      const task = await projectTaskRepository.create(input)
      replaceProjectTask(task)
      showNotice(fa.project.taskAdded)
      return task
    } catch (error) {
      actionError.value = toDataError(error).code
      return undefined
    }
  }

  async function updateProjectTask(id: string, patch: ProjectTaskPatch): Promise<void> {
    actionError.value = null
    try {
      replaceProjectTask(await projectTaskRepository.update(id, patch))
    } catch (error) {
      actionError.value = toDataError(error).code
    }
  }

  async function toggleProjectTaskComplete(id: string): Promise<void> {
    const task = projectTasks.value.find((item) => item.id === id)
    if (!task) return
    const previous = task.completedAt
    task.completedAt = previous ? null : nowIso()
    try {
      const saved = previous ? await projectTaskRepository.uncomplete(id) : await projectTaskRepository.complete(id)
      replaceProjectTask(saved)
    } catch (error) {
      task.completedAt = previous
      actionError.value = toDataError(error).code
    }
  }

  function askProjectTaskToggle(pending: PendingProjectTaskToggle): Promise<boolean> {
    dismissPendingConfirmDialogs()
    pendingProjectTaskToggle.value = pending
    return new Promise((resolve) => {
      resolvePendingProjectTaskToggle = resolve
    })
  }

  function cancelPendingProjectTaskToggle(): void {
    if (projectTaskToggleBusy.value) return
    pendingProjectTaskToggle.value = null
    resolvePendingProjectTaskToggle?.(false)
    resolvePendingProjectTaskToggle = null
  }

  async function confirmPendingProjectTaskToggle(): Promise<void> {
    const pending = pendingProjectTaskToggle.value
    const resolve = resolvePendingProjectTaskToggle
    if (!pending || projectTaskToggleBusy.value) {
      if (!pending) {
        resolvePendingProjectTaskToggle = null
        resolve?.(false)
      }
      return
    }
    projectTaskToggleBusy.value = true
    try {
      await toggleProjectTaskComplete(pending.id)
      pendingProjectTaskToggle.value = null
      resolvePendingProjectTaskToggle = null
      resolve?.(actionError.value === null)
    } finally {
      projectTaskToggleBusy.value = false
    }
  }

  function requestToggleProjectTaskComplete(id: string): void {
    const task = projectTasks.value.find((item) => item.id === id)
    if (!task) return
    void askProjectTaskToggle({
      id,
      label: task.title,
      completing: task.completedAt === null,
    })
  }

  function openProjectTaskEdit(taskId: string): void {
    projectTaskEditor.value = { mode: 'edit', taskId }
  }

  function closeProjectTaskEditor(): void {
    projectTaskEditor.value = null
  }

  async function requestRemoveProjectTask(id: string): Promise<boolean> {
    const task = projectTasks.value.find((item) => item.id === id)
    if (!task) return false
    return askDelete({ kind: 'projectTask', id, label: task.title })
  }

  async function removeProjectTask(id: string): Promise<void> {
    const task = projectTasks.value.find((item) => item.id === id)
    if (!task) return
    actionError.value = null
    try {
      await projectTaskRepository.softDelete(id)
      projectTasks.value = projectTasks.value.filter((item) => item.id !== id)
      if (projectTaskEditor.value?.taskId === id) projectTaskEditor.value = null
      showUndo({
        message: `«${task.title}» حذف شد`,
        undo: async () => {
          replaceProjectTask(await projectTaskRepository.restore(id))
        },
      })
    } catch (error) {
      actionError.value = toDataError(error).code
    }
  }

  async function createTag(name: string): Promise<Tag | undefined> {
    actionError.value = null
    try {
      const tag = await tagRepository.create({ name })
      tags.value.push(tag)
      tags.value.sort((left, right) => left.name.localeCompare(right.name, 'fa'))
      return tag
    } catch (error) {
      actionError.value = toDataError(error).code
      return undefined
    }
  }

  async function removeTag(id: string): Promise<void> {
    actionError.value = null
    try {
      await tagRepository.remove(id)
      tags.value = tags.value.filter((tag) => tag.id !== id)
      links.value = links.value.filter((link) => link.tagId !== id)
    } catch (error) {
      actionError.value = toDataError(error).code
    }
  }

  function rememberSession(session: FocusSession): void {
    sessions.value = [session, ...sessions.value.filter((item) => item.id !== session.id)]
  }

  return {
    tasks,
    lists,
    projects,
    projectTasks,
    tags,
    links,
    sessions,
    status,
    actionError,
    editor,
    projectTaskEditor,
    undoEntry,
    notice,
    pendingDelete,
    deleteBusy,
    deleteDialog,
    taskToggleDialog,
    taskToggleBusy,
    projectTaskToggleDialog,
    projectTaskToggleBusy,
    tagsByTask,
    activeLists,
    load,
    openCreate,
    openEdit,
    closeEditor,
    createTask,
    updateTask,
    toggleComplete,
    requestToggleComplete,
    cancelPendingTaskToggle,
    confirmPendingTaskToggle,
    requestRemoveTask,
    requestRemoveTasks,
    requestRemoveList,
    requestRemoveTag,
    cancelPendingDelete,
    confirmPendingDelete,
    completeTasks,
    duplicateTask,
    reorderTasksInDisplayOrder,
    createList,
    updateList,
    setListArchived,
    createProject,
    updateProject,
    setProjectArchived,
    requestRemoveProject,
    createProjectTask,
    updateProjectTask,
    toggleProjectTaskComplete,
    requestToggleProjectTaskComplete,
    cancelPendingProjectTaskToggle,
    confirmPendingProjectTaskToggle,
    openProjectTaskEdit,
    closeProjectTaskEditor,
    requestRemoveProjectTask,
    createTag,
    rememberSession,
    undo,
    showNotice,
  }
})
