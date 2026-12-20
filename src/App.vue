<script setup>
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import Icon from './components/Icon.vue'
import TaskComposer from './components/TaskComposer.vue'
import TaskRow from './components/TaskRow.vue'
import { HIDE_DELAY, createdDateLabel, dayDetail, dayLabel, groupTasks, partitionTimelineTasks } from './domain.js'
import { useTasks } from './useTasks.js'
import { useStickyWindow } from './useStickyWindow.js'

const supported = Boolean(window.utools?.db && window.quickNote)
const bridge = window.quickNote
const logo = `${import.meta.env.BASE_URL}logo.png`
const sticky = new URLSearchParams(window.location.search).get('view') === 'sticky'
const state = supported ? useTasks(sticky) : null
const { tasks, displayTasks, showCompleted, autoOpenSticky, edgeCollapse, mainViewMode, themeMode, now, today, error, notice, loaded } = state || {}
const THEME_ORDER = ['system', 'light', 'dark']
const THEME_META = {
  system: { label: '跟随系统', icon: 'theme-system' },
  light: { label: '浅色', icon: 'theme-light' },
  dark: { label: '深色', icon: 'theme-dark' },
}
const currentThemeMode = computed(() => (supported && THEME_META[themeMode.value]) ? themeMode.value : 'system')
const themeMeta = computed(() => THEME_META[currentThemeMode.value])
const nextThemeMode = computed(() => THEME_ORDER[(THEME_ORDER.indexOf(currentThemeMode.value) + 1) % THEME_ORDER.length])
const themeButtonLabel = computed(() => `主题：${themeMeta.value.label}，点击切换`)
const isTimelineMode = computed(() => !sticky && supported && mainViewMode.value === 'timeline')
const groups = computed(() => (!supported || isTimelineMode.value) ? [] : groupTasks(displayTasks.value, today.value, !sticky))
const timelineData = computed(() => isTimelineMode.value ? partitionTimelineTasks(displayTasks.value, state.editing) : { pending: [], completed: [] })
const pendingTotal = computed(() => timelineData.value.pending.reduce((sum, group) => sum + group.tasks.length, 0))
const completedTotal = computed(() => timelineData.value.completed.reduce((sum, group) => sum + group.tasks.length, 0))
const hasHistory = computed(() => sticky && groups.value.some(group => group.day !== today.value))
const pending = computed(() => supported ? tasks.value.filter(task => task.completedAt === null).length : 0)
const completedDaysCollapsed = ref(false)
const completedDaysButton = ref(null)
const collapsibleDays = computed(() => {
  const days = new Set()
  if (sticky || isTimelineMode.value) return days
  for (const { day, tasks } of groups.value) {
    if (day === today.value) continue
    if (tasks.length && tasks.every(task => task.completedAt !== null && !state.editing.has(task._id))) days.add(day)
  }
  return days
})
const timelineGroups = computed(() => {
  if (sticky || isTimelineMode.value) return []
  return completedDaysCollapsed.value
    ? groups.value.filter(group => !collapsibleDays.value.has(group.day))
    : groups.value
})
const completedDaysAction = computed(() => completedDaysCollapsed.value ? '展开已完成的历史日期' : '收起已完成的历史日期')
const composer = ref(null)
const settingsDialog = ref(null)
const settingsButton = ref(null)
const preferences = reactive({ showCompleted: true, autoOpenSticky: false, edgeCollapse: false, mainViewMode: 'columns', themeMode: 'system' })
const preferenceError = ref('')
const pinned = ref(supported ? window.quickNote.isPinned() : true)
const composerHasDraft = ref(false)
const activeMenus = reactive(new Set())
const stickyWindow = supported && sticky ? useStickyWindow(computed(() => composerHasDraft.value || state.editing.size > 0 || activeMenus.size > 0)) : null
const appearance = ref(supported ? bridge.getAppearance() : { acrylic: false, reason: '' })
const colorSchemeMedia = window.matchMedia('(prefers-color-scheme: dark)')
const scrollbarTimers = new Map()
let unsubscribeDataChanged
let unsubscribeActivate
let unsubscribePinned
let unsubscribeAppearance

function syncTheme() {
  const mode = currentThemeMode.value
  const systemDark = typeof bridge?.isDark === 'function' ? Boolean(bridge.isDark()) : colorSchemeMedia.matches
  const dark = mode === 'dark' || (mode === 'system' && systemDark)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.documentElement.classList.toggle('dark-theme', dark)
}
if (supported) watch(themeMode, syncTheme, { immediate: true, flush: 'sync' })
else syncTheme()

function setMenuOpen(id, open) {
  if (open) activeMenus.add(id)
  else activeMenus.delete(id)
}

if (sticky && supported) watch(appearance, value => document.documentElement.classList.toggle('acrylic-window', value.acrylic), { immediate: true })
if (!sticky && supported) watch(timelineGroups, () => {
  if (isTimelineMode.value || !completedDaysCollapsed.value) return
  // 在 Vue 移除日期列前转移其中的键盘焦点。
  const focusedDay = document.activeElement?.closest('.day-column')?.dataset.day
  if (collapsibleDays.value.has(focusedDay)) completedDaysButton.value?.focus({ preventScroll: true })
})

function showScrollbar({ target }) {
  target.toggleAttribute('data-scrolling', true)
  clearTimeout(scrollbarTimers.get(target))
  scrollbarTimers.set(target, setTimeout(() => {
    target.removeAttribute('data-scrolling')
    scrollbarTimers.delete(target)
  }, 600))
}

function syncPreferences() {
  Object.assign(preferences, {
    showCompleted: showCompleted.value,
    autoOpenSticky: autoOpenSticky.value,
    edgeCollapse: edgeCollapse.value,
    mainViewMode: mainViewMode.value,
    themeMode: themeMode.value,
  })
}

function windowAction(action) {
  error.value = ''
  try { action() } catch (failure) { error.value = failure.message || '窗口操作失败，请重试。' }
}
function switchMainViewMode(mode) {
  if (mainViewMode.value === mode) return
  error.value = ''
  try {
    state.saveSettings({ mainViewMode: mode })
  } catch (failure) {
    syncPreferences()
    error.value = failure.message || '设置保存失败，请重试。'
  }
}
function cycleThemeMode() {
  error.value = ''
  try {
    state.saveSettings({ themeMode: nextThemeMode.value })
  } catch (failure) {
    syncPreferences()
    error.value = failure.message || '设置保存失败，请重试。'
  }
}
async function savePreference(key) {
  try {
    state.saveSettings({ [key]: preferences[key] })
    preferenceError.value = ''
  } catch (failure) {
    // 先完成本次 v-model 更新，再回滚原生勾选状态。
    await nextTick()
    syncPreferences()
    preferenceError.value = failure.message || '设置保存失败，请重试。'
  }
}
function openSettings() { preferenceError.value = ''; settingsDialog.value.showModal() }
function onSettingsClick(event) { if (event.target === settingsDialog.value) settingsDialog.value.close() }
if (supported) watch([showCompleted, autoOpenSticky, edgeCollapse, mainViewMode, themeMode], syncPreferences, { immediate: true })

onMounted(async () => {
  colorSchemeMedia.addEventListener('change', syncTheme)
  window.addEventListener('focus', syncTheme)
  document.addEventListener('visibilitychange', syncTheme)
  if (!supported) return
  syncTheme()
  unsubscribeDataChanged = bridge.onDataChanged(syncTheme)
  unsubscribeActivate = window.quickNote.onActivate(async () => {
    state.refresh()
    syncTheme()
    await nextTick()
    if (!state.editing.size && !settingsDialog.value?.open) composer.value?.focus()
  })
  unsubscribePinned = window.quickNote.onPinnedChanged(value => { pinned.value = value })
  unsubscribeAppearance = bridge.onAppearance(value => { appearance.value = value })
  await nextTick()
  composer.value?.focus()
})
onUnmounted(() => {
  colorSchemeMedia.removeEventListener('change', syncTheme)
  window.removeEventListener('focus', syncTheme)
  document.removeEventListener('visibilitychange', syncTheme)
  unsubscribeDataChanged?.()
  unsubscribeActivate?.()
  unsubscribePinned?.()
  unsubscribeAppearance?.()
  for (const timer of scrollbarTimers.values()) clearTimeout(timer)
  scrollbarTimers.clear()
  document.documentElement.classList.remove('acrylic-window')
  document.documentElement.classList.remove('dark-theme')
  delete document.documentElement.dataset.theme
})
</script>

<template>
  <main v-if="!supported" class="unsupported"><img class="unsupported-logo" :src="logo" alt="" /><h1>快记 · Quick note</h1><p>请在 uTools 开发者工具中导入构建目录里的 plugin.json，再使用「快记」或「快记时间线」打开。</p><small>此页面不会在浏览器中保存任务。</small></main>
  <main v-else class="app" :class="sticky ? 'sticky-app' : 'timeline-app'" @scroll.capture.passive="showScrollbar">
    <header v-if="sticky" class="sticky-header" @pointerdown="stickyWindow.beginDrag" @pointermove="stickyWindow.moveDrag" @pointerup="stickyWindow.endDrag" @pointercancel="stickyWindow.endDrag" @lostpointercapture="stickyWindow.endDrag">
      <div class="sticky-brand"><img class="brand-mark" :src="logo" alt="" draggable="false" /><h1>快记</h1></div>
      <nav class="window-actions" aria-label="快贴窗口操作">
        <button type="button" class="icon-button" :class="{ active: pinned }" :aria-pressed="pinned" :aria-label="pinned ? '取消置顶' : '置顶窗口'" :title="pinned ? '取消置顶' : '置顶窗口'" @click="windowAction(() => bridge.setPinned(!pinned))"><Icon name="pin" /></button>
        <button type="button" class="icon-button" aria-label="打开主界面" title="打开主界面" @click="windowAction(() => bridge.openTimeline())"><Icon name="board" /></button>
        <button type="button" class="icon-button close-button" aria-label="关闭快贴" title="关闭快贴" @click="windowAction(() => bridge.closeSticky())"><Icon name="close" /></button>
      </nav>
    </header>
    <header v-else class="main-header">
      <div class="main-heading"><img class="brand-mark" :src="logo" alt="" draggable="false" /><div><h1>快记 <span class="english-name">· Quick note</span></h1><p>随手记一笔，做完勾一下。</p></div></div>
      <div class="main-actions">
        <div class="view-switcher" role="group" aria-label="主界面显示模式">
          <button type="button" class="view-tab" :class="{ active: !isTimelineMode }" :aria-pressed="!isTimelineMode" title="按日分列" @click="switchMainViewMode('columns')"><Icon name="board" /><span>分列</span></button>
          <button type="button" class="view-tab" :class="{ active: isTimelineMode }" :aria-pressed="isTimelineMode" title="时间线模式" @click="switchMainViewMode('timeline')"><Icon name="timeline" /><span>时间线</span></button>
        </div>
        <button type="button" class="secondary-button theme-button" :data-theme-mode="currentThemeMode" :aria-label="themeButtonLabel" :title="themeButtonLabel" @click="cycleThemeMode"><Icon :name="themeMeta.icon" /><span>{{ themeMeta.label }}</span></button>
        <button type="button" class="secondary-button" aria-label="打开快贴" @click="windowAction(() => bridge.openSticky())"><Icon name="note" /><span>打开快贴</span></button>
      </div>
    </header>

    <TaskComposer ref="composer" :create="state.create" :disabled="!loaded" @draft-change="composerHasDraft = $event" />
    <div v-if="error" class="global-error" role="alert"><span>{{ error }}</span><button type="button" class="text-action" @click="state.dismissError(); state.refresh()">重试</button><button type="button" class="icon-button banner-close" aria-label="关闭错误提示" title="关闭错误提示" @click="state.dismissError()"><Icon name="close" /></button></div>
    <div v-if="notice" class="global-notice" role="status"><span>{{ notice }}</span><button type="button" class="icon-button banner-close" aria-label="关闭提示" title="关闭提示" @click="state.dismissNotice()"><Icon name="close" /></button></div>

    <div v-if="sticky" class="sticky-list" :class="{ 'with-timeline': hasHistory }" aria-label="快贴任务列表">
      <section v-for="group in groups" :key="group.day" class="sticky-day" :aria-label="dayLabel(group.day, now)">
        <h2 v-if="hasHistory" class="day-heading"><span>{{ dayLabel(group.day, now) }}</span><small>{{ dayDetail(group.day, now) }}</small></h2>
        <TaskRow v-for="task in group.tasks" :key="task._id" :task="task" :actions="state" :pending-hide="!showCompleted && task.completedAt !== null && task.completedAt + HIDE_DELAY > now" @menu-change="setMenuOpen(task._id, $event)" />
      </section>
      <div v-if="loaded && !groups.length" class="empty-state"><span class="empty-symbol"><Icon name="check" /></span><p>{{ tasks.length ? '眼前的事，都完成了' : '有件小事？先记下来' }}</p><small>{{ tasks.length ? '完成记录留在时间线里。' : '不必分类，写下就好。' }}</small></div>
    </div>
    <div v-else-if="!isTimelineMode" id="timeline-board" class="timeline-board" aria-label="按日期排列的任务">
      <section v-for="group in timelineGroups" :key="group.day" class="day-column" :class="{ 'today-column': group.day === today }" :data-day="group.day" :aria-label="dayLabel(group.day, now)">
        <header class="column-header"><div><h2>{{ dayLabel(group.day, now) }}<span v-if="group.day === today" class="today-dot"></span></h2><p>{{ dayDetail(group.day, now) }}</p></div><span class="task-count" :aria-label="`${group.tasks.length} 条记录`">{{ group.tasks.length }}</span></header>
        <div class="column-list"><TaskRow v-for="task in group.tasks" :key="task._id" :task="task" :actions="state" /><div v-if="!group.tasks.length" class="column-empty"><Icon name="plus" /><p>今天，留一点空白</p><small>新记录会出现在这里。</small></div></div>
      </section>
    </div>
    <div v-else id="focus-timeline-board" class="focus-timeline-layout">
      <section class="focus-pane" aria-labelledby="focus-pane-title">
        <header class="pane-header"><div><h2 id="focus-pane-title">待办<span class="today-dot"></span></h2><p>按建立日期排列</p></div><span class="task-count" :aria-label="`${pendingTotal} 项待办`">{{ pendingTotal }}</span></header>
        <div class="pane-list timeline-pane-list" :class="{ 'with-timeline': timelineData.pending.length > 0 }">
          <section v-for="group in timelineData.pending" :key="group.day" class="timeline-pane-day" :data-day="group.day">
            <h3 class="day-heading"><span>{{ dayLabel(group.day, now) }}</span><small>{{ dayDetail(group.day, now) }}</small></h3>
            <TaskRow v-for="task in group.tasks" :key="task._id" :task="task" :actions="state" />
          </section>
          <div v-if="loaded && !timelineData.pending.length" class="column-empty"><Icon :name="tasks.length ? 'check' : 'plus'" /><p>{{ tasks.length ? '眼前的事，都完成了' : '有件小事？先记下来' }}</p><small>{{ tasks.length ? '完成记录留在右侧时间线里。' : '新记录会出现在这里。' }}</small></div>
        </div>
      </section>
      <section class="completed-timeline-pane" aria-labelledby="completed-pane-title">
        <header class="pane-header"><div><h2 id="completed-pane-title">已完成</h2><p>按完成日期排列</p></div><span class="task-count" :aria-label="`${completedTotal} 条已完成`">{{ completedTotal }}</span></header>
        <div class="pane-list timeline-pane-list" :class="{ 'with-timeline': timelineData.completed.length > 0 }">
          <section v-for="group in timelineData.completed" :key="group.day" class="timeline-pane-day" :data-day="group.day">
            <h3 class="day-heading"><span>{{ dayLabel(group.day, now) }}完成</span><small>{{ dayDetail(group.day, now) }}</small></h3>
            <TaskRow v-for="task in group.tasks" :key="task._id" :task="task" :actions="state" :meta="createdDateLabel(task.createdDay, now)" />
          </section>
          <div v-if="loaded && !timelineData.completed.length" class="column-empty"><Icon name="check" /><p>还没有已完成记录</p><small>在左侧勾选后，会按完成日期留在这里。</small></div>
        </div>
      </section>
    </div>

    <footer class="app-footer">
      <span><span class="status-dot"></span>{{ pending ? `${pending} 项待办` : '暂无待办' }}</span>
      <button
        v-if="!sticky && !isTimelineMode"
        ref="completedDaysButton"
        type="button"
        class="icon-button"
        :class="{ active: completedDaysCollapsed }"
        :disabled="!completedDaysCollapsed && !collapsibleDays.size"
        :aria-label="completedDaysAction"
        :title="completedDaysAction"
        :aria-expanded="!completedDaysCollapsed"
        aria-controls="timeline-board"
        @click="completedDaysCollapsed = !completedDaysCollapsed"
      ><Icon :name="completedDaysCollapsed ? 'expand' : 'collapse'" /></button>
      <button v-if="!sticky" ref="settingsButton" type="button" class="icon-button" aria-label="设置" title="设置" @click="openSettings"><Icon name="settings" /></button>
    </footer>

    <dialog v-if="!sticky" ref="settingsDialog" class="settings-dialog" aria-labelledby="settings-title" @click="onSettingsClick" @close="settingsButton?.focus()">
      <div class="settings-dialog-body">
        <header><h2 id="settings-title">快记设置</h2><button type="button" class="icon-button" aria-label="关闭设置" @click="settingsDialog.close()"><Icon name="close" /></button></header>
        <fieldset><legend>主界面显示模式</legend><label class="preference-option"><input v-model="preferences.mainViewMode" type="radio" name="mainViewMode" value="columns" @change="savePreference('mainViewMode')" /><span><strong>按日分列</strong><small>按创建日期横向分列，留住每天的原始记录。</small></span></label><label class="preference-option"><input v-model="preferences.mainViewMode" type="radio" name="mainViewMode" value="timeline" @change="savePreference('mainViewMode')" /><span><strong>时间线</strong><small>左栏聚焦全部未完成，右栏按完成日期纵向回看。</small></span></label></fieldset>
        <fieldset>
          <legend>外观主题</legend>
          <div class="theme-options">
            <label v-for="mode in THEME_ORDER" :key="mode" class="preference-option theme-option">
              <input v-model="preferences.themeMode" type="radio" name="themeMode" :value="mode" @change="savePreference('themeMode')" />
              <span class="theme-option-label"><Icon :name="THEME_META[mode].icon" /><strong>{{ THEME_META[mode].label }}</strong></span>
            </label>
          </div>
          <p class="setting-hint">主界面右上角也可一键循环切换，主界面与快贴同步生效。</p>
        </fieldset>
        <fieldset><legend>启动方式</legend><label class="setting-option"><span><strong>启动时自动打开快贴</strong><small id="startup-hint">开启后，插件重新启动时只显示快贴；运行中再次打开仍显示主界面。更改不影响当前窗口。</small></span><input v-model="preferences.autoOpenSticky" class="setting-switch" type="checkbox" role="switch" name="autoOpenSticky" aria-label="启动时自动打开快贴" aria-describedby="startup-hint" @change="savePreference('autoOpenSticky')" /></label></fieldset>
        <fieldset>
          <legend>快贴窗口</legend>
          <label class="setting-option"><span><strong>贴边自动收起</strong><small id="edge-hint">拖近顶部或左右外沿自动吸附，移出收起、悬停展开；输入时保持展开，显示器接缝不收起。</small></span><input v-model="preferences.edgeCollapse" class="setting-switch" type="checkbox" role="switch" name="edgeCollapse" aria-label="贴边自动收起" aria-describedby="edge-hint" @change="savePreference('edgeCollapse')" /></label>
          <p v-if="appearance.reason" class="setting-hint" role="status">{{ appearance.reason }}</p>
        </fieldset>
        <fieldset><legend>快贴中的已完成任务</legend><label class="preference-option"><input v-model="preferences.showCompleted" type="radio" name="completed" :value="true" @change="savePreference('showCompleted')" /><span><strong>划线常显</strong><small>保留在原位，随时再次勾选恢复。</small></span></label><label class="preference-option"><input v-model="preferences.showCompleted" type="radio" name="completed" :value="false" @change="savePreference('showCompleted')" /><span><strong>完成后隐藏</strong><small>划线保留 5 秒，期间可再次勾选恢复。</small></span></label></fieldset>
        <p class="settings-note">快贴中的已完成任务设置仅适用于桌面快贴。主界面在「按日分列」模式下，右下角双箭头可收起或展开任务全部完成的历史日期列。</p><p v-if="preferenceError" class="inline-error" role="alert">{{ preferenceError }}</p>
      </div>
    </dialog>
  </main>
</template>
