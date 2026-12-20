import test from 'node:test'
import assert from 'node:assert/strict'
import { createRepository, SETTINGS_KEY } from '../src/repository.js'
import { localDay, dayLabel, dayDetail, createdDateLabel, groupTasks, partitionTimelineTasks, visibleOnSticky, nextClockDelay, submitsText } from '../src/domain.js'

function fixture() {
  const docs = new Map()
  let revision = 0
  let time = new Date(2026, 10, 11, 23, 59, 58).getTime()
  let sequence = 0
  const host = {
    db: {
      get: id => structuredClone(docs.get(id) || null),
      allDocs: prefix => structuredClone([...docs].filter(([id]) => id.startsWith(prefix)).map(([, doc]) => doc)),
      put(doc) {
        if (docs.get(doc._id)?._rev !== doc._rev) return { error: true, name: 'conflict' }
        const rev = `${++revision}-test`
        docs.set(doc._id, structuredClone({ ...doc, _rev: rev }))
        return { ok: true, id: doc._id, rev }
      },
      remove(doc) {
        if (docs.get(doc._id)?._rev !== doc._rev) return { error: true, name: 'conflict' }
        docs.delete(doc._id)
        return { ok: true }
      },
    },
    dbStorage: {
      getItem: key => structuredClone(docs.get(key) || null),
      setItem: (key, value) => docs.set(key, structuredClone(value)),
    },
  }
  const options = { now: () => time, uuid: () => String(++sequence) }
  return { host, docs, repo: createRepository(host, options), other: createRepository(host, options), setTime: value => { time = value } }
}

test('跨日编辑和完成保留创建日期；新记录使用当天日期', () => {
  const { repo, setTime } = fixture()
  const first = repo.create('  昨天的任务\n第二行  ')
  assert.equal(first.createdDay, '2026-11-11')
  assert.equal(first.text, '昨天的任务\n第二行')
  const today = new Date(2026, 10, 12, 8).getTime()
  setTime(today)
  const changed = repo.edit(first, '修改历史任务')
  const completed = repo.setCompleted(changed, true)
  assert.equal(completed.createdDay, '2026-11-11')
  assert.equal(completed.createdAt, first.createdAt)
  assert.equal(completed.completedAt, today)
  assert.equal(repo.create('今天新建').createdDay, '2026-11-12')
  assert.equal(repo.setCompleted(completed, false).completedAt, null)
})

test('空白内容不保存；每条任务单独存储，设置不混入列表', () => {
  const { repo, docs } = fixture()
  assert.throws(() => repo.create(' \n '), /写点内容/)
  const task = repo.create('第一条')
  assert.throws(() => repo.edit(task, ''), /写点内容/)
  repo.create('第二条')
  repo.saveSettings({ showCompleted: false })
  assert.equal(repo.list().length, 2)
  assert.equal(docs.size, 3)
  assert.deepEqual(repo.getSettings(), { showCompleted: false, autoOpenSticky: false, edgeCollapse: false, mainViewMode: 'columns', themeMode: 'system' })
  assert.ok(docs.has(SETTINGS_KEY))
})

test('两个窗口编辑同一记录时保留已提交版本，显式核对后才允许再保存', () => {
  const { repo, other } = fixture()
  const original = repo.create('原始内容')
  const latest = other.edit(original, '另一个窗口的修改')
  assert.throws(() => repo.edit(original, '未提交草稿'), error => error.code === 'conflict' && error.latest.text === latest.text)
  assert.equal(repo.list()[0].text, latest.text)
  const reviewed = repo.edit(latest, '核对后提交的草稿')
  assert.equal(reviewed.text, '核对后提交的草稿')
})

test('完成与删除也检查版本；已经删除的记录不复活', () => {
  const { repo, other } = fixture()
  const original = repo.create('任务')
  const latest = other.setCompleted(original, true)
  assert.throws(() => repo.remove(original), { code: 'conflict' })
  assert.throws(() => repo.setCompleted(original, false), { code: 'conflict' })
  repo.remove(latest)
  assert.throws(() => repo.edit(latest, '旧草稿'), { code: 'missing' })
  assert.deepEqual(repo.list(), [])
})

test('数据库写入失败不会报告成功，也不修改原始快照', () => {
  const { repo, host } = fixture()
  const task = repo.create('原文')
  host.db.put = () => ({ error: true, message: '磁盘已满' })
  assert.throws(() => repo.edit(task, '草稿'), /磁盘已满/)
  assert.equal(task.text, '原文')
  assert.equal(repo.list()[0].text, '原文')
  assert.throws(() => repo.create('未保存'), /保存失败/)
})

test('读取后写入前发生冲突时，也返回数据库中的最新内容', () => {
  const { repo, host, docs } = fixture()
  const task = repo.create('旧内容')
  host.db.put = () => {
    docs.set(task._id, { ...task, text: '同时写入的内容', _rev: '99-test' })
    return { error: true, name: 'conflict' }
  }
  assert.throws(() => repo.edit(task, '草稿'), error => error.code === 'conflict' && error.latest.text === '同时写入的内容')
})

test('显示偏好默认常显，写入失败可检测', () => {
  const { repo, host } = fixture()
  assert.deepEqual(repo.getSettings(), { showCompleted: true, autoOpenSticky: false, edgeCollapse: false, mainViewMode: 'columns', themeMode: 'system' })
  host.dbStorage.setItem = () => {}
  assert.throws(() => repo.saveSettings({ showCompleted: false }), /没有保存成功/)
})

test('旧设置默认不自动启动快贴，两个选项交错保存时互不覆盖', () => {
  const { repo, other, host } = fixture()
  host.dbStorage.setItem(SETTINGS_KEY, { showCompleted: false })
  assert.deepEqual(repo.getSettings(), { showCompleted: false, autoOpenSticky: false, edgeCollapse: false, mainViewMode: 'columns', themeMode: 'system' })
  other.saveSettings({ autoOpenSticky: true })
  assert.deepEqual(repo.getSettings(), { showCompleted: false, autoOpenSticky: true, edgeCollapse: false, mainViewMode: 'columns', themeMode: 'system' })
  repo.saveSettings({ showCompleted: true })
  assert.deepEqual(other.getSettings(), { showCompleted: true, autoOpenSticky: true, edgeCollapse: false, mainViewMode: 'columns', themeMode: 'system' })
  other.saveSettings({ autoOpenSticky: false })
  assert.deepEqual(repo.getSettings(), { showCompleted: true, autoOpenSticky: false, edgeCollapse: false, mainViewMode: 'columns', themeMode: 'system' })
})

test('旧透明度设置不影响快贴，其他偏好仍可独立保存', () => {
  const { repo, other, host } = fixture()
  host.dbStorage.setItem(SETTINGS_KEY, { stickyOpacity: 100 })
  repo.saveSettings({ autoOpenSticky: true })
  repo.saveSettings({ edgeCollapse: true })
  other.saveSettings({ showCompleted: false })
  other.saveSettings({ mainViewMode: 'timeline' })
  assert.deepEqual(repo.getSettings(), { showCompleted: false, autoOpenSticky: true, edgeCollapse: true, mainViewMode: 'timeline', themeMode: 'system' })
})

test('主题偏好默认跟随系统，支持持久化和跨项合并，损坏值回退默认', () => {
  const { repo, other, host } = fixture()
  assert.equal(repo.getSettings().themeMode, 'system')

  repo.saveSettings({ themeMode: 'light' })
  assert.equal(other.getSettings().themeMode, 'light')

  other.saveSettings({ mainViewMode: 'timeline', showCompleted: false })
  assert.deepEqual(repo.getSettings(), { showCompleted: false, autoOpenSticky: false, edgeCollapse: false, mainViewMode: 'timeline', themeMode: 'light' })

  repo.saveSettings({ themeMode: 'dark' })
  assert.deepEqual(other.getSettings(), { showCompleted: false, autoOpenSticky: false, edgeCollapse: false, mainViewMode: 'timeline', themeMode: 'dark' })

  other.saveSettings({ themeMode: 'system' })
  assert.equal(repo.getSettings().themeMode, 'system')

  host.dbStorage.setItem(SETTINGS_KEY, { showCompleted: false, themeMode: 'sepia' })
  assert.equal(repo.getSettings().themeMode, 'system')
  assert.equal(repo.getSettings().showCompleted, false)

  host.dbStorage.setItem = () => {}
  assert.throws(() => repo.saveSettings({ themeMode: 'dark' }), /没有保存成功/)
})

test('设置只接受有效字段与取值，拒绝旧接口和错误字段', () => {
  const { repo, docs } = fixture()
  for (const invalid of [false, null, [], {}, { autoOpenSticky: 'true' }, { unknown: true }, { edgeCollapse: 1 }, { stickyOpacity: 96 }, { mainViewMode: 'list' }, { mainViewMode: true }, { themeMode: 'auto' }, { themeMode: true }, { themeMode: '' }, { themeMode: 1 }]) {
    assert.throws(() => repo.saveSettings(invalid), /设置无效/)
  }
  assert.equal(docs.size, 0)
})

test('完成项在 5 秒边界隐藏，撤销后一直可见', () => {
  const task = { completedAt: 1000 }
  assert.equal(visibleOnSticky(task, false, 5999), true)
  assert.equal(visibleOnSticky(task, false, 6000), false)
  assert.equal(visibleOnSticky(task, true, 99999), true)
  assert.equal(visibleOnSticky({ completedAt: null }, false, 99999), true)
})

test('日期倒序、日内正序，完成状态不参与排序，今天可以为空', () => {
  const items = [
    { _id: 'later', createdAt: 20, createdDay: '2026-11-11', completedAt: null },
    { _id: 'early', createdAt: 10, createdDay: '2026-11-11', completedAt: 25 },
    { _id: 'old', createdAt: 1, createdDay: '2026-11-09', completedAt: null },
  ]
  const groups = groupTasks(items, '2026-11-12', true)
  assert.deepEqual(groups.map(group => group.day), ['2026-11-12', '2026-11-11', '2026-11-09'])
  assert.deepEqual(groups[1].tasks.map(task => task._id), ['early', 'later'])
  assert.deepEqual(groupTasks([], '2026-11-12'), [])
})

test('本地日期、月末和跨年标签，以及午夜时钟', () => {
  const now = new Date(2027, 0, 1, 0, 0, 1).getTime()
  assert.equal(localDay(new Date(2026, 10, 12, 0, 1)), '2026-11-12')
  assert.equal(dayLabel('2027-01-01', now), '今天')
  assert.equal(dayLabel('2026-12-31', now), '昨天')
  assert.equal(dayLabel('2026-12-30', now), '2026 年 12 月 30 日')
  assert.match(dayDetail('2027-01-01', now), /^01\.01 · 周/)
  assert.match(dayDetail('2026-12-31', now), /^12\.31 · 周/)
  assert.match(dayDetail('2026-12-30', now), /^周[一二三四五六日]$/)
  assert.equal(nextClockDelay([], true, new Date(2026, 10, 12, 23, 59, 58).getTime()), 2000)
  assert.equal(nextClockDelay([{ completedAt: now - 1000 }], false, now), 4000)
})

test('中文输入法和 Shift+Enter 不提交', () => {
  assert.equal(submitsText({ key: 'Enter' }), true)
  assert.equal(submitsText({ key: 'Enter', shiftKey: true }), false)
  assert.equal(submitsText({ key: 'Enter', isComposing: true }), false)
  assert.equal(submitsText({ key: 'Enter', keyCode: 229 }), false)
})

test('1,000 条跨 90 天记录不丢失，分组结果完整', () => {
  const tasks = Array.from({ length: 1000 }, (_, index) => {
    const createdAt = new Date(2026, 7, 15 + index % 90, 9, 0, index).getTime()
    return { _id: `item-${index}`, createdAt, createdDay: localDay(createdAt), completedAt: index % 2 ? null : createdAt }
  })
  const groups = groupTasks(tasks, '2026-11-12', true)
  assert.equal(groups.flatMap(group => group.tasks).length, 1000)
  assert.equal(groups.length, 90)
})

test('建立日期标签区分同年与跨年；时间线模式分区、排序和编辑锚定正确', () => {
  const now = new Date(2026, 10, 18, 12).getTime()
  assert.equal(createdDateLabel('2026-11-18', now), '11.18 建立')
  assert.equal(createdDateLabel('2026-11-16', now), '11.16 建立')
  assert.equal(createdDateLabel('2025-12-30', now), '2025.12.30 建立')

  const t1 = { _id: 'today-early', createdAt: 100, createdDay: '2026-11-18', completedAt: null }
  const t2 = { _id: 'today-late', createdAt: 200, createdDay: '2026-11-18', completedAt: null }
  const t3 = { _id: 'old-pending', createdAt: 50, createdDay: '2026-11-15', completedAt: null }
  const c1 = { _id: 'done-earlier-today', createdAt: 10, createdDay: '2026-11-12', completedAt: new Date(2026, 10, 18, 9).getTime() }
  const c2 = { _id: 'done-later-today', createdAt: 30, createdDay: '2026-11-16', completedAt: new Date(2026, 10, 18, 15).getTime() }
  const c3 = { _id: 'done-yesterday', createdAt: 20, createdDay: '2026-11-14', completedAt: new Date(2026, 10, 17, 18).getTime() }
  const input = [t3, t2, t1, c1, c3, c2]

  const result = partitionTimelineTasks(input)
  assert.deepEqual(result.pending.map(group => group.day), ['2026-11-18', '2026-11-15'])
  assert.deepEqual(result.pending[0].tasks.map(task => task._id), ['today-early', 'today-late'])
  assert.deepEqual(result.pending[1].tasks.map(task => task._id), ['old-pending'])
  assert.deepEqual(result.completed.map(group => group.day), ['2026-11-18', '2026-11-17'])
  assert.deepEqual(result.completed[0].tasks.map(task => task._id), ['done-later-today', 'done-earlier-today'])
  assert.deepEqual(result.completed[1].tasks.map(task => task._id), ['done-yesterday'])
  assert.equal(c1.createdDay, '2026-11-12')

  // 编辑中的待办被后台完成时锚定在待办栏；编辑中的已完成被后台恢复时锚定在原完成日分组。
  const editing = new Map([
    ['old-pending', { ...t3, completedAt: null }],
    ['done-yesterday', { ...c3 }],
  ])
  const mutated = [
    t1,
    { ...t3, completedAt: new Date(2026, 10, 18, 16).getTime() },
    { ...c3, completedAt: null },
  ]
  const anchored = partitionTimelineTasks(mutated, editing)
  assert.deepEqual(anchored.pending.map(group => group.day), ['2026-11-18', '2026-11-15'])
  assert.deepEqual(anchored.pending.flatMap(group => group.tasks.map(task => task._id)), ['today-early', 'old-pending'])
  assert.deepEqual(anchored.completed.map(group => group.day), ['2026-11-17'])
  assert.deepEqual(anchored.completed[0].tasks.map(task => task._id), ['done-yesterday'])
})

test('存储中的设置损坏为非对象时，saveSettings 仍安全重置并写入纯对象', () => {
  for (const corrupted of ['corrupted', ['bad', 'array'], 123, true, null]) {
    const { repo, host, docs } = fixture()
    host.dbStorage.setItem(SETTINGS_KEY, corrupted)
    assert.deepEqual(repo.getSettings(), { showCompleted: true, autoOpenSticky: false, edgeCollapse: false, mainViewMode: 'columns', themeMode: 'system' })
    repo.saveSettings({ showCompleted: false })
    assert.deepEqual(docs.get(SETTINGS_KEY), { showCompleted: false })
    repo.saveSettings({ edgeCollapse: true })
    assert.deepEqual(docs.get(SETTINGS_KEY), { showCompleted: false, edgeCollapse: true })
  }
})

test('setCompleted 幂等：目标状态不变时不写库且保留 _rev 和 completedAt，仍校验冲突与删除', () => {
  const { repo, other, host, setTime } = fixture()
  let putCount = 0
  const rawPut = host.db.put.bind(host.db)
  host.db.put = doc => {
    putCount++
    return rawPut(doc)
  }

  const created = repo.create('幂等任务')
  assert.equal(putCount, 1)

  const stillPending = repo.setCompleted(created, false)
  assert.deepEqual(stillPending, created)
  assert.equal(putCount, 1)

  const doneAt = new Date(2026, 10, 12, 9).getTime()
  setTime(doneAt)
  const completed = repo.setCompleted(created, true)
  assert.equal(completed.completedAt, doneAt)
  assert.notEqual(completed._rev, created._rev)
  assert.equal(putCount, 2)

  setTime(new Date(2026, 10, 13, 9).getTime())
  const stillCompleted = repo.setCompleted(completed, true)
  assert.deepEqual(stillCompleted, completed)
  assert.equal(stillCompleted.completedAt, doneAt)
  assert.equal(stillCompleted._rev, completed._rev)
  assert.equal(putCount, 2)

  // 即使数据库中的任务仍处于已完成状态，过期 _rev 仍必须报 conflict。
  const edited = other.edit(completed, '另一窗口修改')
  assert.throws(() => repo.setCompleted(completed, true), error => error.code === 'conflict' && error.latest.text === '另一窗口修改')
  assert.throws(() => repo.setCompleted(completed, false), error => error.code === 'conflict' && error.latest._rev === edited._rev)

  other.remove(edited)
  assert.throws(() => repo.setCompleted(edited, true), { code: 'missing' })
  assert.throws(() => repo.setCompleted(edited, false), { code: 'missing' })
})

test('同时间戳记录按 _id 码点顺序稳定排序', () => {
  const tasks = [
    { _id: 'b', createdAt: 100, createdDay: '2026-11-12', completedAt: null },
    { _id: 'a', createdAt: 100, createdDay: '2026-11-12', completedAt: null },
    { _id: 'B', createdAt: 100, createdDay: '2026-11-12', completedAt: null },
  ]
  const grouped = groupTasks(tasks, '2026-11-12')
  assert.deepEqual(grouped[0].tasks.map(task => task._id), ['B', 'a', 'b'])

  const doneAt = new Date(2026, 10, 12, 12).getTime()
  const doneTasks = tasks.map(task => ({ ...task, completedAt: doneAt }))
  const timeline = partitionTimelineTasks([...tasks, ...doneTasks.map(task => ({ ...task, _id: `done-${task._id}` }))])
  assert.deepEqual(timeline.pending[0].tasks.map(task => task._id), ['B', 'a', 'b'])
  assert.deepEqual(timeline.completed[0].tasks.map(task => task._id), ['done-B', 'done-a', 'done-b'])
})
