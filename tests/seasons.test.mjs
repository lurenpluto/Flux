import assert from 'node:assert/strict'
import test from 'node:test'
import { localTime } from '../web/daily.js'
import { fullPoem, selectionTask } from '../web/daily-poem.js'
import { dailyPoem, findPoems, poems, rotation, seasonalReading } from '../web/poems.js'
import { readings } from '../web/poem-seasons.js'
import { occasions, upcoming } from '../web/poetry-calendar.js'

const plan = (selection = 'rotate', seasonal = true) => ({ poetry: { selection, seasonal }, theme: '山间晚霞' })
const ids = (task) => task.format.json_schema.schema.properties.picks.items.properties.id.enum
const reply = (id) => JSON.stringify({ picks: [{ id, reason: '月色如水', text: '不可信原文' }] })
const past = (poem) => ({ day: '2026-01-01', work: true, poem })
const iso = (ms) => new Date(ms).toISOString().slice(0, 10)

test('节气、农历闰月、两种除夕、跨年与同日节令使用公历创作日', () => {
  assert.deepEqual(occasions('2025-01-28'), ['除夕'])
  assert.deepEqual(occasions('2027-02-05'), ['除夕'])
  assert.deepEqual(occasions('2027-02-06'), ['春节'])
  assert.deepEqual(occasions('2023-02-21'), ['龙抬头'])
  assert.deepEqual(occasions('2023-03-23'), [])
  assert.deepEqual(occasions('2022-01-10'), ['腊八'])
  assert.deepEqual(occasions('2022-12-30'), ['腊八'])
  assert.deepEqual(occasions('2026-03-20'), ['龙抬头', '春分'])
  assert.deepEqual(occasions('2027-08-08'), ['七夕', '立秋'])
  assert.deepEqual(occasions('2027-10-08'), ['重阳', '寒露'])
  assert.deepEqual(occasions('2101-04-05'), [])
  assert.deepEqual(upcoming('2026-12-27').map((v) => v.date), ['2027-01-05', '2027-01-15', '2027-01-20'])
  const instant = Date.parse('2027-02-05T16:30Z')
  assert.deepEqual(occasions(localTime('Asia/Shanghai', instant).day), ['春节'])
  assert.deepEqual(occasions(localTime('America/Los_Angeles', instant).day), ['除夕'])
})

test('每个年份的二十四节气与节日完整，每个节令有明确诗选且可查到全文', () => {
  assert.equal(rotation.length, 365)
  assert.equal(Object.keys(readings).length, 35)
  const supplements = new Set()
  for (const [name, reading] of Object.entries(readings)) {
    const found = findPoems(name)
    for (const id of reading.ids) {
      const item = poems.find((p) => p.id === id)
      assert(item && found.includes(item), name + ' ' + id)
      if (!rotation.includes(item)) supplements.add(item)
    }
    assert.equal(new Set(reading.ids).size, reading.ids.length)
  }
  assert.equal(supplements.size, 46)
  assert(findPoems('中秋节 苏轼', '节日').some((p) => p.id === 's012'))
  for (let year = 2020; year <= 2100; year++) {
    const hits = {}
    for (let t = Date.UTC(year, 0, 1); t < Date.UTC(year + 1, 0, 1); t += 86400000) {
      const day = iso(t)
      const names = occasions(day)
      for (const name of names) hits[name] = (hits[name] || 0) + 1
      if (names.length) assert.equal(seasonalReading(day).name, names[0])
    }
    for (const name of Object.keys(readings)) {
      if (name !== '腊八') assert.equal(hits[name], 1, year + ' ' + name)
    }
  }
})

test('轮换优先节令，去重优先于应景，关闭或平日沿用原轮换与候选', () => {
  const ordinary = '2027-04-06'
  const qingming = '2027-04-05'
  const first = selectionTask(plan(), qingming, []).read()
  assert.equal(first.id, 'qingming')
  assert.equal(dailyPoem(new Date(2027, 3, 5, 23, 55)).id, first.id)
  assert.equal(selectionTask(plan(), qingming, [past(first)]).read().title, '苏堤清明即事')
  assert.equal(selectionTask(plan(), '2027-08-08', []).read().id, 's082')
  assert.equal(selectionTask(plan(), '2027-09-15', []).read().id, 's012')
  const fallback = (day) => rotation[Date.parse(day) / 86400000 % rotation.length].id
  assert.equal(selectionTask(plan('rotate', false), qingming, []).read().id, fallback(qingming))
  assert.equal(selectionTask(plan(), ordinary, []).read().id, fallback(ordinary))
  const exhausted = seasonalReading(qingming).works.map(past)
  const next = selectionTask(plan(), qingming, exhausted).read()
  assert(!exhausted.some((r) => r.poem.id === next.id))
  for (const mode of ['pick', 'search']) {
    assert.equal(selectionTask(plan(mode), ordinary, []).text, selectionTask(plan(mode, false), ordinary, []).text)
  }
})

test('五年每日轮换应景且不重复最近 364 首，农历年提前时也有诗可选', () => {
  const history = []
  for (let i = 0; i < 1827; i++) {
    const day = iso(Date.parse('2026-12-27') + i * 86400000)
    const poem = selectionTask(plan(), day, history).read()
    const reading = seasonalReading(day)
    if (reading) assert(reading.works.some((p) => p.id === poem.id), day)
    assert(!history.some((r) => r.poem.id === poem.id), day)
    history.unshift({ day, poem, work: true })
    history.length = Math.min(history.length, 364)
  }
})

test('库内 AI 限定应景候选和近期去重，重试复用原指令，联网寻诗保留出处检查', () => {
  const day = '2027-08-08'
  const theme = seasonalReading(day)
  const selected = selectionTask(plan('pick'), day, [past(theme.works[0])])
  assert.match(selected.text, /七夕 · 立秋/)
  assert.match(selected.text, /山间晚霞/)
  assert(!ids(selected).includes('s082'))
  assert(ids(selected).every((id) => theme.works.some((p) => p.id === id)))
  assert.throws(() => selected.read(reply('shanxing')), /候选/)
  const poem = selected.read(reply('j32'))
  assert.match(poem.reason, /七夕/)
  assert.match(fullPoem(poem), /七夕今宵看碧霄/)
  assert.deepEqual(selectionTask(plan('pick'), day, [], selected.text).format, selected.format)
  const saved = selectionTask(plan('pick', false), day, [])
  const retry = selectionTask(plan('pick'), day, [], saved.text)
  assert.deepEqual(retry.format, saved.format)
  assert.equal(retry.read(reply(ids(saved)[0])).reason, '月色如水')
  const search = selectionTask(plan('search'), day, [])
  assert.match(search.text, /优先选择契合七夕/)
  assert.throws(() => search.read(JSON.stringify(poem)), /出处/)
  const known = search.read(JSON.stringify({ ...poem, reason: '鹊桥', url: 'https://example.org/poetry' }))
  assert.equal(known.reason, '七夕 · 立秋 · 鹊桥')
  assert.equal(known.text, poem.text)
})
