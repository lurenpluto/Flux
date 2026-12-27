import assert from 'node:assert/strict'
import test from 'node:test'
import { Library } from '../web/library.js'
import { composerLink } from '../web/station.js'
import { validate } from '../web/objects.js'
import { fromIdea, illustrate } from '../web/recipe.js'
import { cardSize, inscription, layouts, newCard, preset, ratios, typeset, validateCard } from '../web/card.js'
import { dailyPoem, findPoems, matchPoem, poems, readPicks, suggestBrief, suggestFormat } from '../web/poems.js'

test('诗词库标识、今日一诗、按作者和原文查找与异文保护', () => {
  assert.equal(poems.length, 40)
  assert.equal(new Set(poems.map((p) => p.id)).size, poems.length)
  for (const p of poems) {
    assert.equal(matchPoem(p.text), p)
    assert(findPoems(p.title, p.tags[0]).includes(p))
  }
  assert.deepEqual(findPoems('杜牧 白云 深处', '秋日'), [poems[0]])
  assert.equal(findPoems('白云深处', '月夜').length, 0)
  assert.equal(matchPoem(poems[0].text.replace('深处', '生处')), undefined)
  assert.equal(matchPoem(poems[1].text.replaceAll(/[，。]/g, ' ')), poems[1])
  const day = new Date(2026, 11, 9)
  assert.equal(dailyPoem(day), dailyPoem(new Date(2026, 11, 9, 23, 59)))
  assert.notEqual(dailyPoem(day), dailyPoem(new Date(2026, 11, 10)))
})

test('选诗输出仅采信库内标识，去重并忽略伪造原文、作者和多余推荐', () => {
  const items = ['missing','jiangxue','jiangxue','shanxing','xiaochi','jueju'].map((id) =>
    ({ id, reason:'山水相映', author:'伪造', text:'假诗' }))
  const result = readPicks(JSON.stringify({picks:items}))
  assert.deepEqual(result.map((p) => p.id), ['jiangxue', 'shanxing', 'xiaochi'])
  assert.equal(result[0].text, poems[1].text)
  assert.equal(result[0].author, '唐 · 柳宗元')
  assert.throws(() => readPicks('{"picks":[{},null]}'), /库内/)
  assert.throws(() => readPicks('残缺'), /JSON/)
  const format = suggestFormat().json_schema
  assert.equal(format.name, 'flux_poems')
  assert.deepEqual(format.schema.properties.picks.items.properties.id.enum, poems.map((p) => p.id))
  assert.match(suggestBrief('春水', true), /附图/)
  assert.doesNotMatch(suggestBrief('春水', false), /附图/)
})

test('四种版式、六种画幅与两种书写方向均保留原作，题字落在安全区内', () => {
  for (const layout of Object.keys(layouts)) for (const ratio of ratios) {
    for (const poem of poems) for (const direction of ['vertical', 'horizontal']) {
      const c = { ...newCard(poem.text, ''), ...preset(layout), ratio, direction,
        date:'二〇二六年十二月', signature:'听雨斋题', stamp:140, x:-70, y:98 }
      const [w, h] = cardSize(c)
      const block = typeset(validateCard(c))
      const body = block.rows.filter((r) => r.kind === 'verse').flatMap((r) => r.letters).join('')
      assert.equal(matchPoem(body), poem)
      assert.equal(block.rows.filter((r) => r.seal).length, 1)
      assert.equal(Math.max(w,h), 2160)
      assert(block.left > 0 && block.top > 0 && block.left + block.blockW < w && block.top + block.blockH < h)
    }
  }
})

test('题字选句、落款、印章的增删与非法输入', () => {
  const c = newCard(poems[0].text, '')
  c.excerpt = [2,3]
  assert.equal(inscription(c), '停车坐爱枫林晚，\n霜叶红于二月花。')
  assert.equal(c.text, poems[0].text)
  const body = typeset(c).rows.filter((r) => r.kind === 'verse')
  assert.equal(body.length, 2)
  assert.equal(body[0].letters.join(''), '停车坐爱枫林晚')
  assert.equal(typeset({...c, sealStyle:'off'}).rows.at(-1).seal, 0)
  assert.equal(typeset({...c, placement:'left'}).rows.at(-1).seal, 0)
  for (const patch of [{excerpt:[1,1]}, {excerpt:[4]}, {excerpt:[2,1]}, {seal:'一二三四五'}, {size:1},
    {font:'constructor'}, {ink:['blue']}, {layout:'other'}, {ratio:'4:0'}, {text:''}, {x:NaN}]) {
    assert.throws(() => validateCard({...c,...patch}), /诗卡/)
  }
})

test('诗卡分享到 HomeStation 的参数仅包含成品与确认的文案', () => {
  const file = { obj_id: 'cyfile:' + 'a'.repeat(64), mime: 'image/png' }
  const base = { obj_id: 'cyfile:' + 'b'.repeat(64), mime: 'image/jpeg' }
  const row = { file, base, card: newCard(poems[0].text, ''), picture: { mime: 'image/png' } }
  const url = composerLink('demo.local', 'https:', [row], '只分享成品')
  assert.deepEqual(JSON.parse(url.searchParams.get('compose')), {
    text: '只分享成品', attachments: [{kind:'image', name:'Flux-01.png', object:file.obj_id, status:'uploaded'}],
  })
})

test('卡片独立保存，校验底图和成品类型、尺寸与任务信息，本地重载后仍可重排', () => {
  const c = newCard(poems[1].text, '')
  const row = {
    id: crypto.randomUUID(), kind:'series', name:'江雪', date:1, card:c, base:null,
    original: new Blob(['card'], {type:'image/png'}), cover:'data:image/jpeg;base64,QQ==',
    recipe: illustrate(fromIdea(c.text), c.text),
    picture: {
      mime:'image/png', batch:crypto.randomUUID(), index:1, total:1, width:1620, height:2160,
      prompt:c.text, negative:'', selected:null, actual:null, taskId:null, skill:null,
    },
  }
  assert.equal(validate(row).base, null)
  const library = new Library(null, {}, [structuredClone(row)])
  assert.deepEqual(library.records[0].card, c)
  for (const base of [undefined, {}, new Blob(['bad'], {type:'video/mp4'})]) {
    assert.throws(() => validate({...row, base}))
  }
  for (const patch of [{taskId:'paid'}, {width:1536}, {mime:'image/jpeg'}]) {
    assert.throws(() => validate({...row, picture:{...row.picture,...patch}}), /诗卡/)
  }
})
