import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { Library } from '../web/library.js'
import { fromIdea } from '../web/recipe.js'

const draft = (name) => ({ id: 'draft', kind: 'draft', snapshot: '', recipe: fromIdea(name) })
function fixture() {
  const server = new Map()
  const db = { replace: async () => {} }
  const remote = {
    heads: () => new Map([...server].map(([id, row]) => [id, row.rev])),
    read: (id) => structuredClone(server.get(id)),
    prepare: (row) => ({
      obj_id: 'jobj:' +
        createHash('sha256').update(JSON.stringify([row.recipe, row.star, row.deleted, row.name])).digest('hex'),
    }),
    write: (row, payload, base) => {
      const current = server.get(row.id)?.rev
      if (current?.version !== base?.version) throw Object.assign(Error(), { code: 'precondition_failed' })
      const rev = { obj_id: payload.obj_id, version: (base?.version ?? 0) + 1 }
      server.set(row.id, { ...row, rev, pending: false, attempt: null })
      return rev
    },
  }
  const device = (rows = [], overrides = {}) =>
    new Library(db, { remote: { ...remote, ...overrides }, pull: async () => {} }, structuredClone(rows))
  return { device, remote, server }
}

test('旧版本机草稿未经启用不会自动上传，延期和覆盖草稿后仍然有效', async () => {
  const { device, server } = fixture()
  const first = device([draft('私人')])
  assert(first.waiting)
  await first.edit(draft('私人续稿'))
  const second = device([...first.rows.values()])
  await second.sync()
  assert.equal(server.size, 0)
  await second.enable()
  await second.sync()
  assert.equal(server.get('draft').recipe.idea, '私人续稿')
})

test('服务端已保存但响应丢失，重开不重复提交，后续修改也能补齐', async () => {
  for (const changed of [true, false]) {
    const { device, remote, server } = fixture()
    const first = device([], {
      write: (...args) => {
        remote.write(...args)
        throw Error('响应丢失')
      },
    })
    await first.edit(draft('第一版'))
    await assert.rejects(first.sync(), /响应丢失/)
    assert.equal(first.pending, 1)
    if (changed) await first.edit(draft('第二版'))
    const retry = device([...first.rows.values()])
    await retry.sync()
    assert.equal(retry.pending, 0)
    assert.equal(retry.conflicts.size, 0)
    assert.equal(server.get('draft').rev.version, changed ? 2 : 1)
    assert.equal(server.get('draft').recipe.idea, changed ? '第二版' : '第一版')
  }
})

test('上传进行中继续改稿，旧请求的成功回执不能清空后续改动', async () => {
  const { device, remote, server } = fixture()
  const gate = Promise.withResolvers()
  const first = device([], {
    write: async (...args) => {
      const rev = remote.write(...args)
      gate.resolve()
      await later.promise
      return rev
    },
  })
  const later = Promise.withResolvers()
  await first.edit(draft('上传中'))
  const running = first.sync()
  await gate.promise
  await first.edit(draft('新内容'))
  later.resolve()
  await running
  assert.equal(first.pending, 1)
  await first.sync()
  assert.equal(server.get('draft').recipe.idea, '新内容')
})

test('拉取过程中编辑草稿时保持本机，重新同步时提示选择，旧选择不能覆盖第三次更新', async () => {
  const { device, remote, server } = fixture()
  const writer = device()
  await writer.edit(draft('远端'))
  await writer.sync()
  const reader = device([], {
    read: async (id) => {
      await reader.edit(draft('本机'))
      return remote.read(id)
    },
  })
  await reader.sync()
  assert.equal(reader.rows.get('draft').recipe.idea, '本机')
  reader.os.remote.read = remote.read
  await reader.sync()
  const conflict = reader.conflicts.get('draft')
  assert.equal(conflict.remote.recipe.idea, '远端')
  await writer.edit(draft('第三次更新'))
  await writer.sync()
  await reader.resolve(conflict, 'local')
  await reader.sync()
  assert.equal(server.get('draft').recipe.idea, '第三次更新')
  const latest = reader.conflicts.get('draft')
  assert.equal(latest.remote.recipe.idea, '第三次更新')
  await reader.resolve(latest, 'remote')
  assert.equal(reader.pending, 0)
})

test('收藏与移除相撞需明确决定，断网重开仍能处理', async () => {
  const { device, server } = fixture()
  const a = device(), b = device()
  const item = { id: crypto.randomUUID(), kind: 'history', date: 1, star: false, recipe: fromIdea('收藏') }
  await a.edit(item)
  await a.sync()
  await b.sync()
  await b.edit({ ...item, star: true })
  await a.edit({ id: item.id, kind: item.kind, deleted: true })
  await a.sync()
  await b.sync()
  const c = device([...b.rows.values()])
  await c.sync()
  const conflict = c.conflicts.get(item.id)
  assert.equal(conflict.remote.deleted, true)
  assert.equal(conflict.local.star, true)
  await c.resolve(conflict, 'local')
  await c.sync()
  assert.equal(server.get(item.id).star, true)
  assert.equal(c.pending, 0)
})

test('OOD 入口意外缺失时不清除本地也不重新创建', async () => {
  const { device, server } = fixture()
  const a = device()
  await a.edit(draft('原稿'))
  await a.sync()
  server.clear()
  await assert.rejects(a.sync(), /缺少原记录/)
  assert.equal(a.rows.get('draft').recipe.idea, '原稿')
  assert.equal(server.size, 0)
})

test('重命名一次更新本机全部版本，保留对象来源，失败不改内存，远端并发进入已有冲突流程', async () => {
  const { device } = fixture()
  const first = device()
  for (const name of ['图片灵感', '图片灵感', '已有']) {
    await first.edit({ id: crypto.randomUUID(), kind: 'series', name, recipe: fromIdea('秋山'), date: 10 })
  }
  await first.sync()
  const ids = first.records.filter((r) => r.name === '图片灵感').map((r) => r.id)
  const other = device()
  await other.sync()
  await assert.rejects(first.renameSeries('图片灵感', '已有'), /同名/)
  first.db.replaceMany = async () => { throw Error('另一标签页已更新') }
  await assert.rejects(first.renameSeries('图片灵感', '秋山'), /标签页/)
  assert.equal(first.pending, 0)
  assert.equal(first.rows.get(ids[0]).name, '图片灵感')
  first.db.replaceMany = async (changes) => {
    assert.equal(changes.length, 2)
    for (const [prev, next] of changes) {
      assert.equal(prev.id, next.id)
      assert.equal(prev.rev, next.rev)
      assert.notEqual(prev.stamp, next.stamp)
    }
  }
  await first.renameSeries('图片灵感', '秋山')
  assert.equal(first.pending, 2)
  await other.edit({ ...other.rows.get(ids[0]), name: '远山' })
  await other.sync()
  await first.sync()
  assert(first.conflicts.has(ids[0]))
  await other.sync()
  assert.equal(other.rows.get(ids[1]).name, '秋山')
  assert.equal(other.rows.get(ids[0]).name, '远山')
  await assert.rejects(first.renameSeries('秋山', '新名'), /冲突/)
})

test('冷启动最多并行读取四条，途中打开的作品优先，已在本机修改的记录留到下轮', async () => {
  const { device, server, remote } = fixture()
  const ids = Array.from({ length: 12 }, () => crypto.randomUUID())
  for (const [i, id] of ids.entries()) {
    server.set(id, { id, kind: 'history', date: i, recipe: fromIdea('远端'), star: false, rev: { version: 1, obj_id: id } })
  }
  const reads = []
  const gate = Promise.withResolvers()
  const started = Promise.withResolvers()
  const reader = device([], {
    async read(id) {
      reads.push(id)
      if (reads.length === 4) started.resolve()
      await gate.promise
      return remote.read(id)
    },
  })
  const syncing = reader.sync()
  await started.promise
  assert.deepEqual(reads, ids.slice(0, 4))
  reader.priority = [ids[11], ids[10]]
  await reader.edit({ ...server.get(ids[8]), star: true })
  gate.resolve()
  await syncing
  assert.deepEqual(reads.slice(4, 6), [ids[11], ids[10]])
  assert.equal(reads.includes(ids[8]), false)
  assert.equal(new Set(reads).size, 11)
  assert.equal(reader.rows.get(ids[8]).pending, true)
  assert.equal(reader.rows.get(ids[8]).star, true)
  await reader.sync()
  assert.ok(reader.conflicts.has(ids[8]))
})

test('并行读取遇到权限错误时停止派发，并等待已发出的读取结束', async () => {
  const { device, server, remote } = fixture()
  const ids = Array.from({ length: 9 }, () => crypto.randomUUID())
  for (const id of ids) server.set(id, { id, kind: 'series', deleted: true, rev: { version: 1, obj_id: id } })
  const reads = []
  const reader = device([], {
    async read(id) {
      reads.push(id)
      if (id === ids[0]) throw Object.assign(Error('禁止读取'), { code: 'permission_denied' })
      await new Promise((resolve) => setImmediate(resolve))
      return remote.read(id)
    },
  })
  await assert.rejects(reader.sync(), /禁止读取/)
  assert.deepEqual(reads, ids.slice(0, 4))
  assert.equal(reader.rows.size, 3)
})
