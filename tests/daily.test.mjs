import test from 'node:test'
import assert from 'node:assert/strict'
import {
  atLimit,
  canChangeModel,
  canRetry,
  createPlan,
  dailyStore,
  dailyTarget,
  due,
  localTime,
  meteredCalls,
  newRun,
  nextChapterTime,
  paintChoice,
  pickRoute,
  planKey,
  retryRun,
  runKey,
  timeline,
} from '../web/daily.js'
import { readVote } from '../web/serial.js'
import { publisher } from '../web/station.js'
import { initial } from '../web/preferences.js'
import { start } from '../web/recipe.js'
import { aicc, modelError } from '../web/aicc.js'
import { readFile } from 'node:fs/promises'
import { cardSize, drawLetters, typeset } from '../web/card.js'
import { checkLettering, fullPoem, poemCard, selectionTask } from '../web/daily-poem.js'
import { poems, rotation } from '../web/poems.js'
import { defaultPoetry } from '../web/scenes.js'
import { outputs } from '../web/daily-review.js'
import { notice, worker } from '../service/runner.js'

const origin = 'jobj:' + 'a'.repeat(64)
const ref = (version) => ({ version, obj_id: 'jobj:' + String(version).padStart(64, '0') })
const epoch = Date.parse('2026-12-20T23:30:00Z')
const at = (iso) => Date.parse(iso + 'Z')
const day = 86400000

function fixture(patch = {}) {
  const row = patch.poetry ? {
    id: 'scene-' + crypto.randomUUID(), kind: 'scene', name: '江南', photo: '',
    template: defaultPoetry(start()), rev: { version: 1, obj_id: origin },
  } : {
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
      archiveMedia: async () => 'Pictures/test.webp',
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
      if (stage === 'vary' || stage === 'idea') {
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
    const payload = notice(p, r, 'alice')
    calls.push({ stage: r.state === 'failed' ? 'failure' : 'notify', key: payload.idempotency_key, payload })
    return { notify_id: r.id, kind: payload.kind }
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
  assert.equal(first.payload.source.link, '/app/flux.lurenpluto.bns.did?daily=' + r.image.id)
  assert.notEqual(first.key, notice(f.p, { ...r, state: 'done' }, 'alice').idempotency_key)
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
  f.api.remote.archiveMedia = async () => {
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

const moon = {
  layout: 'moon', ratio: '3:4', signature: '听雨斋题', dated: true,
  seal: '诗中有画', sealStyle: 'red', shape: 'square', placement: 'signed',
}
test('随包字体覆盖整个诗词库和中文日期，缺字阻止无人值守题字，关闭印章时忽略印文', async () => {
  const coverage = await readFile(new URL('../service/fonts/coverage.bin', import.meta.url))
  for (const poem of poems) checkLettering(coverage, moon, poem)
  checkLettering(coverage, { ...moon, signature: '二〇二六年十二月三十一日', seal: '🌙', sealStyle: 'off' })
  assert.throws(() => checkLettering(coverage, { ...moon, seal: '🌙' }), /缺少/)
})

test('横竖排与三种印位共用排版，署名随款、左右角和关闭印章互斥', () => {
  for (const layout of ['scroll', 'moon', 'album', 'full']) {
    for (const placement of ['left', 'right', 'signed']) {
      for (const sealStyle of ['white', 'red', 'off']) {
        const card = poemCard(poems[1], '2026-12-27', { ...moon, layout, placement, sealStyle })
        const [w, h] = cardSize(card)
        const stamps = []
        drawLetters(card, typeset(card), () => {}, () => {}, (...args) => stamps.push(args))
        assert.equal(stamps.length, sealStyle === 'off' ? 0 : 1)
        for (const [x, y, d] of stamps) {
          assert(d > 0 && x > d / 2 && x < w - d / 2 && y > d / 2 && y < h - d / 2)
          if (placement === 'left') assert(x < w * .1 && y > h * .9)
          if (placement === 'right') assert(x > w * .9 && y > h * .9)
        }
      }
    }
  }
})

const dailyPoetry = (selection = 'rotate', card = null) => ({ selection, card, inputs: {} })

test('按日期选诗，每首只画一次，再轮换。重启保留当天的原文与通知，原画只占一个名额', async () => {
  const f = fixture({ poetry: dailyPoetry(), limit: 1 })
  let day = '2026-09-01'
  const runs = []
  for (let i = 0; i < rotation.length + 1; i++) {
    const poem = selectionTask(f.p, day, runs).read()
    assert(!runs.slice(0, rotation.length - 1).some((old) => old.poem.id === poem.id))
    runs.unshift({ day, poem, work: origin })
    day = new Date(Date.parse(day) + 3 * 86400000).toISOString().slice(0, 10)
  }
  await f.tick()
  await f.tick()
  await f.tick(1)
  const [r] = await f.daily.runs()
  assert.equal(r.state, 'done', r.error)
  assert.equal(r.schema, 'flux.run.v6')
  assert.equal(r.config.schema, 'flux.plan.v5')
  assert.deepEqual(f.calls.map((c) => c.stage), ['idea', 'image', 'notify'])
  assert.equal(r.fields.story.zh, r.poem.text)
  assert.equal(r.fields.style.zh, f.row.template.rules.style.text)
  assert(f.calls.at(-1).payload.prompt.message.includes(fullPoem(r.poem)))
  assert.throws(() => runKey({ ...r, caption: '不要改写原诗' }), /不符/)
  assert.throws(() => runKey({ ...r, schema: 'flux.run.v3' }), /版本/)
})

test('旧版诗画计划直接应景，开关跟随快照，切换后自动发布需重新授权', () => {
  const f = fixture({ poetry: dailyPoetry(), audience: 'friends' })
  const old = { ...f.p, schema: 'flux.plan.v4', poetry: { ...f.p.poetry } }
  delete old.poetry.seasonal
  assert.equal(planKey(old), planKey(f.p))
  const run = newRun(old, '2027-02-06')
  assert.equal(run.schema, 'flux.run.v5')
  assert.equal(runKey(run), 'daily/poetry/runs/' + old.id + '/2027-02-06')
  assert.equal(selectionTask(old, run.day, []).read().id, 'yuanri')
  const revised = edit({ ...f, p: old }, { time: '09:10' })
  assert.equal(revised.schema, 'flux.plan.v5')
  assert.equal(revised.poetry.seasonal, true)
  assert.equal(revised.grant, old.grant)
  const off = edit(f, { poetry: { ...f.p.poetry, seasonal: false } })
  assert.notEqual(off.grant, f.p.grant)
  assert.equal(runKey(newRun(off, run.day)), runKey(run))
  assert.throws(() => planKey({ ...revised, poetry: old.poetry }), /诗画/)
  assert.throws(() => runKey({ ...run, schema: 'flux.run.v6' }), /诗画/)
})

test('节令跟随计划所在时区，按星期和额度执行，通知保留节令与全诗', async () => {
  const day = '2027-08-08'
  const f = fixture({ poetry: dailyPoetry(), time: '00:10', days: [0], limit: 1 })
  const scheduled = (iso) => worker(f.api, f.notify, { now: () => Date.parse(iso) })()
  await scheduled('2027-08-07T16:09Z')
  assert.equal(f.calls.length, 0)
  await scheduled('2027-08-07T16:10Z')
  await scheduled('2027-08-07T16:11Z')
  await scheduled('2027-08-22T16:10Z')
  const [r] = await f.daily.runs()
  assert.equal(r.day, day)
  assert.equal(r.state, 'done', r.error)
  assert.equal(r.poem.id, 's082')
  assert.equal(r.fields.story.zh, r.poem.text)
  assert.equal(r.caption, fullPoem(r.poem))
  assert.deepEqual(f.calls.map((v) => v.stage), ['idea', 'image', 'notify'])
  const prompt = f.calls.at(-1).payload.prompt
  assert.match(prompt.title, /七夕 · 立秋/)
  assert(prompt.message.includes(r.caption))
})

test('库内选诗只接受当期候选，日期取创作日，调整署名重新确认分享，调整时间保留原授权', () => {
  const f = fixture({ poetry: dailyPoetry('pick', moon), audience: 'friends' })
  const { p } = f
  const pick = selectionTask(p, '2026-12-31', [{ day: '2026-12-30', work: origin, poem: poems[0] }])
  const ids = pick.format.json_schema.schema.properties.picks.items.properties.id.enum
  assert.equal(ids.length, 24)
  assert(!ids.includes(poems[0].id))
  const data = (x) => JSON.stringify({ picks: [{ id: x.id, reason: '霜叶', text: '伪造原文' }] })
  assert.throws(() => pick.read(data(poems[0])), /候选/)
  const retried = selectionTask(p, '2026-12-31', [], pick.text)
  assert.deepEqual(retried.format, pick.format)
  const selected = poems.find((v) => v.id === ids[0])
  assert.equal(pick.read(data(selected)).text, selected.text)
  const saved = '诗画选编\njiangxue 江雪 唐 · 柳宗元 冬雪 山水 独处 千山鸟飞绝，万径人踪灭。孤舟蓑笠翁，独钓寒江雪。'
  const resumed = selectionTask(p, '2026-12-31', [], saved)
  assert.deepEqual(resumed.format.json_schema.schema.properties.picks.items.properties.id.enum, ['jiangxue'])
  assert.equal(resumed.read(data(poems[1])).text, poems[1].text)
  assert.throws(() => resumed.read(data(poems[0])), /候选/)
  assert.equal(poemCard(poems[0], '2026-10-10', moon).date, '二〇二六年十月十日')
  assert.equal(poemCard(poems[0], '2026-12-31', moon).date, '二〇二六年十二月三十一日')
  const reorder = Object.fromEntries(Object.entries(moon).reverse())
  assert.equal(edit(f, { time: '13:25', poetry: dailyPoetry('pick', reorder) }).grant, p.grant)
  assert.notEqual(edit(f, { poetry: dailyPoetry('pick', { ...moon, signature: '甲' }) }).grant, p.grant)
  assert.notEqual(edit(f, { theme: '晚秋' }).grant, p.grant)
  assert.throws(() => edit(f, { poetry: dailyPoetry('pick', { ...moon, seal: '五字太长了' }) }), /排版/)
  assert.throws(() => edit(f, { poetry: dailyPoetry('unknown') }), /诗画/)
  assert.throws(() => edit(f, { poetry: dailyPoetry('pick'), serial: { cast: '' } }), /诗画/)
})

test('系统、策略组和指定模型分别检查联网能力，拒绝未启用或被显式禁用的路由', async () => {
  const client = {
    listModels: async () => ({ models: [{ exact_model: 'poet@demo', api_types: ['llm'], capabilities: {} }] }),
    routeResolve: async () => ({ selected_exact_model: 'poet@demo' }),
  }
  const api = aicc({ getAiccClient: () => client }, 'app', 'alice', async () => {})
  const model = { mode: 'model', model: 'poet@demo', policy: {} }
  await assert.rejects(api.preview('search', initial()), /联网搜索/)
  await assert.rejects(api.preview('search', model), /指定模型/)
  client.listModels = async () => ({ models: [{ exact_model: 'poet@demo', api_types: ['llm'], capabilities: { web_search: true } }] })
  assert.equal((await api.preview('search', model)).routing.web_search, true)
  const group = { mode: 'group', group: { id: 'research', name: '联网', version: 1 }, policy: {} }
  client.listRoutingGroups = async () => ({ groups: [{ group_id: 'research', name: '联网', version: 1 }] })
  const route = { selected_exact_model: 'poet@demo', enabled_capabilities: ['web_search'] }
  client.routeResolve = async () => ({ ...route, disabled_capabilities: ['web_search'] })
  await assert.rejects(api.preview('search', group), /联网搜索/)
  client.routeResolve = async () => route
  const { routing } = await api.preview('search', group)
  assert.equal(routing.route_group, 'research')
  assert.equal(routing.logical_model, 'llm.research')
  assert.equal(routing.requirements.web_search, true)
  assert.equal((await api.preview('pick', initial())).routing.disable.web_search, true)
})

test('联网寻诗需出处和全诗，失败不生图，重试只重做未完成的步骤', async () => {
  const f = fixture({ poetry: dailyPoetry('search') })
  const poem = { ...poems[1], url: 'https://example.org/item', reason: '雪夜' }
  const read = selectionTask(f.p, '2026-12-25', []).read
  for (const url of ['', 'http://example.org/test', 'https://example.org/', 'https://user@example.org/x']) {
    assert.throws(() => read(JSON.stringify({ ...poem, url })), /出处/)
  }
  assert.throws(() => read(JSON.stringify({ ...poem, text: poem.text + '……' })), /诗文/)
  assert.throws(() => selectionTask(f.p, '2026-12-25', [{ poem, day: '2026-12-22', work: origin }]).read(JSON.stringify(poem)), /近期/)
  const invoke = f.api.invoke
  let searches = 0, ideas = 0
  f.api.invoke = async (...args) => {
    const value = await invoke(...args)
    if (args[2] === 'search') return JSON.stringify(++searches === 1 ? { ...poem, url: '' } : poem)
    return ++ideas === 1 ? '{}' : value
  }
  await f.tick()
  const [bad] = await f.daily.runs()
  assert.equal(bad.step, 'pick')
  assert(!bad.image.sent && !bad.poem)
  await f.retry()
  await f.tick()
  const [chosen] = await f.daily.runs()
  assert.notEqual(chosen.pickKey, bad.pickKey)
  assert.equal(chosen.step, 'interpret')
  assert.equal(chosen.poem.text, poem.text)
  assert(outputs(f.p, chosen).some((part) => part.text === poem.url))
  assert(!chosen.image.sent)
  await f.retry()
  await f.tick()
  const [r] = await f.daily.runs()
  assert.equal(r.state, 'done', r.error)
  assert.notEqual(chosen.varyKey, r.varyKey)
  assert.equal(chosen.pickKey, r.pickKey)
  assert.equal(searches, 2)
  assert.equal(r.caption, fullPoem(poem))
})

test('题字失败保留原画，重试复用选诗、原画和排版快照，只发布确认的诗卡', async () => {
  const f = fixture({ poetry: dailyPoetry('rotate', moon), audience: 'followers' })
  const { remote } = f.api
  const published = []
  const file = { obj_id: 'cyfile:' + 'c'.repeat(64) }
  remote.original = async () => new Blob(['原画'])
  remote.prepare = async (row) => ref(row.card ? 501 : 500)
  remote.write = async (row, rev) => { f.saved.set(row.id, { ...row, rev, file }) }
  f.api.checkImprint = async () => {}
  f.api.imprint = async () => { throw Error('暂时无法排版') }
  f.api.publish = async (row, r) => {
    published.push(row)
    return { entry: 'poetry', key: 'flux-' + r.id }
  }
  await f.tick()
  const [bad] = await f.daily.runs()
  assert.equal(bad.step, 'typeset')
  assert(bad.work && !bad.card.work)
  assert.deepEqual(published, [])
  await f.daily.save(edit(f, { time: '08:05' }))
  f.api.imprint = async () => ({ original: new Blob(['诗卡']), width: 1620, height: 2160 })
  await f.retry()
  await f.tick()
  const [r] = await f.daily.runs()
  assert.equal(r.state, 'done', r.error)
  assert.equal(r.card.work, ref(501).obj_id)
  assert.equal(published.length, 1)
  assert.equal(published[0].id, r.card.id)
  assert.equal(published[0].parent, r.work)
  assert.equal(published[0].card.text, r.poem.text)
  assert.deepEqual(f.calls.map((v) => v.stage), ['idea', 'image', 'failure', 'notify'])
})

const chapter = {
  title: '星光茶杯',
  body: '小猫在杯底发现了一张会发光的地图。',
  cast: 'Milo 是戴红围巾的橘猫，Luna 是一只蓝眼白猫。',
  memory: '云鲸把星图留在了杯底，尚未找到风车。',
  options: ['跟着云鲸去风车', '带着星图潜进深海'],
}

function serialized(values = {}) {
  const f = fixture({ serial: { cast: '' }, ...values })
  const invoke = f.api.invoke
  f.api.invoke = async (...args) => {
    const answer = await invoke(...args)
    if (args[2] === 'vary') return JSON.stringify({ ...JSON.parse(answer), episode: chapter })
    return answer
  }
  return f
}

test('故事开篇一次完成正文、设定、两条走向与配方，消息中心的选择进入次日衍生', async () => {
  const f = serialized()
  await f.tick()
  const [first] = await f.daily.runs()
  assert.equal(first.state, 'done', first.error)
  assert.equal(first.schema, 'flux.run.v4')
  assert.equal(first.config.schema, 'flux.plan.v3')
  assert.equal(first.episode.number, 1)
  assert.equal(first.context.via, 'opening')
  assert(first.image.prompt.includes(chapter.cast))
  assert(first.captionInstruction.includes(chapter.body))
  assert(!first.captionInstruction.includes(chapter.memory))
  assert.deepEqual(f.calls.map((c) => c.stage), ['vary', 'image', 'caption', 'notify'])
  const ask = f.calls.at(-1).payload
  assert.equal(ask.kind, 'input')
  assert.equal(ask.expires_at_ms, at('2026-12-22T00:00:00'))
  assert.deepEqual(ask.prompt.controls[0].options.map((o) => o.value), ['a', 'b', 'auto'])
  const view = {
    ...ask,
    notify_id: first.ballot.id,
    status: 'answered',
    result: { action: 'answer', values: { option: 'b' }, submitted_at: first.ballot.until - 1 },
  }
  assert.throws(() => readVote({ ...view, to_user: 'bob' }, first, 'alice', 'test.example'))
  assert.throws(() => readVote({ ...view, notify_id: 'wrong' }, first, 'alice', 'test.example'))
  assert.equal(readVote({ ...view, status: 'expired' }, first, 'alice', 'test.example'), undefined)
  assert.equal(
    readVote(
      {
        ...view,
        closed_at_ms: first.ballot.until + 50,
        result: { ...view.result, submitted_at: first.ballot.until + 50 },
      },
      first,
      'alice',
      'test.example',
    ),
    undefined,
  )
  f.api.readVote = async (r) => readVote(view, r, 'alice', 'test.example')
  await Promise.all([f.tick(1), f.tick(1)])
  const [second] = await f.daily.runs()
  assert.equal(second.state, 'done', second.error)
  assert.equal(second.episode.number, 2)
  assert.equal(second.context.via, 'message')
  assert.equal(second.context.previous, first.id)
  assert(second.instruction.includes(chapter.options[1]))
  assert(second.instruction.includes(chapter.memory))
  assert(second.instruction.includes(chapter.cast))
  assert.equal(f.calls.filter((c) => c.stage === 'image').length, 2)
  assert(outputs(f.p, second).some((x) => x.label === '剧情记忆'))
})

test('不答、关闭通知、过期、服务中断均按时推进，静默连载也可以选下一章', async () => {
  for (const mode of ['quiet', 'expired', 'unavailable', 'surprise', 'disabled']) {
    const f = serialized({ caption: 'off', notify: mode !== 'quiet' })
    if (mode === 'disabled') {
      await f.tick(0, async () => {
        throw Object.assign(Error(), { code: 'NOTIFY_DISABLED' })
      })
    } else await f.tick()
    const [first] = await f.daily.runs()
    if (mode === 'quiet') await pickRoute(f.daily, f.p, first, 'a', epoch + 3600000)
    f.api.readVote = async () => {
      if (mode === 'unavailable') throw Error('offline')
      if (mode === 'surprise') return 'auto'
    }
    await f.tick(1)
    const [next] = await f.daily.runs()
    assert.equal(next.state, 'done', next.error)
    assert.equal(
      next.context.via,
      { quiet: 'flux', unavailable: 'unavailable', surprise: 'message' }[mode] ?? 'auto',
    )
    if (mode !== 'quiet') assert.match(next.instruction, /突破备选方向/)
    assert.equal(next.episode.number, 2)
    assert.equal(next.caption, undefined)
  }
})

test('跨端选择按版本写入，画室优先，切换连载重新开始，可在原计划修改角色', async () => {
  const f = serialized({ serial: { cast: '白猫总带着蓝伞' } })
  await f.tick()
  const [first] = await f.daily.runs()
  assert.equal(first.episode.cast, '白猫总带着蓝伞')
  const selected = await pickRoute(f.daily, f.p, first, 'a', epoch + 3600000)
  await assert.rejects(pickRoute(f.daily, f.p, first, 'b', epoch + 3600000), /已更新/)
  const updated = edit(f, { serial: { cast: '白猫戴蓝帽' } }, () => f.p.choices.vary)
  assert.equal(updated.serial.id, f.p.serial.id)
  await f.daily.save(updated)
  f.api.readVote = async () => 'b'
  await f.tick(1)
  const [next] = await f.daily.runs()
  assert.equal(next.context.direction, chapter.options[0])
  assert.equal(next.episode.cast, '白猫戴蓝帽')
  await assert.rejects(pickRoute(f.daily, f.p, selected, 'b', epoch + day), /下一章/)
  await f.daily.save(edit(f, { serial: undefined }, () => f.p.choices.vary))
  assert.equal(f.p.schema, 'flux.plan.v2')
  await f.daily.save(edit(f, { serial: { cast: '' } }, () => f.p.choices.vary))
  assert.notEqual(f.p.serial.id, updated.serial.id)
  await f.tick(2)
  assert.equal((await f.daily.runs())[0].episode.number, 1)
})

test('错误的剧情结果不生成图片，重试沿用已确定的走向和原始衍生指令', async () => {
  const f = serialized()
  await f.tick()
  f.api.readVote = async () => 'b'
  const normal = f.api.invoke
  f.api.invoke = async () =>
    JSON.stringify({ fields: start().fields, episode: { ...chapter, options: ['A', 'A'] } })
  await f.tick(1)
  const [bad] = await f.daily.runs()
  assert.equal(bad.state, 'failed')
  assert.equal(bad.step, 'vary')
  assert(!bad.work)
  assert.equal(f.calls.at(-1).payload.kind, 'notice')
  f.api.readVote = async () => 'a'
  f.api.invoke = normal
  await f.retry()
  await f.tick(1)
  const [good] = await f.daily.runs()
  assert.equal(good.state, 'done', good.error)
  assert.equal(good.instruction, bad.instruction)
  assert.equal(good.context.direction, chapter.options[1])
  assert.equal(good.episode.number, 2)
})

test('互动截止按下个实际创作日计算，兼顾周末、月上限、夏令时和结束日期', async () => {
  const f = serialized({ limit: 1 })
  await f.tick()
  const [r] = await f.daily.runs()
  assert.equal(r.ballot.until, at('2027-01-01T00:00:00'))
  const ny = { ...f.p, zone: 'America/New_York', time: '02:30', days: [0] }
  assert.equal(nextChapterTime(ny, [], '2026-03-06'), at('2026-03-08T07:00:00'))
  assert.equal(nextChapterTime({ ...ny, time: '01:30' }, [], '2026-10-28'), at('2026-11-01T05:30:00'))
  const final = serialized({ end: '2026-12-21' })
  await final.tick()
  assert.equal(final.calls.at(-1).payload.kind, 'notice')
  assert.throws(() => serialized({ locks: ['story'] }), /剧情不能锁定/)
})

test('互动通知回执丢失后可按原键和截止时间重发，保留原画和用户选项', async () => {
  const f = serialized()
  let original
  await f.tick(0, async (p, r) => {
    original = notice(p, r, 'alice')
    return {}
  })
  const [failed] = await f.daily.runs()
  assert.equal(failed.state, 'failed')
  assert.equal(failed.step, 'notify')
  assert(failed.work)
  assert.equal(failed.ballot, undefined)
  await pickRoute(f.daily, f.p, failed, 'auto', epoch + 3600000)
  await f.retry()
  await f.tick()
  const [done] = await f.daily.runs()
  assert.equal(done.state, 'done', done.error)
  assert.equal(done.work, failed.work)
  assert.equal(done.pick, 'auto')
  assert.deepEqual(f.calls.at(-1).payload, original)
  assert.equal(f.calls.filter((c) => c.stage === 'image').length, 1)
})

test('未保存的草稿不进入下一章，文案失败后的已保存章节仍能续写', async () => {
  const f = serialized()
  const paint = f.api.paint
  f.api.paint = async () => {
    throw Object.assign(Error('图片失败'), { terminal: true })
  }
  await f.tick()
  const [draft] = await f.daily.runs()
  assert(!draft.work)
  assert(draft.episode)
  f.api.paint = paint
  const invoke = f.api.invoke
  f.api.invoke = async (...args) => args[2] === 'caption' ? 'not a caption' : invoke(...args)
  await f.tick(1)
  const [saved] = await f.daily.runs()
  assert.equal(saved.step, 'caption')
  assert.equal(saved.state, 'failed')
  assert.equal(saved.episode.number, 1)
  assert(saved.work)
  f.api.invoke = invoke
  await f.tick(2)
  const [next] = await f.daily.runs()
  assert.equal(next.episode.number, 2)
  assert.equal(next.context.previous, saved.id)
  assert.equal(next.context.via, 'auto')
})

test('通知请本区桌面打开 Flux，链接只带应用和对应的作品路径', () => {
  const image = { id: crypto.randomUUID() }
  const daily = { image, day: '2026-12-29', state: 'done', id: crypto.randomUUID() }
  for (const run of [daily, { ...daily, state: 'failed', step: 'image', timeline: [] }]) {
    const { source } = notice({ name: '测试' }, run, 'alice')
    assert.equal(source.link, '/app/flux.lurenpluto.bns.did?daily=' + image.id)
    const link = new URL(source.link, 'https://test.example/messagehub?notify=123')
    assert.equal(link.origin, 'https://test.example')
    assert.equal(dailyTarget(link.search), image.id)
  }
  assert.equal(dailyTarget('?daily=../'), null)
  assert.equal(dailyTarget('?daily=' + image.id + '&daily=' + crypto.randomUUID()), null)
  assert.equal(dailyTarget(''), null)
})

test('互动选择校验来源与截止时间，不能把普通执行记录改成连载', async () => {
  const f = serialized()
  await f.tick()
  const [r] = await f.daily.runs()
  const view = {
    ...f.calls.at(-1).payload,
    notify_id: r.ballot.id,
    status: 'answered',
    result: { action: 'answer', values: { option: 'b' } },
  }
  assert.equal(readVote(view, r, 'alice', 'test.example'), undefined)
  assert.throws(
    () => readVote({ ...view, source: { link: 'https://another.example/' } }, r, 'alice', 'test.example'),
    /不匹配/,
  )
  const answered = { ...view, closed_at_ms: r.ballot.until - 100 }
  const read = (link) => readVote({ ...answered, source: { link } }, r, 'alice', 'test.example')
  const current = view.source.link
  const desktop = 'https://test.example/?open-app=flux.lurenpluto.bns.did&path=%2F%3Fdaily%3D' + r.image.id
  const direct = 'https://flux.test.example/?daily=' + r.image.id
  assert.equal(current, '/app/flux.lurenpluto.bns.did?daily=' + r.image.id)
  assert.throws(() => read('https://other.example' + current), /不匹配/)
  for (const link of [current, desktop]) {
    assert.throws(() => read(link.replace('flux.lurenpluto.bns.did', 'other.bns.did')), /不匹配/)
  }
  for (const link of [desktop, direct]) {
    assert.throws(() => read(link.replace('test.example', 'other.example')), /不匹配/)
  }
  for (const link of [current, desktop, direct]) {
    assert.equal(read(link), 'b')
    assert.throws(() => read(link.replace(r.image.id, crypto.randomUUID())), /不匹配/)
    assert.throws(() => read(link + '&path=/'), /不匹配/)
  }
  assert.throws(() => runKey({ ...r, askUntil: r.askUntil + 1 }), /截止/)
  assert.throws(() => runKey({ ...r, pick: 'c' }), /选择/)
  assert.throws(() => runKey({ ...r, schema: 'flux.run.v3' }), /旧记录/)
})

test('持续创作计划并行读取有上限，重复检查只取变化的版本', async () => {
  const plans = Array.from({ length: 10 }, () => fixture().p)
  const data = new Map(plans.map((plan, index) => [planKey(plan), { ...plan, rev: ref(index + 1) }]))
  let active = 0, max = 0, reads = 0
  const store = dailyStore({
    encode: (value) => value.rev,
    async call(method, bucket, key) {
      if (method === 'listObjects') {
        return { items: [...data].filter(([k]) => k.startsWith(key.prefix)).map(([k, p]) => ({ key: k, ...p.rev })) }
      }
      assert.equal(method, 'fetchObject')
      reads++
      max = Math.max(++active, max)
      await new Promise((resolve) => setImmediate(resolve))
      active--
      return { json: async () => data.get(key) }
    },
  })
  const list = await store.plans()
  assert.equal(max, 4)
  assert.deepEqual(list.map((p) => p.id), plans.map((p) => p.id))
  await store.plans()
  assert.equal(reads, plans.length)
  const key = planKey(plans[2])
  data.set(key, { ...plans[2], rev: ref(81), status: 'paused' })
  assert.equal((await store.plans())[2].status, 'paused')
  assert.equal(reads, plans.length + 1)
})
