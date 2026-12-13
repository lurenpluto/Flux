import test from 'node:test'
import assert from 'node:assert/strict'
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
      putBytes(id, path, bytes, options) {
        assert.equal(options.if_none_match, '*')
        assert.equal(id, 'user/flux.lurenpluto.bns.did/user1/series')
        files.set(path, bytes)
      },
      listObjects(_id, query) {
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
test('应用桶按用户备份和恢复，跳过已有版本，身份变化后停止', async () => {
  const { os, api, requests } = fake()
  const record = { id: crypto.randomUUID(), date: Date.now(), recipe: start(), name: '测试', kind: 'series' }
  await api.save(record)
  const items = []
  await api.pull(new Set(), (r) => items.push(r))
  await api.pull(new Set([record.id]), (r) => items.push(r))
  assert.deepEqual(items, [{ ...record, cloud: true }])
  os.user = 'user2'
  await assert.rejects(api.pull(new Set(), () => {}), /身份/)
  await assert.rejects(api.save(record), /身份/)
  await assert.rejects(api.run(start(), 'vary'), /身份/)
  assert.equal(requests.length, 0)
})
