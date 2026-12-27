import test from 'node:test'
import assert from 'node:assert/strict'
import { aspects, formats, scenes } from '../web/catalog.js'
import {
  applyAnswer,
  bundle,
  fromIdea,
  fromImage,
  generate,
  handoff,
  keys,
  missingEnglish,
  restore,
  scope,
  start,
  vary,
} from '../web/recipe.js'

test('所有场景、画幅、语言和媒介都能独立使用或搭配原图', () => {
  for (const scene of scenes) {
    for (const format in formats) {
      for (const aspect of aspects) {
        for (const lang of ['zh', 'en']) {
          const d = { ...start(scene), aspect, format, lang }
          const prompt = generate(d)
          assert.ok(prompt.includes(aspect))
          assert.ok(prompt.includes(scene.fields.style[lang]))
          assert.doesNotMatch(prompt, /参考图|attached image|undefined|\[object Object\]/)
          if (lang === 'en') assert.doesNotMatch(prompt, /[一-鿿]/)
          assert.match(generate({ ...d, ref: true }), /随附图片|attached image/)
          assert.equal(prompt.includes(scene.fields.motion[lang]), format !== 'image')
          assert.equal(/闪烁|flicker/.test(generate(d, 'negative')), format !== 'image')
          if (format === 'loop') assert.match(prompt, /无缝循环|seamless/)
          if (format === 'video') {
            assert.match(prompt, /6–8/)
          }
        }
      }
    }
  }
})
test('所有锁定组合均保持不变，四档随机不改源配方', () => {
  for (let i = 0; i < 128; i++) {
    for (let level = 0; level < 4; level++) {
      const locks = keys.filter((_, j) => i >> j & 1)
      const d = { ...start(), locks, level, format: 'video' }
      const original = structuredClone(d)
      const next = vary(d, '', () => .2)
      assert.deepEqual(d, original)
      if (locks.length < keys.length) assert.notDeepEqual(d.fields, next.fields)
      for (const k of locks) {
        assert.deepEqual(d.fields[k], next.fields[k])
        assert.equal(vary(d, k), d)
      }
    }
  }
})
test('延伸识别到的冬夜主题，未知主题保留场景，锁定项可以补译', () => {
  const d = fromIdea('平安夜的小镇')
  d.id = ''
  d.locks = []
  assert.match(vary(d, '', () => 0).fields.scene.zh, /邮局/)
  const idea = fromIdea('白瓷碗里的大海')
  const next = vary({ ...idea, locks: [] })
  assert.equal(next.fields.scene.zh, idea.idea)
  const answer = start().fields
  answer.scene.en = 'An ocean in a porcelain bowl'
  const translated = applyAnswer(idea, JSON.stringify({ fields: answer }), 'vary')
  assert.equal(translated.fields.scene.zh, idea.idea)
  assert.equal(translated.fields.scene.en, answer.scene.en)
})

test('单项替换不会把旧材质词带进新提示', () => {
  const d = { ...start(), locks: [] }
  const next = vary(d, 'style', () => .31)
  assert.doesNotMatch(generate(next), /油画|刮刀/)
  assert.equal(d.fields.scene, next.fields.scene)
  assert.equal(d.fields.light, next.fields.light)
})
test('任意文字保留原意，英文缺失明确提示，字面注入不执行', () => {
  const d = fromIdea('陶瓷花瓶里的向日葵 <script>')
  assert.ok(missingEnglish(d))
  assert.notEqual(d.fields.scene.zh, start().fields.scene.zh)
  assert.ok(generate(d).includes(d.idea))
  assert.doesNotMatch(generate(d), /邮袋|圣诞|钟楼/)
  assert.equal(missingEnglish(fromIdea('a white porcelain cup')), false)
  assert.throws(() => fromIdea(' '))
})
test('外部结果和内置 AI 使用相同协议，创意衍生保留锁定项', () => {
  const d = start()
  const ans = { fields: start(scenes[1]).fields, insight: '保留引导线' }
  const next = applyAnswer(d, '\x60\x60\x60json\n' + JSON.stringify(ans) + '\n\x60\x60\x60', 'vary')
  assert.equal(next.insight, ans.insight)
  assert.deepEqual(next.fields.style, d.fields.style)
  assert.deepEqual(next.fields.scene, ans.fields.scene)
  assert.deepEqual(applyAnswer(d, JSON.stringify(ans), 'analyze').fields, ans.fields)
  assert.throws(() => applyAnswer(d, '{}', 'analyze'))
  assert.throws(() => applyAnswer(d, 'plain text', 'vary'))
  assert.throws(() => applyAnswer(d, '{"zh":"only"}', 'polish'))
  assert.match(handoff(d, 'analyze'), /随附的参考图/)
  assert.match(handoff(fromIdea('窗台上的花'), 'analyze'), /原始想法/)
})
test('人工和 AI 编辑按语言、画幅、参考模式与媒介分开保存', () => {
  const d = applyAnswer(start(), '{"zh":"红色邮筒","en":"Red postbox"}', 'polish')
  assert.equal(d.edits[scope(d)], '红色邮筒')
  assert.equal(generate(d, 'en'), 'Red postbox')
  assert.notEqual(generate({ ...d, ref: true }), '红色邮筒')
  assert.notEqual(generate({ ...d, aspect: '1:1' }), '红色邮筒')
  assert.notEqual(generate({ ...d, format: 'loop' }), '红色邮筒')
  const data = bundle(d)
  assert.equal(data.prompts.image.standalone.zh, '红色邮筒')
  assert.ok(data.prompts.video.reference.en)
  assert.deepEqual(restore(JSON.parse(JSON.stringify(data)).recipe), d)
})
test('上传图片配方往返，拒绝非法图源、色值、缺失字段与未知格式', () => {
  const d = fromImage('data:image/jpeg;base64,YWJj', ['#123456'], '16:9', '海面')
  assert.deepEqual(restore(bundle(d).recipe), d)
  for (
    const change of [
      { schema: 2 },
      { colors: ['red" onload="x'] },
      { id: '../any' },
      { fields: {} },
      { locks: ['any'] },
      { photo: 'https://example.invalid/a' },
      { edits: { test: 'x' } },
    ]
  ) {
    assert.throws(() => restore({ ...d, ...change }))
  }
})

test('只补全缺失的末尾右括号，保留文本里的引号和括号，拒绝截断的配方', () => {
  const d = start()
  const data = { insight: '木牌上的 "{" 和 }', fields: d.fields }
  const json = JSON.stringify(data)
  const fixes = []
  const read = (raw) => applyAnswer(d, raw, 'analyze', (fixed) => fixes.push(fixed))
  assert.deepEqual(read(json).fields, d.fields)
  assert.deepEqual(fixes, [])
  assert.deepEqual(read(json.slice(0, -1)).fields, d.fields)
  assert.deepEqual(fixes, [json])
  for (const bad of [
    json.slice(0, -2), json.slice(0, -8), json + '说明', json + json,
    json.slice(0, -1) + ',', '{"fields":{}', JSON.stringify({ fields: { ...d.fields, light: {} } }).slice(0, -1),
  ]) assert.throws(() => read(bad))
  assert.deepEqual(fixes, [json])
})
