import assert from 'node:assert/strict'
import test from 'node:test'
import { commonSetting, directorOperations, draftShot, project } from '../web/director.js'
import { scope, start } from '../web/recipe.js'
import { shotRecipe } from '../web/story.js'
import { workspace, workspacePage } from '../web/workspace.js'

function data(count = 4) {
  const name = '猫与云鲸'
  const board = {
    title: name, continuity: '同一扇窗，两只猫。',
    shots: Array.from({ length: count }, (_, i) => ({ title: '标题' + i, image: '画面' + i, motion: '运镜' + i })),
  }
  const rows = board.shots.map((_, i) => {
    const recipe = shotRecipe(start(), board, i)
    recipe.edits[scope(recipe)] = '静帧' + i
    recipe.photo = '私有参考'
    const hex = String(i + 1).repeat(64)
    return {
      id: 'id-' + i, name, kind: 'series', recipe,
      picture: { index: i + 1, total: count, batch: 'batch', width: 1080, height: 1920,
        prompt: '静帧' + i + '机密手册', skill: '机密手册', taskId: '私有任务', mime: 'image/png' },
      rev: { obj_id: 'jobj:' + hex },
      file: { obj_id: 'cyfile:' + hex, mime: 'image/png', size: 1234 },
    }
  })
  const edits = new Map(rows.map((r) => [r.id, draftShot(r)]))
  const library = { rows: new Map(rows.map((r) => [r.id, r])), conflicts: new Set() }
  return { name, rows, library, edits }
}

test('重排后移动的是整镜，提示词与原图对应，手册、参考图和执行记录不进入画布', () => {
  const { name, rows, edits } = data()
  assert.equal(commonSetting(rows[0]), '同一扇窗，两只猫。')
  assert.equal(edits.get(rows[2].id).still, '静帧2')
  edits.get(rows[2].id).motion = '跟随鲸尾'
  const draft = project(name, [rows[2], rows[0]], edits, '蓝色夜空')
  assert.match(draft.script, /0–2s · @\{shot1\} 画面2\n跟随鲸尾/)
  assert.equal(draftShot(rows[2]).motion, '运镜2')
  const ops = directorOperations(draft)
  const body = (id) => ops.find((o) => o.entity_id === id).payload
  assert.equal(body('still01').object_id, rows[2].file.obj_id)
  assert.equal(body('camera01').notes, '跟随鲸尾')
  assert.deepEqual(body('premiere').steps.map((s) => s.target.entity_id), ['camera01', 'camera02'])
  assert.deepEqual(body('preview').inputs.map((v) => v.entity_id), ['setting', 'cues', 'still01', 'still02'])
  assert.equal(ops.find((o) => o.op === 'table.insert_records').records[1].values.scene, '画面0')
  assert.doesNotMatch(JSON.stringify(ops), /机密手册|私有参考|私有任务|静帧1|标题3|jobj:/)
  assert.match(JSON.stringify(ops), /静帧2/)
  assert.doesNotMatch(JSON.stringify(directorOperations(project(name, rows, edits, '', false))), /静帧2/)
})

test('单图、九镜和非法选择，未附带视频脚本时沿用配方字段', () => {
  const { name, rows, edits } = data(9)
  rows[0].recipe.edits = {}
  assert.equal(draftShot(rows[0]).still, '画面0')
  const one = directorOperations(project(name, rows.slice(0, 1), edits, ''))
  assert.doesNotMatch(JSON.stringify(one), /still02|尾帧/)
  const all = directorOperations(project(name, rows, edits, ''))
  assert.equal(all.filter((o) => o.type_id === 'buckyos.viewport').length, 9)
  assert.equal(all.filter((o) => o.type_id === 'buckyos.wish').length, 2)
  assert.throws(() => project(name, [rows[0], rows[0]], edits, ''), /不同/)
  assert.throws(() => project(name, [], edits, ''), /选择/)
  edits.get(rows[5].id).motion = '  '
  assert.throws(() => project(name, rows, edits, ''), /第 6 镜/)
})

function setup() {
  const { rows, edits, library } = data(2)
  const calls = []
  const info = {
    workspace_id: 'ws_2612test', epoch: 'ep_a', owner: true, owned_by_caller_user: true, head_seq: 0,
    public_base: 'https://aiws-2612test.example.org', principal: 'alice',
  }
  const controller = new AbortController()
  const handlers = {
    'ws.ensure': ({ name }) => ({ ...info, name }),
    'ws.get_info': () => ({ ...info }),
    'asset.import_object': ({ obj_id }) => ({ object_id: obj_id, size: 1234, media_type: 'image/png' }),
    'doc.commit': () => { info.head_seq = 1; return { status: 'accepted' } },
    'doc.get_submission': () => ({ status: 'accepted' }),
  }
  const send = workspace({ getServiceRpcClient: () => ({
    call(method, params) { calls.push({ method, ...params }); return handlers[method](params) },
  }) }, { author: { user: 'alice', zone: 'example.org' }, verifyPicture: async () => {} }, async () => {})
  const open = () => send(rows, library, edits, '共用设定', true, () => {}, controller.signal)
  return { rows, edits, library, info, handlers, calls, open, controller }
}

test('同一工作区首次提交原子化，丢失响应后沿用收据，不重复写入或覆盖用户修改', async () => {
  const { calls, open, handlers, edits, info } = setup()
  handlers['doc.commit'] = () => { info.head_seq = 1; throw Error('断开连接') }
  await assert.rejects(open(), /重试/)
  const result = await open()
  assert.deepEqual(result, { href: 'https://aiws-2612test.example.org/workspace/surface?id=board', created: false })
  assert.equal(calls.filter((c) => c.method === 'asset.import_object').length, 2)
  assert.equal(calls.filter((c) => c.method === 'doc.commit').length, 1)
  const names = calls.filter((c) => c.method === 'ws.ensure').map((c) => c.name)
  assert.equal(names[0], names[1])
  assert.match(names[0], /^flux-[a-f0-9]{56}$/)
  assert.equal(calls.at(-1).idempotency_key, names[0])
  handlers['doc.get_submission'] = () => ({ status: 'not_found' })
  edits.get('id-0').motion = '往返'
  await assert.rejects(open(), /已有其他内容/)
  assert.notEqual(calls.at(-1).idempotency_key, names[0])
})

test('节点未提供页面地址时，仍保存工作区并避免构造无效链接', async () => {
  const { info, open } = setup()
  info.public_base = null
  assert.deepEqual(await open(), { href: null, created: true })
  assert.deepEqual(await open(), { href: null, created: false })
})

test('应用后台身份、其他用户、非本人工作区、错误 Zone 与匿名空画布均不能接收原图', async () => {
  for (const patch of [{ principal: 'app:flux@alice' }, { principal: 'bob' }, { owner: false },
    { owned_by_caller_user: false }, { public_base: 'https://elsewhere.example.org' }, { anonymous: true }]) {
    const { open, info, calls } = setup()
    Object.assign(info, patch)
    await assert.rejects(open())
    assert.deepEqual(calls.map((c) => c.method), ['ws.ensure', 'ws.get_info'])
  }
  assert.throws(() => workspacePage({ workspace_id: 'ws_test@evil' }, 'example.org'))
})

test('同一原图只授权一次，拒绝错图、权限错误、冲突和取消中的提交', async () => {
  const a = setup()
  a.rows[1].file = a.rows[0].file
  assert.equal((await a.open()).created, true)
  assert.equal(a.calls.filter((c) => c.method === 'asset.import_object').length, 1)
  const rejected = setup()
  rejected.handlers['asset.import_object'] = () => ({ ok: false, error: { code: 'PERMISSION_DENIED', detail: 'sensitive detail' } })
  await assert.rejects(rejected.open(), (e) => /权限/.test(e.message) && !e.message.includes('sensitive'))
  for (const fail of ['mismatch', 'conflict', 'abort']) {
    const { open, calls, handlers, controller, library } = setup()
    const asset = handlers['asset.import_object']
    handlers['asset.import_object'] = (params) => {
      if (fail === 'abort') controller.abort()
      if (fail === 'conflict') library.conflicts.add('id-0')
      return asset(fail === 'mismatch' ? { obj_id: 'different' } : params)
    }
    await assert.rejects(open())
    assert(!calls.some((c) => c.method === 'doc.commit'))
  }
})
