import assert from 'node:assert/strict'
import test from 'node:test'
import { taskUpdate } from '../web/aicc.js'
import { pastedImage, services } from '../web/platform.js'
import { fromIdea, handoff, start } from '../web/recipe.js'
import { variationDirections } from '../web/catalog.js'

const app = 'flux.lurenpluto.bns.did'
const message = { content: [{ type: 'text', text: '输出内容' }] }
const record = {
  task_id: 'task',
  schema_id: 'aicc.compute/v1',
  creator: { user_id: 'author', app_id: app },
  phase: 'Terminal',
  outcome: 'Succeeded',
  result: { result: { output: { value: { message }, usage: { total_tokens: 44 } } } },
}
function fixture(route, reply) {
  const requests = []
  const tasks = { getTask: () => record }
  const os = {
    getZoneHostName: () => 'zone',
    getAccountInfo: () => ({ user_id: 'author' }),
    getAiccClient: () => ({
      routeResolve: route,
      helperLlmChat: (request) => {
        requests.push(request)
        return reply
      },
    }),
    getTaskManagerClient: () => tasks,
  }
  const api = services(os, { userBucketId: () => app }, 'author')
  return { api, requests, tasks, os }
}

test('预选路由不可用时仅调用一次系统助手，实际模型来自回执', async () => {
  const { api, requests } = fixture(() => {
    throw Error('unavailable')
  }, {
    status: 'succeeded',
    message,
    route_trace: { final_model: 'provider/model' },
    usage: { total_tokens: 37 },
  })
  const updates = []
  assert.equal(await api.run(start(), 'polish', (x) => updates.push(x)), '输出内容')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].execution_mode, 'immediate')
  assert(updates.some((row) => row.routeUnavailable))
  assert.equal(updates.at(-1).actual, 'provider/model')
  assert.equal(updates.at(-1).usage.total_tokens, 37)
})

test('支持流式时尊重禁用项，转后台后读取原任务结果和用量', async () => {
  const { api, requests } = fixture(
    () => ({ enabled_capabilities: ['streaming'], disabled_capabilities: ['streaming'] }),
    { status: 'running', task_id: 'task' },
  )
  const updates = []
  const result = await api.run(fromIdea('雨夜'), 'analyze', (x) => updates.push(x))
  assert.equal(result, '输出内容')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].execution_mode, 'immediate')
  assert.equal(updates.at(-1).usage.total_tokens, 44)
  assert.equal(updates.at(-1).actual, undefined)
})
test('继续查看只读取本次应用及账号下的任务，不重新提交推理', async () => {
  const { api, requests, tasks } = fixture()
  tasks.getTask = () => ({ ...record, creator: { user_id: 'someone', app_id: app } })
  await assert.rejects(api.resume('task', () => {}), /不匹配/)
  tasks.getTask = () => ({ ...record, outcome: 'Failed', error: { code: 'timeout' } })
  await assert.rejects(api.resume('task', () => {}), /timeout/)
  tasks.getTask = () => record
  assert.equal(await api.resume('task', () => {}), '输出内容')
  assert.equal(requests.length, 0)
})
test('进度只取正式文本，过滤思考内容与工具事件', () => {
  const delta = (value) =>
    taskUpdate({
      phase: 'Running',
      progress: { progress: { status: 'delta', events: [{ kind: 'delta', value }] } },
    })
  for (const type of ['thinking', 'tool_call', 'function_call']) {
    assert.equal(delta({ type, text: 'private' }).snippet, undefined)
  }
  assert.equal(delta({ content: { type: 'text', text: '树林' } }).snippet, '树林')
  assert.equal(delta({ type: 'text_delta', text: '海岸' }).snippet, '海岸')
})
test('路由查询期间切换身份会中止发送', async () => {
  const { api, requests, os } = fixture(() => {
    os.getAccountInfo = () => ({ user_id: 'other' })
    return {}
  })
  await assert.rejects(api.run(start(), 'vary'), /身份/)
  assert.equal(requests.length, 0)
})
test('四档衍生要求进入实际任务说明，包含锁定约束', () => {
  variationDirections.forEach((guide, level) => {
    const text = handoff({ ...start(), level }, 'vary')
    assert(text.includes(guide))
    assert.match(text, /style, light/)
  })
})
test('粘贴支持剪贴板的 items 和 files，忽略网页链接和非图片附件', () => {
  const file = { type: 'image/png' }
  const item = { kind: 'file', type: file.type, getAsFile: () => file }
  assert.equal(pastedImage({ files: [], items: [{ kind: 'string' }, item] }), file)
  assert.equal(pastedImage({ files: [{ type: 'application/pdf' }, file] }), file)
  assert.equal(pastedImage({ items: [{ kind: 'string', type: 'text/html' }] }), undefined)
})

test('同一任务结束后忽略滞留的重试状态', () => {
  const progress = { progress: { status: 'same_model_retry' } }
  assert.match(taskUpdate({ ...record, phase: 'Running', progress }).phase, /重试/)
  assert.equal(taskUpdate({ ...record, progress }).phase, '正在接收结果')
})

test('只在明确支持 JSON Schema 时请求结构化配方，不改变其他任务的协议', async () => {
  for (const enabled of [true, false]) {
    const { api, requests } = fixture(() => ({
      selected_exact_model: 'vision@studio', enabled_capabilities: ['json_schema'],
      disabled_capabilities: enabled ? [] : ['json_schema'],
    }), { status: 'succeeded', message })
    await api.run(fromIdea('屋顶'), 'analyze')
    const format = requests[0].response_format
    if (enabled) {
      assert.equal(format.type, 'json_schema')
      assert.equal(format.json_schema.strict, true)
      const schema = format.json_schema.schema
      assert.deepEqual(schema.required, ['title', 'insight', 'fields'])
      assert.equal(schema.properties.title.type, 'string')
      assert.equal(requests[0].requirements.json_schema, true)
      const fields = schema.properties.fields
      assert.deepEqual(fields.required, Object.keys(start().fields))
      assert.equal(fields.additionalProperties, false)
      assert.deepEqual(fields.properties.style.required, ['zh', 'en'])
    } else {
      assert.equal(format, undefined)
      assert.equal(requests[0].requirements.json_schema, undefined)
    }
    await api.run(start(), 'vary')
    assert.equal(requests[1].response_format, undefined)
    assert.equal(requests.length, 2)
  }
})
