import test from 'node:test'
import assert from 'node:assert/strict'
import {
  atLimit,
  canChangeModel,
  canRetry,
  createPlan,
  due,
  localTime,
  meteredCalls,
  newRun,
  paintChoice,
  planKey,
  retryRun,
  runKey,
  timeline,
} from '../web/daily.js'
import { publisher } from '../web/station.js'
import { initial } from '../web/preferences.js'
import { start } from '../web/recipe.js'
import { modelError } from '../web/aicc.js'
import { outputs } from '../web/daily-review.js'
import { notice, worker } from '../service/runner.js'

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
    plan: async (current) => {
      planKey(current)
      return structuredClone(p)
    },
    runs: async () => structuredClone([...history.values()].sort((a, b) => b.day.localeCompare(a.day))),
    source: async () => row,
    entry: async (id) => saved.get(id),
    save: async (v) => {
      const def = v.schema.startsWith('flux.plan.')
      if (def) planKey(v)
      else runKey(v)
      const prev = def ? p : history.get(v.day)
      if (prev?.rev?.version !== v.rev?.version) throw Object.assign(Error(), { code: 'precondition_failed' })
      const after = structuredClone({ ...v, rev: ref(++version) })
      if (def) {
        for (const k of Object.keys(p)) delete p[k]
        Object.assign(p, after)
      } else history.set(v.day, after)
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
      archivePicture: async () => 'Pictures/test.webp',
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
    const payload = notice(p, r, 'alice', 'test.example')
    calls.push({ stage: r.state === 'failed' ? 'failure' : 'notify', key: payload.idempotency_key, payload })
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
      { audience: 'all' },
      { audience: 'friends', caption: 'off' },
      { captionNotes: '诗'.repeat(241) },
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
  assert.deepEqual(f.calls.map((c) => c.stage), ['vary', 'image', 'failure', 'caption'])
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
  assert.deepEqual(f.calls.map((c) => c.stage), ['failure'])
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

function rejectImage(f) {
  const paint = f.api.paint
  f.api.paint = async (batch, item, report, save) => {
    item.sent = true
    item.taskId = 'first-render'
    report({ taskId: item.taskId, actual: 'original@camera' })
    await save()
    throw Object.assign(Error('生成失败（provider_error）'), {
      terminal: true,
      diagnostic: { code: 'provider_error', message: 'HTTP request timed out after 600s', retriable: true },
    })
  }
  return paint
}

test('记录每一步的起止时间和错误，先持久化失败再通知，重启无重复推送', async () => {
  const f = fixture()
  rejectImage(f)
  let clock = epoch + 3600000
  const tick = worker(f.api, async (p, r) => {
    const stored = (await f.daily.runs())[0]
    assert.equal(stored.state, 'failed')
    assert.equal(stored.timeline.at(-1).notice, 'pending')
    await f.notify(p, r)
  }, { now: () => clock += 500 })
  await tick()
  const [r] = await f.daily.runs()
  assert.equal(r.schema, 'flux.run.v3')
  assert.deepEqual(r.timeline.map((e) => e.step), ['source', 'vary', 'render'])
  assert(r.timeline.every((e) => e.end > e.start))
  assert.equal(r.timeline.at(-1).diagnostic.code, 'provider_error')
  assert.equal(r.timeline.at(-1).notice, 'sent')
  const first = f.calls.at(-1)
  assert.equal(first.stage, 'failure')
  assert.match(first.payload.prompt.message, /生成图片失败.*衍生配方/)
  assert(!JSON.stringify(first.payload).includes('600s'))
  assert.equal(first.payload.to_user, 'alice')
  assert.equal(first.payload.source.link, 'https://flux.test.example/?daily=' + r.image.id)
  assert.notEqual(first.key, notice(f.p, { ...r, state: 'done' }, 'alice', 'test.example').idempotency_key)
  await f.tick()
  assert.equal(f.calls.filter((c) => c.stage === 'failure').length, 1)
  await f.daily.save({ ...r, timeline: r.timeline.map((e) => e.notice ? { ...e, notice: 'pending' } : e) })
  await f.tick()
  assert.equal(f.calls.at(-1).key, first.key)
  assert.equal(f.calls.filter((c) => c.stage === 'vary').length, 1)
})

test('失败通知遵守静默计划和系统开关，投递异常保留原始错误，不递归通知', async () => {
  for (const expected of ['disabled', 'failed', undefined]) {
    const f = fixture({ notify: !!expected })
    rejectImage(f)
    let count = 0
    await f.tick(0, async () => {
      count++
      throw Error(expected === 'disabled' ? 'NOTIFY_DISABLED' : 'offline')
    })
    await f.tick()
    const [r] = await f.daily.runs()
    assert.equal(count, expected ? 1 : 0)
    assert.equal(r.timeline.at(-1).notice, expected)
    assert.equal(r.step, 'render')
    assert.match(r.error, /provider_error/)
    assert.equal(r.timeline.at(-1).diagnostic.retriable, true)
    assert.equal(f.calls.filter((c) => c.stage === 'failure').length, 0)
  }
})

test('换模型只重试生图，保留 Skill、提示词和失败历史，不修改明日计划', async () => {
  const f = fixture()
  const paint = rejectImage(f)
  await f.tick()
  const [r] = await f.daily.runs()
  const original = structuredClone(f.p.choices)
  assert(canChangeModel(r))
  assert.throws(() => retryRun(r, epoch, 'bogus'))
  const retry = retryRun(r, epoch, 'new@local')
  assert.equal(retry.image.prompt, r.image.prompt)
  assert.notEqual(retry.image.key, r.image.key)
  assert.equal(retry.image.id, r.image.id)
  assert.equal(r.image.taskId, 'first-render')
  assert(!retry.calls.render)
  assert.throws(
    () => paintChoice({ choices: { paint: { ...initial(), policy: { local_only: true } } } }, retry),
    /本地/,
  )
  await f.daily.save(retry)
  const models = []
  f.api.paint = async (batch, item, report, save) => {
    models.push(batch.choice.model)
    assert.equal(batch.choice.skill.name, '小诗')
    if (models.length === 1) assert.equal(item.prompt, r.image.prompt)
    report({ taskId: 'success-render', actual: batch.choice.model || 'default@local' })
    return paint(batch, item, report, save)
  }
  await f.tick()
  const [done] = await f.daily.runs()
  assert.equal(done.state, 'done')
  assert.deepEqual(done.timeline.filter((e) => e.step === 'render').map((e) => e.state), ['failed', 'done'])
  assert.equal(meteredCalls(done).length, 4)
  assert.deepEqual(f.p.choices, original)
  assert.equal(f.calls.filter((c) => c.stage === 'vary').length, 1)
  assert.equal(done.delivery, 'sent')
  assert.equal(done.captions.length, 3)
  assert.equal(done.captions[0], done.caption)
  await f.tick(1)
  assert.deepEqual(models, ['new@local', undefined])
})

test('旧版失败记录可复制中间结果并升级重试，拒绝给未确认的请求换模型', async () => {
  const f = fixture()
  rejectImage(f)
  await f.tick()
  const [r] = await f.daily.runs()
  const old = structuredClone(r)
  for (const k of ['timeline', 'config', 'negative', 'aspect', 'paintStage']) delete old[k]
  old.schema = 'flux.run.v1'
  assert.equal(runKey(old), runKey(r))
  assert.equal(timeline(old).at(-1).start, undefined)
  const entries = Object.fromEntries(outputs(f.p, old, f.row.recipe).map((x) => [x.label, x.text]))
  assert.equal(entries.生图提示词, r.image.prompt)
  assert.equal(entries['不含 Skill 的提示词'], r.image.positive)
  assert.match(entries.衍生指令, /补充光色/)
  assert.match(entries.衍生配方, /茶杯里的白雾/)
  assert.equal(entries.负面提示词, r.negative)
  assert.deepEqual(JSON.parse(entries['配方 JSON']).fields, r.fields)
  const next = retryRun(old, epoch, 'alt@local')
  assert.equal(next.schema, 'flux.run.v2')
  assert.equal(next.timeline.at(-1).call.taskId, 'first-render')
  assert.equal(old.schema, 'flux.run.v1')
  const unknown = { ...old, terminal: false }
  assert(!canChangeModel(unknown))
  assert(!canChangeModel({ ...old, image: { ...old.image, output: { resource: {} } } }))
  assert.throws(() => retryRun(unknown, epoch, 'alt@local'))
  assert.equal(retryRun(unknown).image.key, r.image.key)
  assert.throws(() => runKey({ ...next, schema: 'flux.run.v3' }))
  assert.throws(() => runKey({ ...next, timeline: [{}] }))
})

test('模型诊断只保留有限字段，去除凭据、地址与请求内容', () => {
  const details = { http_status: 504, request_id: 'aicc-1234', prompt: 'secret', api_key: 'secret' }
  const err = modelError({
    code: 'provider_error',
    message: 'timeout at https://foo.test/x?key=secret Authorization: Bearer secret',
    detail: { details, retriable: true },
  })
  assert.deepEqual(err, {
    code: 'provider_error',
    message: 'timeout at [已隐藏]',
    requestId: 'aicc-1234',
    http: 504,
    retriable: true,
  })
  for (
    const message of [
      'API_KEY: secret',
      'Bearer secret',
      'failed {"content":"secret"}',
      'sk-secret',
      'Cookie: secret',
      'Prompt: secret',
      'first line\nsecret',
    ]
  ) {
    assert(!JSON.stringify(modelError({ message })).includes('secret'))
  }
})

function edit(f, changes, read = () => f.p.choices.vary) {
  return createPlan(f.row, { ...f.p, ...changes }, read, epoch + 3600000, f.p)
}

test('同一计划修改排期不补发过去的时刻，保留并发版本和次数，禁止更换来源或编辑终止计划', async () => {
  const f = fixture({ limit: 1 })
  const earlier = edit(f, { time: '07:00' })
  assert.equal(due(earlier, epoch + 3600000), undefined)
  assert.equal(earlier.id, f.p.id)
  assert.equal(earlier.work, f.p.work)
  assert.deepEqual(earlier.rev, f.p.rev)
  assert.equal(edit(f, { theme: '新题' }).since, f.p.since)
  await f.tick()
  const [old] = await f.daily.runs()
  await f.daily.save(edit(f, { time: '09:00', theme: '水彩速写' }))
  await assert.rejects(f.daily.save(earlier), { code: 'precondition_failed' })
  await f.tick(1)
  assert.deepEqual(await f.daily.runs(), [old])
  assert.throws(() => edit(f, { name: '新名字' }))
  assert.throws(() => createPlan({ ...f.row, rev: ref(8) }, f.p, initial, epoch, f.p))
  await f.daily.save({ ...f.p, status: 'ended' })
  assert.throws(() => edit(f, { time: '10:00' }))
})

test('新授权不适用于旧任务，队列沿用原主题、Skill 和不写文案选项', async () => {
  const f = fixture({ caption: 'off' })
  await f.daily.save(newRun(f.p, '2026-12-21'))
  await f.daily.save(edit(f, { theme: '新主题', caption: 'prompt', audience: 'public' }, initial))
  await f.tick()
  const [done] = await f.daily.runs()
  assert.deepEqual(f.errors, [])
  assert.equal(done.state, 'done')
  assert.match(done.instruction, /新的动作/)
  assert.equal(done.config.choices.paint.skill.name, '小诗')
  assert.equal(done.config.grant, undefined)
  assert.deepEqual(f.calls.map((x) => x.stage), ['vary', 'image', 'notify'])
})

test('旧版计划编辑两次后重试旧记录，不使用新版的模型、Skill 或自动发布', async () => {
  const f = fixture()
  f.p.schema = 'flux.plan.v1'
  delete f.p.audience
  delete f.p.captionNotes
  const old = newRun(f.p, '2026-12-21')
  old.schema = 'flux.run.v2'
  delete old.config
  await f.daily.save({ ...old, state: 'failed' })
  await f.daily.save(edit(f, { audience: 'public', theme: '第一次' }, initial))
  await f.daily.save(edit(f, { theme: '第二次' }, initial))
  await f.retry()
  await f.tick()
  const [r] = await f.daily.runs()
  assert.equal(r.state, 'done')
  assert.equal(r.config.schema, 'flux.plan.v1')
  assert.equal(r.config.choices.paint.skill.name, '小诗')
  assert.equal(r.config.theme, '新的动作')
  assert(!r.publication)
})

test('文案不合法不发帖，发布失败只重试发布，通知失败不重复发布', async () => {
  const f = fixture({ audience: 'friends', captionNotes: '以猫的口吻写' })
  const invoke = f.api.invoke
  let posts = 0
  f.api.publish = async (row, r, audience, active) => {
    assert(await active())
    assert.equal(r.work, row.rev.obj_id)
    assert.equal(audience, 'friends')
    assert.equal(r.caption, '茶杯冒出一朵云。')
    assert.match(r.captionInstruction, /以猫的口吻写/)
    if (++posts === 1) throw Error('暂时不能发布')
    return { key: 'flux-' + r.id, entry: 'one' }
  }
  f.api.invoke = async (...args) => args[2] === 'caption' ? 'invalid' : invoke(...args)
  await f.tick()
  assert.equal(posts, 0)
  assert.equal((await f.daily.runs())[0].step, 'caption')
  f.api.invoke = invoke
  await f.retry()
  await f.tick()
  const [failure] = await f.daily.runs()
  assert.equal(failure.state, 'failed')
  assert.equal(failure.step, 'publish')
  assert.equal(failure.timeline.at(-1).notice, 'sent')
  await f.retry()
  await f.tick(0, async () => {
    throw Error('推送失败')
  })
  await f.retry()
  await f.tick()
  const [done] = await f.daily.runs()
  assert.equal(posts, 2)
  assert.equal(done.publication.entry, 'one')
  assert.equal(done.state, 'done')
  assert.equal(f.saved.size, 1)
  assert.equal(f.calls.filter((x) => x.stage === 'caption').length, 1)
  assert.match(f.calls.at(-1).payload.prompt.message, /发布到 HomeStation/)
})

test('发布前撤销授权再开启，不发送旧任务，整理目录失败不丢原件和文案', async () => {
  const f = fixture({ audience: 'friends' })
  f.api.remote.archivePicture = async () => {
    throw Error('目录冲突')
  }
  let prepares = 0
  f.api.publish = async (row, r, scope, active) => {
    prepares++
    await f.daily.save(edit(f, { audience: 'manual' }))
    await f.daily.save(edit(f, { audience: 'friends' }))
    assert(!await active())
    return null
  }
  await f.tick()
  await f.tick()
  const [r] = await f.daily.runs()
  assert.equal(r.state, 'done')
  assert.equal(prepares, 1)
  assert(r.work && r.caption && r.archiveError && r.publishSkipped)
  assert(!r.publication)
  assert.notEqual(r.config.grant, f.p.grant)
})

test('发布前核对本人、发布协议、原图和范围，发帖响应丢失后查询同一回执', async () => {
  const f = fixture({ audience: 'followers' })
  const r = newRun(f.p, '2026-12-21')
  r.caption = '测试的图文'
  const calls = []
  const viewer = { user: 'other' }
  const file = { obj_id: 'cyfile:' + 'a'.repeat(64), mime: 'image/png', size: 125 }
  const row = { file, picture: { mime: file.mime } }
  const rpc = {
    async call(method, params) {
      calls.push(method)
      if (method === 'portal.home') return { viewer }
      if (method === 'object.register') return { objId: file.obj_id, object: file }
      if (method === 'publish.create') throw Error('timeout')
      if (method === 'publish.task') return { stage: 'published', key: params.key, entry: 'once' }
      throw Error('unexpected')
    },
  }
  const { publish } = publisher({ getServiceRpcClient: () => rpc }, {
    author: { user: 'alice' },
    verifyPicture: async () => {},
  }, async () => {})
  const send = () => publish(row, r, 'followers', async () => true)
  await assert.rejects(send(), /身份/)
  viewer.user = 'alice'
  await assert.rejects(send(), /协议/)
  viewer.terms = { version: 1 }
  await assert.rejects(() => publish(row, r, 'unknown', async () => true))
  await assert.rejects(() => publish(row, { ...r, caption: ' ' }, 'public', async () => true))
  assert(!calls.includes('object.register'))
  assert.equal(await publish(row, r, 'followers', async () => false), null)
  assert(!calls.includes('publish.create'))
  assert.deepEqual(await send(), { key: 'flux-' + r.id, entry: 'once' })
  assert.deepEqual(calls.slice(-3), ['object.register', 'publish.create', 'publish.task'])
})
