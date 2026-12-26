import assert from 'node:assert/strict'
import test from 'node:test'
import { composerLink, seriesImages, shareRows, station } from '../web/station.js'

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

test('发布链接只预填原图与文案，遵守原生图数、长度、媒体和 Zone 限制', () => {
  const rows = Array.from({ length: 9 }, (_, i) => image(i + 1))
  const link = (items, caption = '', zone = 'example.test:3180') => composerLink(zone, 'https:', items, caption)
  const url = link(rows, '  文案#+?&\n🌠 ')
  assert.equal(url.origin + url.pathname, 'https://example.test:3180/homestation')
  assert.deepEqual(JSON.parse(url.searchParams.get('compose')), {
    text: '文案#+?&\n🌠',
    attachments: rows.map((r, i) => ({
      kind: 'image', name: 'Flux-0' + (i + 1) + '.webp', object: r.file.obj_id, status: 'uploaded',
    })),
  })
  for (const items of [[], rows.concat(image(1, 'b')), [{ ...image(1), file: image(1).rev }]]) {
    assert.throws(() => link(items))
  }
  assert.throws(() => link(rows, '字'.repeat(2001)))
  assert.throws(() => link(rows, '', 'other.test/redirect'))
})

test('只登记所选原图，每个对象一次，登记失败、账号变化或取消时停止', async () => {
  globalThis.location = { protocol: 'https:' }
  try {
    const rows = [image(2), image(2, 'b'), image(1)]
    const calls = []
    const controller = new AbortController()
    let response = (args) => ({ ...args, object: rows[0].file })
    const os = { getServiceRpcClient: (service) => ({ call: (method, args) => {
      calls.push([service, method, args])
      return response(args)
    } }) }
    const remote = { author: { zone: 'zone.test' }, verifyPicture: (row) => calls.push(row.id) }
    const run = (check = () => {}) => station(os, remote, check)(rows, state(rows), '', () => {}, controller.signal)
    assert.match(await run(), /^https:\/\/zone.test\/homestation/)
    const registration = (row) => ['homestation', 'object.register', { objId: row.file.obj_id }]
    assert.deepEqual(calls, [rows[0].id, registration(rows[0]), rows[1].id, rows[2].id, registration(rows[2])])
    response = (args) => ({ ...args, object: { mime: 'video/mp4', size: 120 } })
    await assert.rejects(run(), /不一致/)
    response = () => { throw Error('forbidden') }
    await assert.rejects(run(), /原图读取权限/)
    await assert.rejects(run(() => { throw Error('账号变化') }), /账号变化/)
    controller.abort()
    await assert.rejects(run(), { name: 'AbortError' })
  } finally {
    delete globalThis.location
  }
})
