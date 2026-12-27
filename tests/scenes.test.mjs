import assert from 'node:assert/strict'
import test from 'node:test'
import { plan, restoreBatch } from '../web/batch.js'
import { initial, stageFor } from '../web/preferences.js'
import { applyAnswer, fromImage, generate, handoff, start, subject } from '../web/recipe.js'
import {
  checkScene, chooseVisual, composePoem, defaultPoetry, poemFocus, poemLines, sceneFrom, sceneStages,
} from '../web/scenes.js'
import { poemBoard, poemGroups, still, storyBrief } from '../web/story.js'

const autumn = '远上寒山石径斜 白云深处有人家。停车坐爱枫林晚 霜叶红于二月花'
const winter = '千山鸟飞绝，万径人踪灭。\n孤舟蓑笠翁，独钓寒江雪。'
const photo = 'data:image/jpeg;base64,/9j/2Q=='
const base = () => ({
  kind: 'scene', id: 'scene-' + crypto.randomUUID(), name: '彩墨', date: 10, template: defaultPoetry(start()), photo: '',
})

test('换诗不继承系列、原文、旧提示词或自由项，固定与每次输入在本次配方中生效', () => {
  const t = base().template
  t.rules.mood = { mode: 'input' }
  const first = composePoem(t, { title: '山行', text: autumn, inputs: { mood: '灿烂' } }, () => 0)
  first.edits['image/9:16/solo/zh'] = '不再使用这个版本'
  const saved = sceneFrom(first, 4, t)
  assert.doesNotMatch(JSON.stringify(saved), /灿烂|山行|石径|不再使用|留白集中/)
  assert.equal(saved.rules.mood.mode, 'input')
  assert.throws(() => composePoem(saved, { title: '江雪', text: winter }), /氛围/)
  const second = composePoem(saved, { title: '', text: winter, inputs: { mood: '安静' } }, () => .99)
  assert.equal(second.title, '千山鸟飞绝')
  assert.equal(subject(second), winter)
  assert.deepEqual(second.locks, ['story', 'style', 'mood'])
  assert.equal(second.fields.style.zh, first.fields.style.zh)
  assert.notEqual(second.fields.light.zh, first.fields.light.zh)
  assert.doesNotMatch(generate(second), /灿烂|山行|石径|不再使用|留白集中/)
  assert.match(generate(second), /安静/)
  const next = chooseVisual('light', second.fields.light.zh, () => .99)
  assert.notEqual(next.zh, second.fields.light.zh)
})

test('解诗、外部回填和润色都保留选中的主景、画风与本次输入', () => {
  const t = base().template
  t.rules.composition = { mode: 'input' }
  const line = '白云深处有人家'
  const d = poemFocus(composePoem(t, { text: autumn, title: '山行', inputs: { composition: '三分构图' } }), line)
  const doc = handoff(d, 'poem')
  assert.match(doc, /先解诗/)
  assert.match(doc, /主景取自「白云深处有人家」/)
  assert.equal(stageFor('poem'), 'idea')
  const answer = applyAnswer(d, JSON.stringify({ fields: start().fields, insight: '秋色' }), 'poem', null, line)
  assert.equal(answer.fields.composition.zh, '三分构图')
  assert.equal(answer.fields.composition.en, '')
  assert.equal(answer.insight, '秋色')
  assert.equal(subject(answer), autumn)
  const polished = applyAnswer(answer, JSON.stringify({ zh: '明亮', en: 'bright' }), 'polish', null, line)
  for (const lang of ['zh', 'en']) for (const recipe of [answer, polished]) {
    const prompt = generate(recipe, lang)
    for (const part of [line, '三分构图', autumn, d.fields.style.zh]) assert(prompt.includes(part))
    assert(prompt.split(line).length >= 3)
  }
})

test('诗画场景有独立的版本和字段边界，拒绝夹带原诗、动态取值、未知 AI 参数', () => {
  const row = base()
  assert.equal(checkScene(row), row)
  for (const change of [
    (r) => r.id = crypto.randomUUID(),
    (r) => r.template.text = autumn,
    (r) => r.template.rules.story = { mode: 'fixed', text: autumn },
    (r) => r.template.rules.mood.text = '不可放入',
    (r) => r.template.rules.composition.mode = 'inherited',
    (r) => r.template.rules.style.text = ' ',
    (r) => r.template.count = 5,
    (r) => r.photo = 'file:///secret',
    (r) => r.template.ai = { idea: initial() },
  ]) {
    const invalid = structuredClone(row)
    change(invalid)
    assert.throws(() => checkScene(invalid))
  }
  row.template.ai = Object.fromEntries(sceneStages.map((s) => [s, initial()]))
  checkScene(row)
  row.template.ai.idea.token = 'unexpected'
  assert.throws(() => checkScene(row), /策略/)
})

test('仅在固定风格且选择随附时保留画风参考，换诗不继承原图的主体', () => {
  const d = fromImage(photo, ['#ffffff'], '3:4', '冬夜')
  const template = defaultPoetry(d)
  const a = composePoem(template, { photo, title: '山行', text: autumn })
  assert.equal(a.photo, photo)
  assert.equal(a.ref, true)
  assert.match(generate(a), /仅取画风/)
  assert.equal(composePoem(template, { title: '江雪', text: winter }).photo, '')
  template.rules.style.mode = 'free'
  delete template.rules.style.text
  assert.throws(() => composePoem(template, { photo, title: '山行', text: autumn }), /场景/)
})

test('组画按原作分句或连续分组，重开任务保持每幅独立的提示词', () => {
  const t = base().template
  assert.deepEqual(poemLines(autumn), ['远上寒山石径斜', '白云深处有人家', '停车坐爱枫林晚', '霜叶红于二月花'])
  assert.equal(poemLines(winter).length, 4)
  assert.deepEqual(poemGroups('甲。乙。丙。丁。戊。己', 3), ['甲，乙', '丙，丁', '戊，己'])
  const d = composePoem(t, { text: autumn, title: '山行' })
  const board = poemBoard(d, 4)
  const batch = plan(d, { board, choice: initial(), name: '山行' })
  assert.equal(restoreBatch(batch).items.length, 4)
  const choice = { mode: 'model', policy: {}, model: 'local@studio', skill: { name: '诗画', text: '保留月色' } }
  for (const boardValue of [board, null]) {
    const stored = plan(d, { board: boardValue, base: generate(d), notes: [''], name: '场景', choice, scene: true })
    const restored = restoreBatch(JSON.parse(JSON.stringify(stored)))
    assert.equal(restored.schema, 4)
    assert.deepEqual(restored.choice, choice)
    assert.throws(() => restoreBatch({ ...restored, recipe: start() }), /缺少原文/)
  }
  for (const [i, item] of batch.items.entries()) {
    const matched = poemLines(autumn).filter((s) => item.prompt.includes(s))
    assert.deepEqual(matched, [poemLines(autumn)[i]])
    assert(item.prompt.includes(d.fields.style.zh))
    assert(item.prompt.includes(d.fields.light.zh))
  }
  const three = poemBoard(d, 3)
  assert.match(still(d, three, three.shots[2]), /停车坐爱枫林晚，霜叶红于二月花/)
  assert.match(storyBrief(d, { outline: autumn, count: 3, poetry: true }), /停车坐爱枫林晚，霜叶红于二月花/)
  assert.throws(() => poemBoard(composePoem(t, { title: '', text: '一行诗' }), 4), /少于幅数/)
})
