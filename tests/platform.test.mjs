import test from 'node:test'
import assert from 'node:assert/strict'
import { Library } from '../web/library.js'
import { services } from '../web/platform.js'
import { fromIdea, start } from '../web/recipe.js'

function fake() {
  const files = new Map()
  const requests = []
  const os = {
    user: 'user1',
    getZoneHostName: () => 'zone',
    getAccountInfo: () => ({ user_id: os.user }),
    getAiccClient: () => ({
      helperLlmChat(request) {
        requests.push(request)
        return { status: 'succeeded', message: { content: [{ type: 'text', text: 'ok' }] } }
      },
    }),
    getBucketClient: () => ({
      listObjects(id, query) {
        assert.equal(id, 'user/flux.lurenpluto.bns.did/user1/series')
        return {
          items: Array.from(files.keys()).filter((k) => k.startsWith(query.prefix)).map((key) => ({ key })),
        }
      },
      fetchObject(_id, key) {
        return new Response(files.get(key))
      },
    }),
  }
  const api = services(os, { userBucketId: (...parts) => 'user/' + parts.join('/') }, os.user)
  return { os, api, requests, files }
}
test('文字和润色请求只使用 llm.write，不上传图像', async () => {
  const { requests, api } = fake()
  assert.equal(await api.run(fromIdea('茶室'), 'analyze'), 'ok')
  await api.run(start(), 'polish')
  for (const r of requests) {
    assert.equal(r.logical_model, 'llm.write')
    assert.equal(r.execution_mode, 'immediate')
    assert.deepEqual(r.messages[0].content.map((p) => p.type), ['text'])
  }
})
test('一份损坏的旧备份不会阻止有效的系列入库', async () => {
  const { api, files } = fake()
  const row = { id: crypto.randomUUID(), date: 1, kind: 'series', name: '留下', recipe: start() }
  const broken = 'versions/' + crypto.randomUUID() + '.json'
  files.set(broken, 'not json')
  files.set('versions/' + row.id + '.json', JSON.stringify(row))
  api.remote = {
    heads: () => new Map(),
    prepare: () => ({ obj_id: 'work' }),
    write: () => ({ version: 1, obj_id: 'work' }),
  }
  const lib = new Library({ replace: async () => {} }, api)
  await assert.rejects(lib.sync(), (error) => error.message.includes(broken))
  assert.equal(lib.pending, 0)
  assert.equal(lib.records[0].rev.obj_id, 'work')
})
test('按用户读取旧应用桶，跳过已有版本，身份变化后停止', async () => {
  const { os, api, requests, files } = fake()
  const record = { id: crypto.randomUUID(), date: Date.now(), recipe: start(), name: '测试', kind: 'series' }
  files.set('versions/' + record.id + '.json', JSON.stringify(record))
  const items = []
  await api.pull(new Set(), (r) => items.push(r))
  await api.pull(new Set([record.id]), (r) => items.push(r))
  assert.deepEqual(items, [{ ...record, legacy: true }])
  os.user = 'user2'
  await assert.rejects(api.pull(new Set(), () => {}), /身份/)
  await assert.rejects(api.run(start(), 'vary'), /身份/)
  assert.equal(requests.length, 0)
})
