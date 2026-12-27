import assert from 'node:assert/strict'
import test from 'node:test'
import { artwork, paintStage, plan, prepareFrame, restoreBatch } from '../web/batch.js'
import { validate } from '../web/objects.js'
import { initial } from '../web/preferences.js'
import { bundle, fromIdea, generate, illustrate, parseAnswer, scope, start } from '../web/recipe.js'
import { readStory, still, storyBrief, storyExample, storySource, videoScript } from '../web/story.js'

const board = {
  title: '云鲸的下午茶',
  continuity: '橘猫和白猫，茶桌、木屋、暖色水彩。',
  shots: [
    { title: '开动', image: '两只猫面对蛋糕坐好。', motion: '向茶杯推进。' },
    { title: '茶雾', image: '浓白雾气从杯中升起。', motion: '镜头上摇。' },
    { title: '遨游', image: '仰视空中的云鲸。', motion: '盘旋一圈，变成星星。' },
    { title: '星夜', image: '俯视满地星光。', motion: '缓慢拉远。' },
  ],
}
const config = { name: board.title, choice: initial(), board }

test('导演任务只采用当前故事并带上画幅、语言、锁定项和已编辑的图片提示词', () => {
  const d = fromIdea('旧故事')
  d.edits[scope(d)] = '蓝色墨水线稿'
  const brief = storyBrief(d, { count: 4, outline: storyExample })
  assert.match(brief, /恰好 4 个/)
  assert.match(brief, /9:16/)
  assert.doesNotMatch(brief, /旧故事/)
  const source = storySource(d, storyExample)
  assert.equal(source.idea, storyExample)
  assert.equal(source.fields.scene.zh, storyExample)
  assert.equal(d.idea, '旧故事')
  const data = JSON.parse(brief.split('\n').at(-1))
  assert.equal(data.story, storyExample)
  assert.equal(data.editedPrompt, '蓝色墨水线稿')
  assert.equal(data.locked.length, d.locks.length)
  assert.match(storyBrief({ ...d, lang: 'en' }, { count: 2, outline: 'Tea' }), /使用英文/)
})

test('拒绝越界、缺镜、重复画面、缺失动态或过长响应，允许带代码围栏的外部 JSON', () => {
  const raw = ['```json', JSON.stringify({ ...board, extra: true }), '```'].join('\n')
  assert.deepEqual(readStory(parseAnswer(raw), 4), board)
  assert.throws(() => parseAnswer('[]...'), /JSON/)
  for (const n of [0, 1, 2, 5]) assert.throws(() => readStory(board, n), /分镜数量/)
  const first = board.shots[0]
  const invalid = (change) => ({ ...board, shots: [first, { ...board.shots[1], ...change }] })
  assert.throws(() => readStory(invalid({ image: '两只猫 面对蛋糕坐好！' }), 2), /第 2 镜.*重复/)
  assert.throws(() => readStory(invalid({ motion: ' ' }), 2), /动态/)
  assert.throws(() => readStory(invalid({ title: 'a'.repeat(49) }), 2), /镜名/)
  assert.throws(() => plan(start(), { ...config, board: invalid({ image: '' }) }), /画面/)
})

test('不同张数每镜只使用本镜画面和统一设定，视频按顺序占满 8 秒', () => {
  const d = fromIdea(storyExample)
  for (const n of [2, 3, 4]) {
    const part = { ...board, shots: board.shots.slice(0, n) }
    const batch = plan(d, { ...config, board: part, base: '旧的完整提示词', notes: ['初见'] })
    assert.equal(batch.schema, 3)
    assert.equal(batch.items.length, n)
    assert.equal(new Set(batch.items.map((i) => i.key)).size, n)
    const video = videoScript(d, part)
    const ranges = [...video.matchAll(/([\d.]+)–([\d.]+)s · /g)]
    assert.equal(ranges.length, n)
    assert.equal(ranges[0][1], '0')
    assert.equal(ranges.at(-1)[2], '8')
    batch.items.forEach((item, i) => {
      const shot = part.shots[i]
      if (i) assert.equal(ranges[i][1], ranges[i - 1][2])
      assert(video.includes(shot.image + '\n' + shot.motion))
      assert.equal(item.positive, still(d, part, shot))
      assert(item.prompt.includes(board.continuity))
      assert(!item.prompt.includes(d.idea))
      assert.doesNotMatch(item.prompt, /旧的完整提示词|初见/)
      assert.deepEqual(board.shots.filter((s) => item.prompt.includes(s.image)), [shot])
      assert(!board.shots.some((s) => item.prompt.includes(s.motion)))
    })
  }
})

test('刷新和重试保留分镜顺序，图片 Skill 只追加一次，篡改后的分镜不能恢复', () => {
  const d = { ...start(), ref: true, lang: 'en' }
  assert.equal(paintStage(d), 'remix')
  const choice = { ...initial(), skill: { name: '原版', text: 'ink' } }
  const batch = plan(d, { ...config, choice })
  assert.match(batch.items[0].positive, /reference/)
  const restored = restoreBatch(structuredClone(batch))
  assert.deepEqual(restored, batch)
  const item = restored.items[2]
  prepareFrame(restored, item, { ...choice, skill: { name: '新版', text: 'pastel' } })
  assert.equal(item.prompt, batch.items[2].positive + '\npastel')
  item.sent = true
  prepareFrame(restored, item, choice)
  assert.match(item.prompt, /pastel$/)
  restored.board.shots.reverse()
  assert.throws(() => restoreBatch(restored), /不匹配/)
})

test('保存的每份作品可复用本镜提示词和完整视频时间轴，导出保留编辑，原稿不被覆盖', () => {
  const d = fromIdea(storyExample)
  d.locks.push('style')
  const original = structuredClone(d)
  const batch = plan(d, config)
  batch.items.forEach((item, i) => {
    const row = validate(artwork(batch, item, {
      original: new Blob(['abc'], { type: 'image/png' }), cover: 'data:image/jpeg;base64,/9j/2Q==',
      width: 9, height: 16,
    }))
    const recipe = row.recipe
    assert.equal(row.picture.index, i + 1)
    assert.equal(row.picture.total, 4)
    assert.equal(recipe.title, board.shots[i].title)
    assert.deepEqual(recipe.fields.style, d.fields.style)
    assert.equal(recipe.fields.scene.zh, board.shots[i].image)
    assert.equal(recipe.fields.motion.zh, board.shots[i].motion)
    assert.equal(generate(recipe), item.positive)
    assert.equal(bundle(recipe).prompts.video.standalone.zh, videoScript(d, board))
  })
  assert.deepEqual(d, original)
})

test('按诗意分镜识别空格、标点与分行，单镜只带对应原句与指定画风', () => {
  const lines = ['远上寒山石径斜', '白云深处有人家', '停车坐爱枫林晚', '霜叶红于二月花']
  for (const outline of [lines.join('\n'), lines.join('，'), lines.join(' ').replace('家 ', '家。')]) {
    const d = illustrate({ ...start(), ref: true }, outline)
    const brief = storyBrief(d, { count: 4, outline })
    assert.deepEqual(JSON.parse(brief.split('\n').at(-1)).lines, lines)
    assert.doesNotMatch(brief, /新状态|圣诞小镇/)
    assert.equal(JSON.parse(storyBrief(d, { count: 3, outline }).split('\n').at(-1)).lines, undefined)
    const group = plan(d, config)
    for (const [i, item] of group.items.entries()) {
      assert.deepEqual(lines.filter((s) => item.prompt.includes(s)), [lines[i]])
      assert(item.prompt.includes(d.fields.style.zh))
    }
    assert.deepEqual(restoreBatch(group).board, group.board)
    const revised = storySource(d, '月落乌啼霜满天')
    assert.equal(revised.fields.story.zh, revised.idea)
    assert(!storyBrief(d, { outline: revised.idea, count: 2 }).includes(lines[0]))
  }
})
