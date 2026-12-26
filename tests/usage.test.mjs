import assert from 'node:assert/strict'
import test from 'node:test'
import { aicc } from '../web/aicc.js'
import { initial } from '../web/preferences.js'
import { breakdown, tokens, usageLabel } from '../web/usage.js'

const picture = { kind: 'base64', mime: 'image/jpeg', data_base64: '/9j/2Q==' }
const succeeded = { status: 'succeeded', task_id: 'one', images: [picture] }

function fixture(client, check = () => {}, tasks = {}) {
  const api = aicc({
    getAiccClient: () => ({
      routeResolve: () => ({ selected_exact_model: 'image@demo' }),
      ...client,
    }),
    getTaskManagerClient: () => tasks,
  }, 'flux', 'alice', check)
  const item = { id: 'item', key: 'unique', prompt: '星夜' }
  const log = []
  const generate = () => api.picture(item, initial(), {}, (info) => log.push(info), (p) => Object.assign(item, p))
  return { api, item, log, generate }
}

test('总量优先，缺总量时只加输入输出，不重复计算图片、推理与缓存明细', () => {
  const direct = tokens({
    total_tokens: 200, input_tokens: 31, output_tokens: 118, reasoning_tokens: 60, image_output_tokens: 42,
  })
  assert.equal(usageLabel([direct]), '200 tokens')
  const split = tokens({ input_tokens: 150, output_tokens: 900, cache_read_input_tokens: 50 })
  assert.equal(usageLabel([direct, split]), '1,250 tokens')
  assert.match(breakdown(split), /缓存读取 50 tokens/)
  assert.equal(usageLabel([tokens({ input_tokens: 0, output_tokens: 0 })]), '0 tokens')
  assert.equal(usageLabel([split, tokens({ image_units: 1 }), undefined]), '已知 1,050 tokens · 2 次未上报')
  for (const value of [undefined, null, -1, 1.25, Infinity, '123', Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(usageLabel([tokens({ total_tokens: value, input_tokens: 2 })]), 'token 用量未上报')
  }
})

test('按原方法和幂等键补查，保留图片单位，取回已有输出不再次调用或累计', async () => {
  let sends = 0, lookups = 0
  const { api, item, generate, log } = fixture({
    helperTextToImage: () => {
      sends++
      return { ...succeeded, images: [{ kind: 'named_object', obj_id: 'photo' }], usage: { image_units: 1 } }
    },
    lookupInference: (q) => {
      lookups++
      assert.deepEqual(q, { method: 'helper.text_to_image', idempotency_key: 'unique' })
      return { state: 'succeeded', task_id: 'one', usage_status: 'reported', usage: { total_tokens: 807 } }
    },
  })
  await generate()
  await generate()
  assert.equal(sends, 1)
  assert.equal(lookups, 1)
  assert.deepEqual(api.usage.read(item), { total_tokens: 807, image_units: 1 })
  assert.equal(api.usage.summary([item, { taskId: 'one' }]), '807 tokens')
  assert(log.some((info) => info.usage?.total_tokens === 807))
})

test('拒绝错任务、未确认的用量，补查异常仍接收图片，切换身份立即停止', async () => {
  for (const lookupInference of [
    () => ({ state: 'succeeded', task_id: 'another', usage_status: 'reported', usage: { total_tokens: 42 } }),
    () => ({ state: 'succeeded', task_id: 'one', usage_status: 'unknown', usage: { total_tokens: 42 } }),
    () => { throw Error('unsupported') },
  ]) {
    const { api, item, generate } = fixture({ helperTextToImage: () => succeeded, lookupInference })
    assert.equal((await generate()).resource, picture)
    assert.equal(api.usage.read(item), undefined)
    assert.equal(item.taskId, 'one')
  }
  let changed = false
  const run = fixture({
    helperTextToImage: () => succeeded,
    lookupInference: () => {
      changed = true
      return { state: 'succeeded', task_id: 'one', usage_status: 'reported', usage: { total_tokens: 33 } }
    },
  }, () => {
    if (changed) throw Object.assign(Error('切换账号'), { halt: true })
  })
  await assert.rejects(run.generate(), /切换账号/)
  assert.equal(run.api.usage.read({ taskId: 'one' }), undefined)
})

test('任务中心读取后台结果时兼容规范化应用身份，接收输出外层的 usage', async () => {
  const { item, api, generate } = fixture({
    helperTextToImage: () => ({ status: 'running', task_id: 'one' }),
  }, undefined, {
    getTask: () => ({
      task_id: 'one', schema_id: 'aicc.compute/v1', creator: { user_id: 'alice', app_id: 'app:flux@alice' },
      phase: 'Terminal', outcome: 'Succeeded',
      result: { result: { output: { value: succeeded, usage: { input_tokens: 25, output_tokens: 125 } } } },
    }),
  })
  await generate()
  assert.equal(api.usage.summary([item]), '150 tokens')
})

test('历史任务按应用和任务 ID 精确分页，隔离用户、应用和重复事件，补查不会覆盖已有结果为空', async () => {
  const event = (id, amount) => ({
    event_id: 'e-' + id, user_id: 'alice', caller_app_id: 'flux', task_id: id,
    usage_json: { total_tokens: amount },
  })
  let pages = 0
  const { api: { usage } } = fixture({
    queryUsage: (q) => {
      pages++
      assert.equal(q.output_mode, 'page')
      assert(!q.zone_wide)
      assert.deepEqual(q.filters, { task_ids: ['one', 'two', 'missing'], caller_app_ids: ['flux'] })
      if (pages > 2) return { events: [] }
      if (q.cursor) return { events: [event('two', 130), event('one', 20)] }
      return {
        events: [event('one', 20), event('other', 123),
          { ...event('two', 90), event_id: 'b', user_id: 'bob' },
          { ...event('missing', 999), caller_app_id: 'other' }],
        next_cursor: 'rest',
      }
    },
  })
  const rows = ['one', 'two', 'missing', 'one'].map((taskId) => ({ taskId }))
  await usage.load(rows)
  await usage.load(rows)
  assert.equal(pages, 2)
  assert.equal(usage.summary(rows), '已知 150 tokens · 1 次未上报')
  assert(!usage.read({ taskId: 'other' }))
  await usage.load(rows, true)
  assert.equal(pages, 3)
  assert.equal(usage.summary(rows), '已知 150 tokens · 1 次未上报')
})
