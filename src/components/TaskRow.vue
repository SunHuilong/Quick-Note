<script setup>
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { HIDE_DELAY, submitsText } from '../domain.js'
import Icon from './Icon.vue'

const props = defineProps({
  task: { type: Object, required: true },
  actions: { type: Object, required: true },
  pendingHide: Boolean,
  hideCompleted: Boolean,
  now: Number,
  meta: { type: String, default: '' },
})
const emit = defineEmits(['menu-change'])
const row = ref(null)
const editing = ref(false)
const draft = ref('')
const original = ref(null)
const editor = ref(null)
const textButton = ref(null)
const moreButton = ref(null)
const actionsEl = ref(null)
const confirmEl = ref(null)
const menu = ref(false)
const confirming = ref(false)
const error = ref('')
const conflict = ref(null)
let composing = false
let saveAfterComposition = false
let suppressBlur = false
let suppressBlurTimer
let editorObserver
let lastEditorWidth = 0
const completed = computed(() => props.task.completedAt !== null)
const isPendingHide = computed(() => props.pendingHide || (props.hideCompleted && completed.value && typeof props.now === 'number' && props.task.completedAt + HIDE_DELAY > props.now))
const menuOpen = computed(() => menu.value || confirming.value)

function closeMenu() {
  menu.value = false
  confirming.value = false
}
function toggleMenu() {
  if (menuOpen.value) closeMenu()
  else {
    menu.value = true
    confirming.value = false
  }
}
function outsideMenu(event) {
  if (
    moreButton.value?.contains(event.target) ||
    actionsEl.value?.contains(event.target) ||
    confirmEl.value?.contains(event.target)
  ) return
  closeMenu()
}
function menuKeydown(event) {
  if (event.key !== 'Escape') return
  const hadFocus = row.value?.contains(document.activeElement)
  event.preventDefault()
  event.stopPropagation()
  closeMenu()
  if (hadFocus) moreButton.value?.focus()
}
watch(menuOpen, open => {
  emit('menu-change', open)
  if (open) {
    document.addEventListener('pointerdown', outsideMenu, true)
    document.addEventListener('keydown', menuKeydown, true)
  } else {
    document.removeEventListener('pointerdown', outsideMenu, true)
    document.removeEventListener('keydown', menuKeydown, true)
  }
}, { flush: 'sync' })

function adjustEditorHeight() {
  if (!editor.value) return
  editor.value.style.height = 'auto'
  editor.value.style.height = `${Math.min(240, editor.value.scrollHeight)}px`
}
function resizeEditor() {
  if (!conflict.value) error.value = ''
  adjustEditorHeight()
}
function disconnectEditorObserver() {
  editorObserver?.disconnect()
  editorObserver = null
  lastEditorWidth = 0
}
function observeEditorResize() {
  disconnectEditorObserver()
  if (!editor.value || typeof ResizeObserver !== 'function') return
  lastEditorWidth = editor.value.clientWidth
  editorObserver = new ResizeObserver(entries => {
    const width = entries[0]?.contentRect.width || 0
    if (width && width !== lastEditorWidth) {
      lastEditorWidth = width
      adjustEditorHeight()
    }
  })
  editorObserver.observe(editor.value)
}

async function beginEdit() {
  original.value = { ...props.task }
  draft.value = props.task.text
  error.value = ''
  conflict.value = null
  closeMenu()
  editing.value = true
  composing = false
  saveAfterComposition = false
  suppressBlur = false
  clearTimeout(suppressBlurTimer)
  window.addEventListener('blur', blur)
  document.addEventListener('pointerdown', outsideEditor, true)
  props.actions.setEditing(props.task, true)
  await nextTick()
  if (!editing.value || !editor.value) return
  editor.value.focus()
  adjustEditorHeight()
  observeEditorResize()
}
async function finishEdit(restoreFocus = true) {
  editing.value = false
  saveAfterComposition = false
  suppressBlur = false
  clearTimeout(suppressBlurTimer)
  disconnectEditorObserver()
  window.removeEventListener('blur', blur)
  document.removeEventListener('pointerdown', outsideEditor, true)
  error.value = ''
  conflict.value = null
  props.actions.setEditing(original.value || props.task, false)
  if (restoreFocus) {
    await nextTick()
    textButton.value?.focus()
  }
}
function save(restoreFocus = true) {
  if (!editing.value || conflict.value) return
  try {
    if (draft.value.trim() !== original.value.text) props.actions.edit(original.value, draft.value)
    finishEdit(restoreFocus)
  } catch (failure) {
    error.value = failure.message || '保存失败，草稿已保留。'
    conflict.value = failure.latest || null
    props.actions.refresh()
  }
}
function blur() {
  if (!editing.value) return
  if (composing) saveAfterComposition = true
  else save(false)
}
function onEditorBlur() {
  if (suppressBlur) {
    suppressBlur = false
    clearTimeout(suppressBlurTimer)
    return
  }
  blur()
}
function outsideEditor(event) {
  if (!editor.value?.contains(event.target)) {
    suppressBlur = true
    clearTimeout(suppressBlurTimer)
    suppressBlurTimer = setTimeout(() => { suppressBlur = false }, 0)
    blur()
  }
}
function compositionStart() { composing = true }
async function compositionEnd() {
  composing = false
  if (!saveAfterComposition) return
  saveAfterComposition = false
  await nextTick()
  save(false)
}
function acceptLatest() {
  original.value = { ...conflict.value }
  conflict.value = null
  error.value = ''
  editor.value.focus()
}
function keydown(event) {
  if (event.isComposing || event.keyCode === 229) return
  if (submitsText(event)) { event.preventDefault(); save() }
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finishEdit() }
}
async function toggle(event) {
  try {
    props.actions.setCompleted(props.task, event.target.checked)
    error.value = ''
  } catch (failure) {
    error.value = failure.message
    props.actions.refresh()
  }
  await nextTick()
  event.target.checked = completed.value
}
function remove() {
  try { props.actions.remove(props.task) }
  catch (failure) { error.value = failure.message; props.actions.refresh() }
  closeMenu()
}
onUnmounted(() => {
  clearTimeout(suppressBlurTimer)
  disconnectEditorObserver()
  window.removeEventListener('blur', blur)
  document.removeEventListener('pointerdown', outsideEditor, true)
  document.removeEventListener('pointerdown', outsideMenu, true)
  document.removeEventListener('keydown', menuKeydown, true)
  if (editing.value) props.actions.setEditing(original.value || props.task, false)
  if (menuOpen.value) emit('menu-change', false)
})
</script>

<template>
  <article ref="row" class="task-row" :class="{ completed }" :data-task-id="task._id">
    <div class="task-line">
      <input class="task-checkbox" type="checkbox" :checked="completed" :disabled="editing || confirming" :aria-label="`${completed ? '恢复' : '完成'}任务：${task.text}`" @change="toggle" />
      <div class="task-content">
        <textarea v-if="editing" ref="editor" v-model="draft" class="task-editor" aria-label="编辑任务内容，Enter 或离开编辑框保存，Esc 取消" rows="1" @input="resizeEditor" @keydown="keydown" @blur="onEditorBlur" @compositionstart="compositionStart" @compositionend="compositionEnd" />
        <button v-else ref="textButton" type="button" class="task-text" :title="'点击编辑'" @click="beginEdit">{{ task.text }}</button>
        <small v-if="meta && !editing" class="task-meta">{{ meta }}</small>
        <small v-if="isPendingHide && !editing" class="hide-hint">即将隐藏，取消勾选可恢复</small>
      </div>
      <button v-if="!editing" ref="moreButton" type="button" class="icon-button task-more" :aria-label="`任务操作：${task.text}`" :aria-expanded="menuOpen" title="任务操作" @click="toggleMenu"><Icon name="more" /></button>
    </div>
    <div v-if="menu && !confirming" ref="actionsEl" class="row-actions"><button type="button" class="text-action" @click="beginEdit">编辑</button><button type="button" class="text-action danger" @click="confirming = true">删除</button><button type="button" class="text-action" @click="closeMenu">收起</button></div>
    <div v-if="confirming" ref="confirmEl" class="delete-confirm" role="group" aria-label="确认删除任务"><span>删除这条记录？</span><button type="button" class="text-action danger" @click="remove">确认删除</button><button type="button" class="text-action" @click="closeMenu">取消</button></div>
    <p v-if="error" class="inline-error" role="alert">{{ error }}</p>
    <div v-if="editing && conflict" class="conflict-box">
      <small>最新内容 · {{ conflict.completedAt === null ? '未完成' : '已完成' }}</small>
      <p>{{ conflict.text }}</p>
      <button type="button" class="text-action" @click="acceptLatest">已核对，保留草稿继续编辑</button>
    </div>
  </article>
</template>
