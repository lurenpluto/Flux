import assert from 'node:assert/strict'
import test from 'node:test'
import { draftLink, imageRequest, seriesImages, shareRows, station } from '../web/station.js'

const name = '猫与云鲸'
const image = (i, batch = 'a') => ({
  id: batch + i, kind: 'series', name, rev: { obj_id: 'jobj:' + String(i).repeat(64) },
  picture: { batch, index: i, mime: 'image/webp', prompt: '私人提示词', model: 'private@studio' },
  file: { obj_id: 'cyfile:' + String(i).repeat(64), mime: 'image/webp', size: 120 },
  recipe: { title: '私人标题' },
})
const state = (rows) => ({ rows: new Map(rows.map((r) => [r.id, r])), conflicts: new Map() })

test('图集按最近批次和镜头序号排列，排除已删除、视频和其他系列', () => {
  const records = [
    image(3), image(2, 'b'), { ...image(1), deleted: true }, { ...image(2), name: '其他' },
    { kind: 'series', name, video: {} }, image(2), image(1, 'b'),
  ]
  assert.deepEqual(seriesImages(records, name).map((r) => r.id), ['a2', 'a3', 'b1', 'b2'])
})

test('分享前核对原图、版本和冲突，允许刚刚完成同步的本机作品', () => {
  const row = image(1)
  const library = state([row])
  const pending = { ...row, original: {}, pending: true, file: null, rev: null }
  assert.deepEqual(shareRows([pending], library), [row])
  assert.throws(() => shareRows([row, row], library), /不同/)
  assert.throws(() => shareRows([pending], state([pending])), /等待/)
  for (const patch of [{ deleted: true }, { file: image(2).file }, { rev: image(2).rev }]) {
    assert.throws(() => shareRows([row], state([{ ...row, ...patch }])), /核对系列/)
  }
  library.conflicts.set(row.id, {})
  assert.throws(() => shareRows([row], library), /冲突/)
})

test('分享请求只带成品和文案，不接受多图、视频、旧附件或超限输入', () => {
  const request = imageRequest([image(1)], '  文案#+?&\n🌠 ')
  assert.deepEqual(request, {
    source: { kind: 'object-id', objectId: image(1).file.obj_id },
    title: 'Flux-01.webp', caption: '文案#+?&\n🌠', preferred: 'homestation',
  })
  for (const bad of [[], [image(1), image(2)], { compose: { attachments: [image(1)] } },
    [{ ...image(1), file: image(2).rev }], [{ ...image(1), picture: { mime: 'video/mp4' } }]]) {
    assert.throws(() => imageRequest(bad, ''))
  }
  assert.throws(() => imageRequest([image(1)], 'a'.repeat(2001)))
  assert.throws(() => draftLink('bad/path', 'draft'))
  assert.throws(() => draftLink('zone.local', '?compose'))
})

function setup(n = 1) {
  const rows = Array.from({ length: n }, (_, i) => image(i + 1))
  const library = state(rows)
  const calls = []
  const controller = new AbortController()
  let draft
  const response = {
    token: 'first',
    verify: () => {},
    open: () => ({ action: 'handed_off', shareId: 'delivery' }),
    get: () => draft,
    prepare: () => {},
    register: ({ objId }) => ({ objId, object: rows[0].file }),
  }
  const handlers = {
    'object.register': (arg) => response.register(arg),
    'drafts.save': (arg) => (draft = { ...arg.draft, id: 'draft-123', state: 'draft' }),
    'drafts.get': () => response.get(),
  }
  const os = { getServiceRpcClient: () => ({ call(method, params) {
    calls.push({ method, params })
    return handlers[method](params)
  } }) }
  const remote = { author: { zone: 'zone.test' }, verifyPicture: (row) => response.verify(row) }
  const send = station(os, remote, async () => ({ session_token: response.token }), async () => {
    response.prepare()
    return (params) => {
      calls.push({ method: 'shareContent', params })
      return response.open()
    }
  })()
  const submit = (action = 'share') => send(action, rows, library, '配文', () => calls.push('sync'), () => {}, controller.signal)
  return { submit, controller, response, calls, rows, library }
}

test('系统回执严格区分链接、交接和取消，不登记附件，不展示短 ID 或底层错误', async () => {
  for (const action of ['link', 'handed_off', 'cancelled']) {
    const { submit, response, calls } = setup()
    response.open = () => ({ action, shareId: 'private' })
    assert.deepEqual(await submit(), { action })
    assert.deepEqual(calls, [{ method: 'shareContent', params: imageRequest([image(1)], '配文') }])
  }
  for (const answer of [null, {}, { action: 'link' }, { action: 'handed_off', shareId: ' ' }, { action: 'sent' }, Error('secret')]) {
    const { submit, response } = setup()
    response.open = () => { if (answer instanceof Error) throw answer; return answer }
    await assert.rejects(submit(), (e) => e.uncertain && /未确认/.test(e.message) && !e.message.includes('secret'))
  }
})

test('不支持系统分享时不启动同步，提交期间拒绝双击，旧会话和失效预览不继续交接', async () => {
  const unsupported = setup()
  unsupported.rows[0].pending = true
  unsupported.response.prepare = () => { throw Error('未支持') }
  await assert.rejects(unsupported.submit(), /未支持/)
  assert.equal(unsupported.calls.length, 0)
  const busy = setup()
  const first = busy.submit()
  await assert.rejects(busy.submit(), /准备分享/)
  await first
  assert.equal(busy.calls.length, 1)
  for (const reason of ['account', 'conflict', 'abort']) {
    const { response, controller, submit, library, rows, calls } = setup()
    response.verify = () => {
      if (reason === 'account') response.token = 'second'
      if (reason === 'conflict') library.conflicts.set(rows[0].id, {})
      if (reason === 'abort') controller.abort()
    }
    await assert.rejects(submit())
    assert.equal(calls.length, 0)
  }
  const late = setup()
  late.response.open = () => { late.response.token = 'relogin'; return { action: 'link', shareId: 'private' } }
  await assert.rejects(late.submit(), /未确认/)
})

test('多张不走系统分享，明确存草稿后回读图序，失败不降级到发布或纯文字', async () => {
  const { submit, calls, rows } = setup(9)
  await assert.rejects(submit(), /一次只/)
  assert.equal(calls.length, 0)
  rows.reverse()
  assert.deepEqual(await submit('draft'), { action: 'draft', href: 'https://zone.test/homestation?draft=draft-123' })
  assert.deepEqual(calls.map((c) => c.method), [...Array(9).fill('object.register'), 'drafts.save', 'drafts.get'])
  const { input } = calls.at(-2).params.draft
  assert.deepEqual(input.attachments.map((a) => a.object), rows.map((r) => r.file.obj_id))
  assert.equal(input.zoneFeed, false)
  assert.equal(input.text, '配文')
  const rejected = setup(2)
  rejected.response.register = () => { throw Error('permission_denied') }
  await assert.rejects(rejected.submit('draft'), /权限/)
  assert.equal(rejected.calls.length, 1)
  const changed = setup(2)
  changed.response.get = () => ({ id: 'draft-123', state: 'draft', input: { text: '配文', attachments: [] } })
  await assert.rejects(changed.submit('draft'), /未确认/)
  const broken = setup(2)
  broken.response.get = () => {
    const attachments = broken.rows.map((r) => ({ kind: 'image', status: 'failed', object: r.file.obj_id }))
    return { id: 'draft-123', state: 'draft', input: { text: '配文', attachments } }
  }
  await assert.rejects(broken.submit('draft'), /未确认/)
})
