import assert from 'node:assert/strict'
import test from 'node:test'
import { services } from '../web/platform.js'
import { validate } from '../web/objects.js'
import { fromIdea, start } from '../web/recipe.js'
import {
  groupsFor,
  initial,
  modelsFor,
  parseSkill,
  routeOptions,
  stageFor,
  validateChoice,
  withSkill,
} from '../web/preferences.js'

const visual = { api_types: ['llm'], capabilities: { vision: true } }
const data = {
  models: [
    { ...visual, exact_model: 'aa:reasoning-high@one' },
    { ...visual, exact_model: 'aa:reasoning-medium@one' },
    { ...visual, exact_model: 'aa:reasoning-high@one' },
    { ...visual, exact_model: 'aa@two' },
    { ...visual, exact_model: 'private@two', accessible: false },
    { ...visual, exact_model: 'unusable@two', usable: false },
    { ...visual, exact_model: 'unpriced@two', credit_price: { state: 'unpriced' } },
    { api_types: ['llm'], exact_model: 'language@one' },
    { api_types: ['image.txt2img'], exact_model: 'image@one' },
  ],
}
const group = {
  group_id: 'g',
  version: 4,
  name: '画室',
  usecases: { 'llm.write': { model: { value: 'language@one' } }, 'llm.vision': { model: 'aa@two' } },
}
const groups = { groups: [group] }
const chosen = {
  mode: 'group',
  group: { id: 'g', version: 4, name: '画室' },
  policy: { profile: 'fast', local_only: true, no_fallback: true },
}
test('按步骤过滤能力和权限，模型同名时区分服务，推理档位来自真实变体', () => {
  const list = modelsFor(data, 'vision')
  assert.equal(list.length, 2)
  assert.deepEqual(list[0].variants.map((v) => v.level), ['medium', 'high'])
  assert.equal(list[1].provider, 'two')
  assert.equal(modelsFor(data, 'vary').length, 3)
  assert.deepEqual(modelsFor(data, 'render').map((v) => v.name), ['image'])
  assert.equal(stageFor('analyze', 'photo'), 'vision')
  assert.equal(stageFor('analyze', ''), 'idea')
  assert.equal(stageFor('vary', 'photo'), 'vary')
  assert.equal(groupsFor(groups, 'vision')[0].configured, 'aa@two')
  assert.equal(groupsFor(groups, 'render')[0].configured, undefined)
})
test('设置在独立记录中校验，拒绝字段混用、无效标识、未知策略和超长正文', () => {
  const value = { id: 'ai-vary', kind: 'ai', choice: chosen }
  assert.deepEqual(validate(value), value)
  for (const bad of [{ id: 'draft' }, { deleted: true }, { id: 'ai-unknown' }, { kind: 'history' }]) {
    assert.throws(() => validate({ ...value, ...bad }))
  }
  for (
    const v of [
      { ...chosen, model: 'aa@two' },
      { mode: 'model', policy: { local_only: true }, model: 'aa@two' },
      { ...initial(), policy: { explain: true } },
      { ...chosen, group: { id: 'g' } },
      { ...initial(), skill: { name: 'x', text: 'x'.repeat(24001) } },
    ]
  ) {
    assert.throws(() => validateChoice(v))
  }
})
test('只导入 SKILL.md 正文，保留固定任务要求，不把手册带到其它任务', () => {
  const skill = parseSkill('---\r\nname: "山川"\r\ncommands: [foo]\r\n---\r\n画青绿色山脉。')
  assert.deepEqual(skill, { name: '山川', text: '画青绿色山脉。' })
  assert.equal(parseSkill('只画风景', '风景').name, '风景')
  assert.throws(() => parseSkill('---\nname: empty\n---'))
  assert.throws(() => parseSkill(null))
  assert.equal(withSkill('输出 JSON'), '输出 JSON')
  assert(withSkill('输出 JSON', skill).endsWith('输出 JSON'))
  assert.doesNotMatch(withSkill('输出 JSON', skill), /foo/)
})

function fixture() {
  const calls = []
  const client = {
    listRoutingGroups: () => groups,
    listModels: () => data,
    routeResolve: (arg) => {
      calls.push(['preview', arg])
      return { selected_exact_model: 'language@one' }
    },
    helperLlmChat: (arg) => {
      calls.push(['chat', arg])
      return { status: 'succeeded', message: { content: [{ type: 'text', text: 'ok' }] } }
    },
  }
  const os = {
    getZoneHostName: () => 'zone',
    getAccountInfo: () => ({ user_id: 'u' }),
    getAiccClient: () => client,
  }
  const api = services(os, { userBucketId: () => '' }, 'u')
  return { api, client, calls, os }
}
test('跟随系统或策略组的高级选项在预检、推理一致，预览和文生图检查不含创作正文', async () => {
  const { api, calls } = fixture()
  const skill = { name: '构图', text: '山占三分之一' }
  await api.preview('render', { ...initial(), skill })
  assert.deepEqual(calls.shift(), ['preview', {
    api_type: 'image.txt2img',
    logical_model: 'image.txt2img',
    requirements: {},
  }])
  assert.deepEqual(routeOptions('render', { mode: 'model', model: 'image@one', policy: {} }), {
    exact_model: 'image@one',
  })
  for (const c of [chosen, { ...initial(), policy: { profile: 'quality' } }]) {
    await api.run(fromIdea('山水'), 'analyze', undefined, { ...c, skill })
    const [, preview] = calls.shift(), [, chat] = calls.shift()
    assert.deepEqual(preview, { api_type: 'llm', ...routeOptions('idea', c) })
    assert.deepEqual(chat.policy, preview.policy)
    assert.equal(chat.route_group, preview.route_group)
    assert(!JSON.stringify(preview).includes(skill.text))
    assert(chat.messages[0].content[0].text.includes(skill.text))
  }
})
test('组版本不一致、目录下架、预检失败或解析错配时不提交也不回退到其他模型', async () => {
  const { api, calls, client } = fixture()
  const run = (c) => api.run(start(), 'polish', undefined, c)
  await assert.rejects(run({ ...chosen, group: { ...chosen.group, version: 3 } }), /变更/)
  await assert.rejects(run({ mode: 'model', policy: {}, model: 'missing@host' }), /不可用/)
  client.routeResolve = () => ({ selected_exact_model: 'aa@two' })
  await assert.rejects(run(chosen), /不符/)
  client.routeResolve = () => {
    throw Error('offline')
  }
  await assert.rejects(run(chosen), /路由预检失败/)
  await assert.rejects(run({ ...initial(), policy: { local_only: true } }), /路由预检失败/)
  assert.equal(calls.length, 0)
})
test('读取模型目录期间账号变化会阻止推理', async () => {
  const { api, client, calls, os } = fixture()
  client.listModels = () => {
    os.getAccountInfo = () => ({ user_id: 'another' })
    return data
  }
  await assert.rejects(
    api.run(start(), 'vary', undefined, { mode: 'model', model: 'language@one', policy: {} }),
    /身份/,
  )
  assert.equal(calls.length, 0)
})
