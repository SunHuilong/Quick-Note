import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync, gunzipSync } from 'node:zlib'
import { createPackage, extractFile, listPackage } from '@electron/asar'

function smokeTestRepository(distDir) {
  const require = createRequire(import.meta.url)
  const { TASK_PREFIX, SETTINGS_KEY, createRepository } = require(join(distDir, 'repository.cjs'))
  assert.equal(typeof TASK_PREFIX, 'string', 'dist/repository.cjs 缺少 TASK_PREFIX 导出')
  assert.equal(typeof SETTINGS_KEY, 'string', 'dist/repository.cjs 缺少 SETTINGS_KEY 导出')
  assert.equal(typeof createRepository, 'function', 'dist/repository.cjs 缺少 createRepository 导出')

  const docs = new Map()
  const storage = new Map()
  let rev = 0
  const mockUtools = {
    db: {
      get: id => (docs.has(id) ? structuredClone(docs.get(id)) : null),
      allDocs: prefix => [...docs.values()].filter(doc => doc._id.startsWith(prefix)).map(doc => structuredClone(doc)),
      put(doc) {
        const current = docs.get(doc._id)
        if (current?._rev !== doc._rev) return { error: true, name: 'conflict' }
        const saved = { ...structuredClone(doc), _rev: `${++rev}-smoke` }
        docs.set(doc._id, saved)
        return { ok: true, id: saved._id, rev: saved._rev }
      },
      remove(doc) {
        const current = docs.get(doc._id)
        if (current?._rev !== doc._rev) return { error: true, name: 'conflict' }
        docs.delete(doc._id)
        return { ok: true }
      },
    },
    dbStorage: {
      getItem: key => (storage.has(key) ? structuredClone(storage.get(key)) : null),
      setItem(key, value) { storage.set(key, structuredClone(value)) },
    },
  }

  let clock = 1_700_000_000_000
  const repository = createRepository(mockUtools, { now: () => ++clock, uuid: () => 'smoke-1' })

  const created = repository.create('  CJS 冒烟测试任务  ')
  assert.equal(created._id, `${TASK_PREFIX}smoke-1`)
  assert.equal(created.text, 'CJS 冒烟测试任务')
  assert.match(created.createdDay, /^\d{4}-\d{2}-\d{2}$/)
  assert.equal(created.completedAt, null)

  assert.equal(repository.list().length, 1)
  assert.deepEqual(repository.get(created._id), created)

  const edited = repository.edit(created, 'CJS 冒烟测试已编辑')
  assert.equal(edited.text, 'CJS 冒烟测试已编辑')
  assert.notEqual(edited._rev, created._rev)

  const completed = repository.setCompleted(edited, true)
  assert.equal(typeof completed.completedAt, 'number')
  const reopened = repository.setCompleted(completed, false)
  assert.equal(reopened.completedAt, null)

  repository.remove(reopened)
  assert.deepEqual(repository.list(), [])

  assert.deepEqual(repository.getSettings(), {
    showCompleted: true,
    autoOpenSticky: false,
    edgeCollapse: false,
    mainViewMode: 'columns',
    themeMode: 'system',
  })
  repository.saveSettings({ showCompleted: false, mainViewMode: 'timeline', themeMode: 'dark' })
  assert.deepEqual(repository.getSettings(), {
    showCompleted: false,
    autoOpenSticky: false,
    edgeCollapse: false,
    mainViewMode: 'timeline',
    themeMode: 'dark',
  })
}

const root = fileURLToPath(new URL('../', import.meta.url))
const dist = resolve(root, 'dist')
const release = resolve(root, 'release')
const artifacts = resolve(root, 'artifacts')
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const plugin = JSON.parse(await readFile(join(dist, 'plugin.json'), 'utf8'))
for (const field of ['name', 'pluginName', 'author', 'version', 'main', 'preload', 'logo']) {
  assert.ok(plugin[field], `缺少插件字段：${field}`)
}
assert.equal(
  plugin.version,
  pkg.version,
  `版本号不一致：package.json (${pkg.version}) 与 dist/plugin.json (${plugin.version}) 必须一致`,
)
if (plugin.author === '本地开发') {
  console.warn('警告：dist/plugin.json 的 author 仍为占位值「本地开发」，公开发布前请修改为实际作者名。')
}
assert.match(plugin.preload, /\.js$/i, 'uTools 开发者工具只接受 .js 后缀的 preload 入口')
assert.equal(JSON.parse(await readFile(join(dist, 'package.json'), 'utf8')).type, 'commonjs')
smokeTestRepository(dist)
await Promise.all([mkdir(release, { recursive: true }), mkdir(artifacts, { recursive: true })])
const temporary = await mkdtemp(join(artifacts, 'package-'))
try {
  const archivePath = join(temporary, 'plugin.asar')
  await createPackage(dist, archivePath)
  for (const filename of ['plugin.json', plugin.main, plugin.preload, plugin.logo, 'window-state.cjs', 'windows-acrylic.cjs', 'mcp-tools.cjs', 'repository.cjs']) {
    assert.deepEqual(extractFile(archivePath, filename), await readFile(join(dist, filename)))
  }
  const entries = listPackage(archivePath)
  assert.ok(!entries.some(name => /node_modules|browser-host|\.test\.|\/tests\//.test(name)), '运行包混入了开发文件')
  async function verifyDirectory(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const filename = join(directory, entry.name)
      if (entry.isDirectory()) await verifyDirectory(filename)
      else assert.deepEqual(extractFile(archivePath, relative(dist, filename).split(sep).join('/')), await readFile(filename))
    }
  }
  await verifyDirectory(dist)
  const archive = await readFile(archivePath)
  const packed = gzipSync(archive, { level: 9 })
  assert.deepEqual(gunzipSync(packed), archive)
  const stamp = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(new Date()).replace(/[-: ]/g, '')
  const destination = join(release, `quick-note-${plugin.version}-${stamp}.upx`)
  await writeFile(destination, packed, { flag: 'wx' })
  const sha256 = createHash('sha256').update(packed).digest('hex')
  await writeFile(`${destination}.sha256`, `${sha256}\n`, { flag: 'wx' })
  console.log(`插件包：${destination}`)
  console.log('已通过版本一致性检查与 dist/repository.cjs CommonJS 冒烟检查')
  console.log(`已逐文件核对 ASAR 与构建目录，大小 ${(packed.length / 1024).toFixed(1)} KB`)
  console.log('此检查不代表已经在 uTools 中安装或完成实机验收。')
} finally {
  assert.ok(resolve(temporary).startsWith(artifacts + sep + 'package-'))
  await rm(temporary, { recursive: true, force: true })
}
