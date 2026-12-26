import assert from 'node:assert/strict'
import test from 'node:test'
import { aicc } from '../web/aicc.js'
import { asVideo, checkVideoSize, readOutput, videoLimit } from '../web/media.js'
import { validate } from '../web/objects.js'
import { initial } from '../web/preferences.js'
import { generate, start } from '../web/recipe.js'
import { shotRecipe } from '../web/story.js'
import { breakdown, tokens } from '../web/usage.js'
import { shotOf, supportsVideo, timeline, videoPlan, videoRequest, videoWork } from '../web/video.js'

const board = {
  continuity: '暮色与金光',
  shots: ['茶杯', '白雾', '云鲸', '星星'].map((title, i) => ({
    title, image: title + '出现在桌边', motion: '推进到' + title + ' ' + i,
  })),
}
const file = 'cyfile:' + 'b'.repeat(64)
const pool = board.shots.map((_, i) => ({
  recipe: shotRecipe({ ...start(), locks: ['motion'] }, board, i),
  id: crypto.randomUUID(), file: { obj_id: file },
  rev: { obj_id: 'jobj:' + String(i).repeat(64) }, picture: { index: i + 1 },
}))
const plan = (n = 4, more = {}) => videoPlan(start(), {
  name: '小镇', shots: pool.slice(0, n).map(shotOf), notes: '水彩', seconds: 8, aspect: '9:16',
  edge: 0, audio: 'auto', choice: initial(), ...more,
})
const resource = { kind: 'named_object', obj_id: file }
const request = (job) => videoRequest(job.input, job.input.shots.map(() => resource))
const sample = new Blob(['0000ftypisom'], { type: 'video/mp4' })

test('从已保存的故事脚本抽取每镜动作，重排后单独映射素材、时段与一次 Skill', () => {
  const choice = { ...initial(), skill: { name: '运镜', text: '柔光 @sunset' } }
  const shots = [pool[3], pool[0], pool[2]].map(shotOf)
  const job = plan(3, { shots, choice })
  choice.skill.text = '改写'
  const r = request(job)
  assert.equal(job.parent, pool[3].rev.obj_id)
  assert.equal(job.input.mode, 'story')
  assert.equal(r.conditions.length, 3)
  assert.equal(r.conditions[2].id, 'shot3')
  assert(r.conditions.every((c) => c.type === 'reference_image' && !c.position))
  assert.match(r.prompt, /0–2.7s · @\{shot1\} 星星出现在桌边\n推进到星星 3/)
  assert.match(r.prompt, /5.3–8s · @\{shot3\} 云鲸/)
  assert.doesNotMatch(r.prompt, /白雾/)
  assert.match(r.prompt, /柔光 @@sunset$/)
  assert.doesNotMatch(generate(job.recipe), /柔光/)
  assert.deepEqual(timeline(shots, 5).map((s) => s.end), [1.7, 3.3, 5])
})

test('纯文字、单首帧、双参考与首尾帧模式隔离，显式画质和静音按需传递', () => {
  assert.equal(plan(0).input.mode, 'text')
  assert.deepEqual(request(plan(0)), { prompt: '水彩', conditions: [], output: { duration_seconds: 8, aspect_ratio: '9:16' } })
  const single = request(plan(1))
  assert.equal(single.conditions[0].position, 'start')
  assert.equal(request(plan(2)).conditions[0].type, 'reference_image')
  const pair = request(plan(2, { pair: true, edge: 720, audio: 'none' }))
  assert.deepEqual(pair.conditions.map((c) => [c.type, c.position]), [['keyframe', 'start'], ['keyframe', 'end']])
  assert.match(pair.prompt, /首帧 @\{shot1\} .*尾帧 @\{shot2\}/)
  assert.equal(pair.output.audio, 'none')
  assert.equal(pair.output.size.short_edge, 720)
  assert.throws(() => videoRequest(plan().input, [resource]), /缺少/)
  assert.throws(() => plan(1, { shots: [shotOf(pool[0]), shotOf(pool[0])] }), /引用/)
  assert.throws(() => plan(1, { shots: [{ ...shotOf(pool[0]), work: null }] }), /同步/)
  assert.throws(() => plan(0, { seconds: 0 }), /参数/)
})

test('视频作品保存实际用量和源对象，拒绝无效时间线、身份和文件类型', () => {
  const job = plan()
  job.actual = 'video@server'
  job.usage = tokens({ video_seconds: 4.5, video_output_tokens: 400, reference_images: 4 })
  assert.match(breakdown(job.usage), /视频计量 4.5 秒/)
  const row = validate(videoWork(job, {
    original: sample, cover: 'data:image/jpeg;base64,/9j/2Q==', duration: 4.5, width: 128, height: 256,
  }))
  assert.equal(row.video.actual, job.actual)
  assert.equal(row.video.usage.video_seconds, 4.5)
  assert.equal(row.video.shots[1].file, file)
  assert.throws(() => validate({ ...row, original: new Blob(['x'], { type: 'image/jpeg' }) }))
  row.video.shots[0].end = 6
  assert.throws(() => validate(row), /引用/)
})

const need = { prompt: true, reference_images: 4, output: { duration_seconds: 8, aspect_ratio: '9:16' } }
const contract = {
  keyframes: { positions: ['start'] }, references: { image: { max: 4 } },
  output: { aspect_ratios: ['9:16'], durations: { values: [4, 8] }, audio: 'never' },
}
function render(client, job, tasks = {}) {
  const api = aicc({ getAiccClient: () => client, getTaskManagerClient: () => tasks }, 'flux', 'alice', () => {})
  return api.video(job, job.choice, { video: request(job), need }, () => {}, (patch) => Object.assign(job, patch))
}
test('指定视频模型严格使用 video.generate，目录不支持素材时请求在提交前停止', async () => {
  const model = 'movie@studio'
  const job = plan(4, { choice: { mode: 'model', model, policy: {} } })
  let captured
  const client = {
    listModels: () => ({ models: [{ api_types: ['video.generate'], exact_model: model,
      capabilities: { video_generation: contract } }] }),
    videoGenerate: (r) => {
      captured = r
      assert(job.sent)
      return { status: 'succeeded', videos: [{ resource }], task_id: 't1', usage: { total_tokens: 28, cost: { amount: .32, currency: 'CNY' } } }
    },
  }
  await render(client, job)
  assert.equal(captured.exact_model, model)
  assert.equal(captured.logical_model, undefined)
  assert.equal(captured.idempotency_key, job.key)
  assert.equal(job.output.resource.obj_id, file)
  assert.equal(job.usage.total_tokens, 28)
  assert.deepEqual(job.cost, { amount: .32, currency: 'CNY' })
  assert.throws(() => supportsVideo(contract, { ...need, reference_images: 5 }), /参考图/)
  assert.throws(() => supportsVideo(contract, { keyframes: ['start', 'end'] }), /首尾帧/)
  assert.throws(() => supportsVideo(contract, { output: { duration_seconds: 7 } }), /时长/)
  assert.throws(() => supportsVideo(contract, { output: { ...need.output, audio: 'generate' } }), /声音/)
})

test('策略组视频助手传入素材要求，预检失败不调用，临时地址不进入恢复记录', async () => {
  const group = { id: 'team', version: 1, name: '绘本' }
  const job = plan(4, { choice: { mode: 'group', group, policy: { no_fallback: true } } })
  let ready = false, called = 0
  const client = {
    listRoutingGroups: () => ({ groups: [{ ...group, group_id: 'team' }] }),
    routeResolve: (r) => {
      if (!ready) throw Error('unavailable')
      assert.equal(r.api_type, 'video.generate')
      assert.equal(r.requirements.video.reference_images, 4)
      return { selected_exact_model: 'film@server' }
    },
    helperVideoGenerate: (r) => {
      called++
      assert.equal(r.logical_model, 'video.generate')
      assert.equal(r.route_group, 'team')
      assert(r.policy.no_fallback)
      return { status: 'succeeded', task_id: 't2', usage: { video_seconds: 8 },
        videos: [{ resource: { kind: 'url', url: 'https://example.invalid/private' } }] }
    },
  }
  await assert.rejects(render(client, job), /路由预检/)
  assert(!job.sent)
  ready = true
  const output = await render(client, job)
  assert.equal(output.resource.kind, 'url')
  assert.doesNotMatch(JSON.stringify(job), /private/)
  await assert.rejects(render(client, job, { getTask: () => ({
    task_id: 't2', schema_id: 'aicc.compute/v1', creator: { app_id: 'app:flux@other', user_id: 'alice' },
  }) }), /不匹配/)
  assert.equal(called, 1)
})

test('视频按文件头识别，优先读取授权桶并校验绑定，不以图片或超限文件代替', async () => {
  assert.equal((await asVideo(sample)).type, 'video/mp4')
  await assert.rejects(asVideo(new Blob(['0000ftypavif'])), /格式/)
  assert.throws(() => checkVideoSize(videoLimit + 1), /128 MiB/)
  const os = { getBucketClient: () => ({
    get: (_, key) => {
      assert.equal(key, 'flux/' + 'b'.repeat(16) + '/video')
      return { obj_id: file, size: sample.size, version: 2 }
    },
    fetchObject: () => new Response(sample),
  }) }
  const open = (value) => readOutput(os, { userBucketId: () => 'outputs' }, 'flux', 'alice', () => {}, value, true)
  assert.equal((await open({ resource })).size, sample.size)
  await assert.rejects(open({ resource, ref: 'obj://bucket/outputs/other/object' }), /目录/)
})

test('视频预检区分未接入、权限、空目录和分镜要求，全部在提交之前停止', async () => {
  const limited = { ...contract, references: { image: { max: 1 } } }
  const model = { api_types: ['video.generate'], exact_model: 'single@studio', capabilities: { video_generation: limited } }
  for (const [message, models, hint] of [
    ['no connected model serves video.generate (no_candidate_model)', [], /尚未接入/],
    ['permission_denied', [], /权限/],
    ['no_candidate_model', [], /没有可用的视频模型/],
    ['no_candidate_model', [model], /没有模型满足/],
  ]) {
    const job = plan()
    await assert.rejects(render({
      routeResolve: () => { throw Error(message) },
      listModels: () => ({ models }),
    }, job), hint)
    assert(!job.sent)
  }
})
