import assert from 'node:assert/strict'
import test from 'node:test'
import { captionContent, captionPlan, readCaptions, voices } from '../web/caption.js'
import { initial, modelsFor, routeOptions } from '../web/preferences.js'
import { scope, start } from '../web/recipe.js'
import { services } from '../web/platform.js'

function picture(prompt, i) {
  const recipe = { ...start(), idea: '原始故事', photo: '参考照片', edits: {} }
  recipe.edits[scope(recipe)] = prompt
  recipe.edits[scope({ ...recipe, format: 'video' })] = '另一个分镜的内容'
  return {
    id: 'privateId-' + i, name: '私人系列', recipe, cover: '预览' + i,
    picture: { prompt: prompt + '\n原始手册', negative: '负面词', skill: '生图手册', taskId: 'privateTask' },
  }
}
const rows = ['猫爪停在杯边', '白雾化作鲸鱼', '屋里只剩星光'].map(picture)
const json = (plan) => JSON.parse(plan.instruction.split('\n').at(-1))

test('只取所选分镜的正向提示词并遵守新排序，手册和其他作品留在本机', async () => {
  const plan = captionPlan([rows[2], rows[0]], 'prompt', 'mix', ' 用猫的口吻 ')
  assert.deepEqual(json(plan), { notes: '用猫的口吻', prompts: ['屋里只剩星光', '猫爪停在杯边'] })
  assert.deepEqual(plan.labels, ['日常随笔', '微故事', '短诗'])
  assert.equal(plan.stage, 'caption')
  const content = await captionContent(plan, { text: '文案手册' })
  assert.equal(content.length, 1)
  assert.match(content[0].text, /文案手册/)
  assert.doesNotMatch(JSON.stringify(plan), /私人系列|白雾|手册正文|原始手册|负面词|生图手册|private|原始故事|参考照片|另一个分镜|预览/)
})

test('看图依据排序取缩略图，纯看图不含提示词，联合模式以画面为准', () => {
  const chosen = [rows[1], rows[0]]
  for (const mode of ['both', 'image']) {
    const plan = captionPlan(chosen, mode, 'story', '')
    assert.equal(plan.stage, 'captionVision')
    assert.deepEqual(plan.covers, ['预览1', '预览0'])
    assert.equal(plan.columns, 2)
    if (mode === 'both') {
      assert.match(plan.instruction, /以画面为准/)
      assert.deepEqual(json(plan).prompts, ['白雾化作鲸鱼', '猫爪停在杯边'])
    } else assert.doesNotMatch(JSON.stringify(plan), /鲸鱼|猫爪|生图手册|参考照片/)
  }
})

test('每种风格带写作指引，限制输入范围且不拆开 Unicode 字符', () => {
  const row = picture('鲸🐋'.repeat(2000), 5)
  for (const [key, [label, rule]] of Object.entries(voices)) {
    const plan = captionPlan([row], 'prompt', key, '细'.repeat(350))
    assert(plan.instruction.includes(label) && plan.instruction.includes(rule))
    assert.equal(json(plan).prompts[0], '鲸🐋'.repeat(600))
    assert.equal(json(plan).notes.length, 240)
  }
  for (const items of [[], Array(10).fill(row)]) assert.throws(() => captionPlan(items, 'prompt', 'mix', ''))
  assert.throws(() => captionPlan([row], 'unknown', 'mix', ''))
  assert.throws(() => captionPlan([row], 'image', 'toString', ''))
  row.recipe.edits = {}
  assert.throws(() => captionPlan([row], 'prompt', 'mix', ''), /只看图/)
  assert.doesNotThrow(() => captionPlan([row], 'image', 'mix', ''))
})

test('允许 JSON 代码块，拒绝缺失、重复、过长和非文本的文案', () => {
  const lines = ['随笔', '故事', '一盏灯\n一场雪']
  assert.deepEqual(readCaptions('```json\n' + JSON.stringify({ captions: lines }) + '\n```'), lines)
  assert.deepEqual(readCaptions(JSON.stringify(lines)), lines)
  for (const v of [null, {}, [], ['一'], ['a', 'a ', 'b'], ['a', 'b', 9], ['a', 'b', ' '], ['a', 'b', '雪'.repeat(2001)]]) {
    assert.throws(() => readCaptions(JSON.stringify(v)))
  }
  assert.throws(() => readCaptions('<script>alert(1)</script>'))
})

test('两种文案设置独立路由，只有图片模式要求视觉能力，禁用联网', () => {
  const data = { models: [
    { exact_model: 'writer@studio', api_types: ['llm'] },
    { exact_model: 'visual@studio', api_types: ['llm'], capabilities: { vision: true } },
  ] }
  assert.equal(modelsFor(data, 'caption').length, 2)
  assert.deepEqual(modelsFor(data, 'captionVision').map((item) => item.name), ['visual'])
  const write = routeOptions('caption', initial())
  assert.equal(write.logical_model, 'llm.write')
  assert.deepEqual(write.requirements, {})
  assert.deepEqual(routeOptions('captionVision', initial()), {
    logical_model: 'llm.vision', requirements: { vision: true }, disable: { web_search: true },
  })
})

test('用户关闭分享面板后，在路由预检期间取消的文案不再发给模型', async () => {
  const ctrl = new AbortController()
  let requests = 0
  const client = {
    routeResolve() {
      ctrl.abort()
      return { selected_exact_model: 'writer@studio' }
    },
    helperLlmChat() { requests++ },
  }
  const api = services({
    getZoneHostName: () => 'zone.test',
    getAccountInfo: () => ({ user_id: 'alice' }),
    getAiccClient: () => client,
  }, { userBucketId: () => '' }, 'alice')
  const plan = captionPlan(rows, 'prompt', 'story', '')
  await assert.rejects(api.writeCaption(plan, () => {}, initial(), ctrl.signal), { name: 'AbortError' })
  assert.equal(requests, 0)
})
