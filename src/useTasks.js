import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { localDay, nextClockDelay, visibleOnSticky } from './domain.js'
import { createRepository } from './repository.js'

const MAX_CLOCK_DELAY = 60_000
const NOTICE_DURATION = 4500

export function useTasks(sticky) {
  const repository = createRepository(window.utools)
  const bridge = window.quickNote
  const tasks = ref([])
  const showCompleted = ref(true)
  const autoOpenSticky = ref(false)
  const edgeCollapse = ref(false)
  const mainViewMode = ref('columns')
  const themeMode = ref('system')
  const now = ref(Date.now())
  const error = ref('')
  const notice = ref('')
  const loaded = ref(false)
  const editing = reactive(new Map())
  let active = true
  let clock
  let noticeTimer
  let unsubscribe
  let unsubscribeError
  let unsubscribeNotice

  const today = computed(() => localDay(now.value))
  const displayTasks = computed(() => {
    const result = tasks.value.filter(task => !sticky || editing.has(task._id) || visibleOnSticky(task, showCompleted.value, now.value))
    const present = new Set(result.map(task => task._id))
    for (const [id, snapshot] of editing) {
      if (!present.has(id)) result.push(snapshot)
    }
    return result
  })

  function scheduleClock() {
    clearTimeout(clock)
    if (!active) return
    const delay = Math.min(MAX_CLOCK_DELAY, nextClockDelay(tasks.value, !sticky || showCompleted.value, now.value))
    clock = setTimeout(() => {
      if (!active) return
      now.value = Date.now()
      scheduleClock()
    }, delay)
  }

  function showNotice(message) {
    clearTimeout(noticeTimer)
    notice.value = message || ''
    if (notice.value) {
      noticeTimer = setTimeout(() => {
        notice.value = ''
      }, NOTICE_DURATION)
    }
  }

  function dismissNotice() {
    clearTimeout(noticeTimer)
    notice.value = ''
  }

  function dismissError() {
    error.value = ''
  }

  function refresh() {
    try {
      const records = repository.list()
      const settings = repository.getSettings()
      tasks.value = records
      showCompleted.value = settings.showCompleted
      autoOpenSticky.value = settings.autoOpenSticky
      edgeCollapse.value = settings.edgeCollapse
      mainViewMode.value = settings.mainViewMode
      themeMode.value = settings.themeMode
      loaded.value = true
      now.value = Date.now()
      if (error.value === '读取失败，当前内容已保留。请重试。') error.value = ''
    } catch {
      error.value = '读取失败，当前内容已保留。请重试。'
    }
  }

  function change(operation) {
    const result = operation()
    bridge.notifyDataChanged()
    return result
  }

  watch([tasks, showCompleted, now], scheduleClock, { flush: 'post' })
  onMounted(() => {
    unsubscribe = bridge.onDataChanged(refresh)
    unsubscribeError = bridge.onError(message => { error.value = message })
    unsubscribeNotice = bridge.onNotice?.(showNotice)
    refresh()
    scheduleClock()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', onVisibility)
  })
  function onVisibility() {
    if (!document.hidden) refresh()
  }
  onUnmounted(() => {
    active = false
    clearTimeout(clock)
    clearTimeout(noticeTimer)
    unsubscribe?.()
    unsubscribeError?.()
    unsubscribeNotice?.()
    window.removeEventListener('focus', refresh)
    document.removeEventListener('visibilitychange', onVisibility)
  })

  return {
    tasks, displayTasks, showCompleted, autoOpenSticky, edgeCollapse, mainViewMode, themeMode, now, today, error, notice, loaded, editing, refresh, dismissNotice, dismissError,
    create: text => change(() => repository.create(text)),
    edit: (task, text) => change(() => repository.edit(task, text)),
    setCompleted: (task, completed) => change(() => repository.setCompleted(task, completed)),
    remove: task => change(() => repository.remove(task)),
    saveSettings: patch => change(() => repository.saveSettings(patch)),
    setEditing(task, active) {
      if (active) editing.set(task._id, { ...task })
      else editing.delete(task._id)
    },
  }
}
