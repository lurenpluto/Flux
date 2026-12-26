import test from 'node:test'
import assert from 'node:assert/strict'
import {
  atLimit,
  canRetry,
  createPlan,
  due,
  localTime,
  newRun,
  planKey,
  retryRun,
  runKey,
} from '../web/daily.js'
import { initial } from '../web/preferences.js'
import { start } from '../web/recipe.js'
import { worker } from '../service/runner.js'

const origin = 'jobj:' + 'a'.repeat(64)
const ref = (version) => ({ version, obj_id: 'jobj:' + String(version).padStart(64, '0') })
const epoch = Date.parse('2026-12-20T23:30:00Z')
const at = (iso) => Date.parse(iso + 'Z')
const day = 86400000

function fixture(patch = {}) {
  const row = {
    id: crypto.randomUUID(),
    kind: 'series',
    name: '猫与云鲸',
    recipe: start(),
    rev: { version: 1, obj_id: origin },
  }
  const choice = { ...initial(), skill: { name: '小诗', text: '补充光色' } }
  const p = createPlan(
    row,
    {
      name: row.name,
      theme: '新的动作',
      locks: ['style'],
      level: 2,
      time: '08:00',
      zone: 'Asia/Shanghai',
      days: [0, 1, 2, 3, 4, 5, 6],
      limit: 31,
      end: '',
      caption: 'prompt',
      voice: 'story',
      notify: true,
      ...patch,
    },
    () => choice,
    epoch,
  )
  choice.skill.name = '换了一本'
  p.rev = ref(1)
  const history = new Map(), saved = new Map(), calls = []
  let version = 1
  const daily = {
    plans: async () => [structuredClone(p)],
    plan: async () => structuredClone(p),
    runs: async () => structuredClone([...history.values()].sort((a, b) => b.day.localeCompare(a.day))),
    source: async () => row,
    entry: async (id) => saved.get(id),
    save: async (v) => {
      const def = v.schema === 'flux.plan.v1'
      if (def) planKey(v)
      else runKey(v)
      const prev = def ? p : history.get(v.day)
      if (prev?.rev?.version !== v.rev?.version) throw Object.assign(Error(), { code: 'precondition_failed' })
      const after = structuredClone({ ...v, rev: ref(++version) })
      if (def) Object.assign(p, after)
      else history.set(v.day, after)
      return structuredClone(after)
    },
  }
  const errors = []
  const opts = {
    now: () => epoch + 3600000,
    error: (e) => {
      errors.push(e)
    },
  }
  const api = {
    remote: {
      daily,
      prepare: async () => ref(500),
      async write(pic, payload) {
        assert.equal(pic.parent, origin)
        assert(!saved.has(pic.id))
        saved.set(pic.id, { ...pic, rev: payload })
      },
    },
    async invoke(messages, report, stage, choice, signal, key) {
      assert.equal(choice.skill.name, '小诗')
      calls.push({ stage, messages, key })
      report({ actual: 'fake@provider', usage: { total_tokens: 50 } })
      if (stage === 'vary') {
        const fields = start().fields
        fields.style.zh = '不应替换锁定项'
        fields.scene.zh = '茶杯里的白雾'
        return JSON.stringify({ fields })
      }
      return JSON.stringify({ captions: ['茶杯冒出一朵云。', '窗外下起小雨。', '晚安。'] })
    },
    async paint(batch, item, report, save) {
      if (!item.sent) calls.push({ stage: 'image', key: item.key })
      item.sent = true
      item.taskId = 't-1'
      await save()
      report({ usage: { total_tokens: 90 } })
      return {
        original: new Blob(['demo'], { type: 'image/png' }),
        cover: 'data:image/jpeg;base64,YQ==',
        width: 1,
        height: 1,
      }
    },
  }
  const notify = async (p, r) => {
    calls.push({ stage: 'notify', key: r.id })
  }
  const tick = (n = 0, deliver = notify) => worker(api, deliver, { ...opts, now: () => opts.now() + n * day })()
  async function retry() {
    const [r] = await daily.runs()
    assert.equal(r.state, 'failed')
    await daily.save(retryRun(r))
  }
  return { api, daily, p, row, calls, tick, errors, history, saved, retry, notify }
}

test('时区、周几、首次开启、结束日、夏令时跳时和重复小时使用当地日历', () => {
  const { p } = fixture({ days: [1], end: '2026-12-21' })
  assert.equal(due(p, epoch), undefined)
  assert.equal(due(p, at('2026-12-21T00:00')), '2026-12-21')
  assert.equal(due(p, epoch + day), undefined)
  assert.equal(due({ ...p, time: '07:00' }, epoch), undefined)
  const ny = { ...p, zone: 'America/New_York', days: [0], since: 1, time: '01:30' }
  assert.equal(due(ny, at('2026-11-01T05:30')), due(ny, at('2026-11-01T06:30')))
  assert.equal(due({ ...ny, time: '02:30' }, at('2026-03-08T07:00')), '2026-03-08')
  assert.equal(localTime('Asia/Shanghai', at('2026-12-21T16:01')).time, '00:01')
})

test('拒绝无效日期、时区、空排期、无可变项、未知文案模式和越界额度', () => {
  for (
    const invalid of [
      { end: '2026-12-32' },
      { time: '24:00' },
      { zone: 'not-a-zone' },
      { days: [] },
      { locks: Object.keys(start().fields) },
      { caption: 'share' },
      { limit: 0 },
      { limit: 500 },
    ]
  ) assert.throws(() => fixture(invalid))
  const { p } = fixture()
  assert.throws(() => runKey(newRun(p, '../../other')))
  assert.throws(() => planKey({ ...p, source: 'not-a-work' }))
})

test('多个扫描同时到期只生成一次，固定原作和 Skill，锁定项生效，近期记忆与月上限生效', async () => {
  const f = fixture({ limit: 2 })
  await Promise.all([f.tick(), f.tick(), f.tick()])
  assert.deepEqual(f.errors, [])
  assert.equal(f.saved.size, 1)
  assert.equal([...f.saved.values()][0].recipe.fields.style.zh, f.row.recipe.fields.style.zh)
  const [r] = await f.daily.runs()
  assert.equal(r.state, 'done')
  assert.equal(r.calls.render.usage.total_tokens, 90)
  assert.equal(r.caption, '茶杯冒出一朵云。')
  await f.tick()
  await f.tick(3)
  assert.match(f.calls.filter((c) => c.stage === 'vary')[1].messages[0].text, /茶杯里的白雾/)
  await f.tick(4)
  assert.equal(f.saved.size, 2)
  assert(atLimit(f.p, await f.daily.runs(), '2026-12-28'))
  assert.equal(atLimit(f.p, await f.daily.runs(), '2027-01-01'), false)
  assert.equal(new Set(f.calls.map((c) => c.key)).size, 8)
})

test('只重试失败步骤，已写入的原图、文案不重复生成，通知关闭尊重用户选择', async () => {
  const f = fixture()
  const invoke = f.api.invoke
  f.api.invoke = async (...args) => args[2] === 'caption' ? 'bad' : invoke(...args)
  await f.tick()
  assert.equal(f.saved.size, 1)
  f.api.invoke = invoke
  await f.retry()
  await f.tick(0, async () => {
    throw Error('offline')
  })
  assert.equal((await f.daily.runs())[0].step, 'notify')
  await f.retry()
  await f.tick(0, async () => {
    throw Error('NOTIFY_DISABLED')
  })
  assert.equal((await f.daily.runs())[0].delivery, 'disabled')
  assert.deepEqual(f.calls.map((c) => c.stage), ['vary', 'image', 'caption'])
})

test('原图已提交而保存响应丢失，重启后按作品 ID 核对并继续', async () => {
  const f = fixture({ caption: 'off', notify: false })
  const write = f.api.remote.write
  f.api.remote.write = async (...args) => {
    await write(...args)
    throw Error('连接中断')
  }
  await f.tick()
  await f.retry()
  await f.tick()
  assert.equal((await f.daily.runs())[0].state, 'done')
  assert.deepEqual(f.calls.map((c) => c.stage), ['vary', 'image'])
})

test('暂停中不开始下一次付费调用，恢复后继续，连续失败自动暂停', async () => {
  const f = fixture()
  const invoke = f.api.invoke
  f.api.invoke = async (...args) => {
    await f.daily.save({ ...f.p, status: 'paused' })
    return invoke(...args)
  }
  await f.tick()
  await f.tick()
  assert.equal(f.saved.size, 0)
  assert.equal((await f.daily.runs())[0].state, 'queued')
  await f.daily.save({ ...f.p, status: 'active' })
  f.api.invoke = invoke
  await f.tick()
  assert.equal(f.saved.size, 1)
  f.api.invoke = async () => {
    throw Error('没有可用的模型')
  }
  for (const n of [1, 2, 3, 4]) await f.tick(n)
  assert.equal(f.p.status, 'paused')
  assert.equal(f.history.size, 4)
})

test('立即运行占用当天名额，发送后断线只查已有生图回执', async () => {
  const f = fixture()
  await f.daily.save(newRun(f.p, '2026-12-21'))
  const paint = f.api.paint
  f.api.paint = async (...args) => {
    await paint(...args)
    throw Error('中断')
  }
  await f.tick()
  await f.retry()
  f.api.paint = paint
  await f.tick()
  await f.tick()
  assert.equal(f.calls.filter((c) => c.stage === 'image').length, 1)
  assert.equal((await f.daily.runs())[0].state, 'done')
})
test('恢复时不补跑错过的创作日，也不能通过手动入队越过月上限', async () => {
  const f = fixture({ limit: 1 })
  await f.daily.save(newRun(f.p, '2026-12-21'))
  await f.tick(1)
  const [missed] = await f.daily.runs()
  assert.equal(missed.state, 'failed')
  assert.equal(canRetry(f.p, missed, '2026-12-22'), false)
  assert.equal(f.calls.length, 0)
  await f.tick(1)
  await f.daily.save(newRun(f.p, '2026-12-23'))
  await f.tick(2)
  assert.equal(f.saved.size, 1)
  assert.match((await f.daily.runs())[0].error, /上限/)
})

test('文本请求结果未知时复用幂等键，模型返回无效内容后允许手动发起新请求', async () => {
  const f = fixture()
  f.api.invoke = async () => {
    throw Error('服务暂时离线')
  }
  await f.tick()
  const [lost] = await f.daily.runs()
  assert.equal(canRetry(f.p, lost, lost.day), true)
  assert.equal(retryRun(lost).varyKey, lost.varyKey)
  await f.retry()
  f.api.invoke = async () => '{'
  await f.tick()
  const [bad] = await f.daily.runs()
  assert.equal(bad.terminal, true)
  assert.notEqual(retryRun(bad).varyKey, bad.varyKey)
})
