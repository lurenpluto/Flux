import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { aicc, diagnosticText, modelTimeout } from '../web/aicc.js'
import { artwork, frameNotes, paintStage, plan, prepareFrame, restoreBatch, runFrame } from '../web/batch.js'
import { asImage, checkSize, maxBytes, readOutput, receipts } from '../web/media.js'
import { validate } from '../web/objects.js'
import { generate, scope, start } from '../web/recipe.js'
import { initial, modelsFor } from '../web/preferences.js'

const skill = { name: '画面', text: '保留大片天空' }
const options = () => ({
  name: '  暮色  ',
  base: '小镇的第一盏灯',
  notes: ['远景', '屋檐下'],
  choice: { ...initial(), skill: { ...skill } },
  negative: true,
  parent: 'jobj:' + 'd'.repeat(64),
})
const result = {
  original: new Blob([await readFile('web/scenes/snow.webp')], { type: 'image/webp' }),
  cover: 'data:image/jpeg;base64,/9j/2Q==',
  width: 1254,
  height: 1254,
}

test('每一帧保留配方、父对象、分镜、实际发送的提示词，继续创作不会叠加 Skill', () => {
  const d = start(), params = options()
  const group = plan(d, params)
  params.choice.skill.text = '已经改变'
  assert.equal(group.name, '暮色')
  assert.deepEqual(group.choice.skill, skill)
  const [a, b] = group.items
  assert.notEqual(a.key, b.key)
  assert.notEqual(a.id, b.id)
  const row = validate(artwork(group, b, result))
  assert.equal(row.parent, params.parent)
  assert.equal(row.picture.index, 2)
  assert.equal(row.picture.total, 2)
  assert.equal(row.picture.batch, group.id)
  assert.match(row.picture.prompt, /屋檐下\n保留大片天空$/)
  assert.equal(row.picture.negative, generate(d, 'negative'))
  assert.equal(generate(row.recipe), b.positive)
  assert.equal(row.recipe.edits[scope(d)], b.positive)
  assert.deepEqual(d.edits, {})
  assert.equal(
    plan(row.recipe, { ...options(), base: generate(row.recipe), notes: [''] }).items[0].prompt,
    b.prompt,
  )
  assert.throws(() => validate({ ...row, picture: { ...row.picture, index: 3 } }), /无效/)
  assert.throws(() => validate({ ...row, picture: { ...row.picture, mime: 'image/png' } }), /类型/)
})

test('限制请求数量和提示词长度，分镜依照当前语言，单张和同词多图不附加分镜', () => {
  const d = start()
  assert.equal(paintStage(d), 'render')
  d.ref = true
  assert.equal(paintStage(d), 'remix')
  for (const n of [1, 2, 3, 4]) assert.equal(frameNotes(d, n).length, n)
  assert.match(frameNotes({ ...d, lang: 'en' }, 2)[1], /ending/)
  for (const notes of [[], Array(5).fill('')]) assert.throws(() => plan(d, { ...options(), notes }), /1 到 4/)
  for (const base of ['', ' '.repeat(2), '字'.repeat(12000)]) {
    assert.throws(() => plan(d, { ...options(), base }), /提示词/)
  }
  assert.throws(() => plan({ ...d, format: 'video' }, options()), /图片/)
  const group = plan(d, { ...options(), choice: initial(), negative: false, notes: ['', ''] })
  assert.equal(group.negative, '')
  assert.deepEqual(group.items.map((x) => x.prompt), ['小镇的第一盏灯', '小镇的第一盏灯'])
})

test('任务落盘先于模型调用，已保存作品绝不重复提交，同批部分失败保留前一张', async () => {
  const saved = [], rows = new Map(), group = plan(start(), options())
  const [first, second] = group.items
  let invoked = 0
  const ctx = {
    os: {
      paint: async (_, item, _report, checkpoint) => {
        assert.ok(saved.length)
        invoked++
        item.sent = true
        await checkpoint()
        if (item === second) throw Error('断网')
        return result
      },
    },
    library: { rows, edit: (r) => rows.set(r.id, validate(r)) },
    db: { keepRender: (r) => saved.push(structuredClone(r)) },
    refresh: () => {},
  }
  const run = (item) => runFrame(group, item, ctx, () => {})
  await run(first)
  await assert.rejects(run(first), /不会重复/)
  await run(second)
  assert.equal(invoked, 2)
  assert.equal(rows.size, 1)
  assert.equal(saved.at(-1).items[0].done, true)
  assert.equal(saved.at(-1).items[1].failed, false)
  assert.equal(saved.at(-1).items[1].error, '断网')
  ctx.db.keepRender = () => {
    throw Error('另一标签页已提交')
  }
  await assert.rejects(run(second), /另一标签页/)
  assert.equal(invoked, 2)
})

function service(client, tasks = {}) {
  const os = { getAiccClient: () => client, getTaskManagerClient: () => tasks }
  const api = aicc(os, 'flux', 'alice', () => {})
  return (item, choice = initial(), ref) =>
    api.picture(item, choice, { aspect: '9:16', ref }, () => {}, (p) => Object.assign(item, p))
}
const image = { kind: 'base64', data_base64: '/9j/2Q==', mime: 'image/jpeg' }
const done = { status: 'succeeded', images: [image], route_trace: { final_model: 'art@server' } }
const task = {
  creator: { user_id: 'alice', app_id: 'flux' },
  task_id: 'task',
  schema_id: 'aicc.compute/v1',
  phase: 'Terminal',
  outcome: 'Succeeded',
  result: { result: { output: { value: done } } },
}
test('图生图超时返回脱敏诊断，旧进度只保存错误码，不自动重发', async () => {
  const batch = plan({ ...start(), ref: true }, options())
  const item = batch.items[0]
  const saved = []
  let calls = 0
  const paint = service({
    routeResolve: () => ({ selected_exact_model: 'remix@studio' }),
    imageToImage: () => {
      calls++
      return {
        status: 'failed', task_id: 'task', route_trace: { final_model: 'remix@studio' },
        error: {
          code: 'provider_error', message: 'HTTP request timed out after 600s https://private.invalid/secret',
          retriable: true, details: { request_id: 'aicc-test', http_status: null, prompt: 'secret' },
        },
      }
    },
  })
  const info = await runFrame(batch, item, {
    os: { paint: () => paint(item, initial(), image) },
    db: { keepRender: (value) => saved.push(structuredClone(value)) },
    library: { rows: new Map() },
  }, () => {})
  assert.equal(calls, 1)
  assert.equal(item.failed, true)
  assert.equal(item.taskId, 'task')
  assert.equal(item.actual, 'remix@studio')
  assert.equal(modelTimeout(info), true)
  assert.match(diagnosticText(info), /服务标记为可重试 · 请求 ID aicc-test/)
  assert.doesNotMatch(diagnosticText(info), /private|secret/)
  assert.doesNotMatch(JSON.stringify(saved), /aicc-test|private|secret|600s/)
  assert.match(restoreBatch(saved.at(-1)).items[0].error, /provider_error/)
})

test('任务中心补查按账号和任务 ID 隔离，耗时只取有效时间戳，重试须有明确记录', async () => {
  const error = {
    code: 'provider_error', message: 'HTTP request timed out after 600s',
    detail: { retriable: true, details: { request_id: 'r-test' } },
  }
  let record = { ...task, error, outcome: 'Failed', created_at: 10000, completed_at: 106193,
    progress: { progress: { status: 'same_model_retry' } } }
  const api = aicc({ getTaskManagerClient: () => ({ getTask: () => record }) }, 'flux', 'alice', () => {})
  const read = () => api.failureDetails('task')
  const info = await read()
  assert.equal(info.elapsedMs, 96193)
  assert.equal(info.retried, true)
  assert.equal(info.requestId, 'r-test')
  record = { ...record, completed_at: 9000, progress: null }
  assert.equal((await read()).elapsedMs, undefined)
  assert.equal((await read()).retried, undefined)
  record = { ...record, phase: 'Running' }
  assert.equal(await read(), undefined)
  record = { ...record, phase: 'Terminal', task_id: 'other' }
  await assert.rejects(read(), /不匹配/)
  record = { ...record, task_id: 'task', creator: { ...task.creator, user_id: 'eve' } }
  await assert.rejects(read(), /不匹配/)
})

test('请求中断后只按当前用户、应用、幂等键取回，禁止读错任务或自动重发', async () => {
  const [item] = plan(start(), options()).items
  let calls = 0, available = false
  const tasks = {
    listTasks: (q) => {
      assert.deepEqual(q, {
        creator_user_id: 'alice',
        idempotency_key: item.key,
        schema_id: 'aicc.compute/v1',
        limit: 1,
      })
      return { tasks: available ? [task] : [] }
    },
    getTask: () => ({ ...task, idempotency_key: 'wrong' }),
  }
  const invoke = service({
    routeResolve: () => ({ selected_exact_model: 'candidate@server' }),
    helperTextToImage: () => {
      calls++
      throw Object.assign(Error('untrusted detail'), { code: 'transport' })
    },
  }, tasks)
  await assert.rejects(invoke(item), /transport/)
  assert(item.sent)
  available = true
  await assert.rejects(invoke(item), /未确认任务/)
  tasks.getTask = () => ({ ...task, idempotency_key: item.key, creator: { app_id: 'flux', user_id: 'eve' } })
  await assert.rejects(invoke(item), /不匹配/)
  tasks.getTask = () => ({ ...task, idempotency_key: item.key })
  const resumed = structuredClone(item)
  assert.deepEqual((await invoke(resumed)).resource, image)
  assert.equal(resumed.actual, 'art@server')
  assert.equal(resumed.taskId, 'task')
  assert.equal(calls, 1)
})
test('文生图按策略组路由，图生图只传预检选中的精确模型，目录能力隔离', async () => {
  const group = { id: 'studio', name: '画室', version: 1 }
  const choice = { mode: 'group', group, policy: { local_only: true } }
  const { items: [a, b] } = plan(start(), options())
  const used = []
  const client = {
    listRoutingGroups: () => ({ groups: [{ group_id: 'studio', name: '画室', version: 1 }] }),
    routeResolve: (q) => {
      assert.equal(q.route_group, 'studio')
      assert.deepEqual(q.policy, choice.policy)
      return { selected_exact_model: q.api_type + '@studio' }
    },
    helperTextToImage: (q) => {
      used.push(q)
      return done
    },
    imageToImage: (q) => {
      used.push(q)
      return done
    },
  }
  const paint = service(client)
  await paint(a, choice)
  await paint(b, choice, image)
  assert.equal(used[0].logical_model, 'image.txt2img')
  assert.equal(used[0].route_group, 'studio')
  assert.equal(used[0].aspect_ratio, '9:16')
  assert.equal(used[0].negative_prompt, undefined)
  assert.equal(used[1].exact_model, 'image.img2img@studio')
  assert.deepEqual(used[1].images, [image])
  for (const field of ['n', 'policy', 'route_group', 'logical_model']) assert(!(field in used[1]))
  const models = { models: [{ exact_model: 'remix@studio', api_types: ['image.img2img'] }] }
  assert.equal(modelsFor(models, 'remix').length, 1)
  assert.equal(modelsFor(models, 'render').length, 0)
  client.routeResolve = () => ({})
  await assert.rejects(paint({ sent: false }, initial(), image), /预检失败/)
  assert.equal(used.length, 2)
})

test('解码原图时按实际内容判断格式，拒绝越界桶、错绑、伪图片和超限数据', async () => {
  const bucket = { userBucketId: () => 'user/aicc/alice/outputs' }
  const os = { getBucketClient: () => ({ get: () => ({ obj_id: 'other' }) }) }
  const load = (resource, ref) => readOutput(os, bucket, 'flux', 'alice', () => ({}), { resource, ref })
  const bytes = Buffer.from(await result.original.arrayBuffer())
  const blob = await load({ ...image, data_base64: bytes.toString('base64') })
  assert.equal(blob.type, 'image/webp')
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()), bytes)
  assert.throws(() => checkSize(maxBytes + 1), /32 MiB/)
  await assert.rejects(asImage(new Blob(['<svg></svg>'])), /支持/)
  const pic = { kind: 'named_object', obj_id: 'cyfile:' + '0'.repeat(64) }
  const base = 'obj://bucket/user/aicc/alice/outputs/'
  await assert.rejects(load(pic, base + 'other/x'), /目录内/)
  await assert.rejects(load(pic, base + 'flux/../bad'), /无效/)
  await assert.rejects(load(pic, base + 'flux/x'), /不一致/)
  await assert.rejects(load({ kind: 'url', url: 'http://example.invalid/a' }), /HTTPS/)
})

test('0.2.0 任务可从旧进度继续，只为新请求更新模型和 Skill，旧作品保持当时的选择', () => {
  const old = plan(start(), options())
  old.schema = 1
  const batch = restoreBatch(old)
  assert.equal(batch.schema, 2)
  const [submitted, waiting] = batch.items
  submitted.sent = true
  const newer = {
    mode: 'model',
    model: 'new@studio',
    policy: {},
    skill: { name: '新手册', text: '保留构图' },
  }
  prepareFrame(batch, submitted, newer)
  prepareFrame(batch, waiting, newer)
  assert.match(submitted.prompt, /大片天空/)
  assert.doesNotMatch(submitted.prompt, /保留构图/)
  assert.equal(artwork(batch, submitted, result).picture.skill, '画面')
  assert.equal(waiting.choice.model, 'new@studio')
  assert.equal(artwork(batch, waiting, result).picture.skill, '新手册')
  assert.doesNotMatch(waiting.prompt, /大片天空/)
  assert.match(waiting.prompt, /保留构图/)
  assert.throws(() => restoreBatch({ ...old, schema: 4 }), /缺少原文/)
  assert.throws(() => restoreBatch({ ...old, schema: 5 }), /更新 Flux/)
})

test('只有 AICC 对象 ID 的回执与任务一起持久化，下载中断后直接取回，无需再查询任务或提交', async () => {
  const id = 'cyfile:' + '4'.repeat(64)
  const source = { kind: 'named_object', obj_id: id }
  const [item] = plan(start(), options()).items
  let calls = 0
  const load = service({
    routeResolve: () => ({ selected_exact_model: 'picture@studio' }),
    helperTextToImage: () => {
      calls++
      return { ...done, task_id: 'generated', images: [source] }
    },
  })
  assert.deepEqual((await load(item)).resource, source)
  assert.deepEqual(item.output, { resource: source })
  assert.equal(item.taskId, 'generated')
  assert.equal(item.actual, 'art@server')
  assert.equal(item.selected, 'picture@studio')
  const retry = await load(JSON.parse(JSON.stringify(item)))
  assert.deepEqual(retry.resource, source)
  assert.equal(calls, 1)
})

test('Flux 图片回执仅允许任务与文件标识，不能注入外部地址、其他账号的桶路径或重复条目', () => {
  const entry = { taskId: 't-' + 'b'.repeat(32), objectId: 'cyfile:' + '9'.repeat(64) }
  const parse = (...images) => receipts({ schema: 'flux.receipts.v1', images })
  assert.deepEqual(parse({ ...entry, ref: 'obj://bucket/user/aicc/other/outputs/other/key' }), [entry])
  assert.throws(() => parse(entry, entry), /重复/)
  assert.throws(() => parse({ ...entry, objectId: 'https://example.invalid/picture' }), /无效/)
  assert.throws(() => parse({ ...entry, taskId: '<b>' }), /无效/)
  assert.throws(() => parse(), /回执/)
})
