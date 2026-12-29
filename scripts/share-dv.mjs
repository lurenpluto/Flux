import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { bucket, buckyos, NfspClient } from '/opt/buckyos/libexec/buckyos-tool/dist/node.mjs'
import { APP } from '../web/platform.js'
import { authenticate } from './deploy-ood.mjs'

const endpoint = 'http://127.0.0.1:3180'
const file = '.local/share-dv.log'
const lines = []
const assert = (ok, code) => { if (!ok) throw { code } }
async function log(...parts) {
  const line = [new Date().toISOString(), ...parts].join(' ')
  console.log(line)
  lines.push(line)
  await writeFile(file, lines.join('\n') + '\n', { mode: 0o600 })
}
async function test(label, run) {
  try {
    const result = await run()
    await log('PASS', label)
    return result
  } catch (e) {
    const codes = [e?.code, e?.body?.code, e?.reason, e?.body?.reason, e?.error?.code, e?.httpStatus, e?.name]
      .filter((s) => /^[a-z0-9_]{2,48}$/i.test(String(s ?? '')))
    await log('FAIL', label, ...codes)
    process.exitCode = 1
  }
}
async function main() {
  await mkdir('.local', { recursive: true, mode: 0o700 })
  await log('仅用两张内置图。检查系统交接、取消和私有草稿，不发布、不发消息、不创建公开链接。')
  const { token, desktop, owner } = await authenticate({ fluxUser: true, shareTest: true })
  const request = (url, init) => fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(20000) })
  const rpc = (name) => new buckyos.kRPCClient(endpoint + '/kapi/' + name, token, null, { fetcher: request })
  const nfs = new NfspClient({ baseUrl: endpoint, sessionToken: async () => desktop, fetch: request })
  const sourceApp = APP + '@' + owner
  const files = new bucket.BucketClient(rpc('nfs-server'), {
    dataPlaneBase: endpoint, sessionTokenProvider: async () => token,
  })
  const station = rpc('homestation')
  const bucketId = bucket.userBucketId(APP, owner, 'series')
  const caption = 'Flux · 本机分享测试 ' + crypto.randomUUID()
  const refs = []
  let draftId, handoffId
  try {
    await test('Flux 用户桶临时图片', async () => {
      for (const scene of ['train', 'forest']) {
        const bytes = await readFile(new URL('../web/scenes/' + scene + '.webp', import.meta.url))
        const key = 'checks/share-' + crypto.randomUUID() + '.webp'
        const entry = await files.putBytes(bucketId, key, new Blob([bytes], { type: 'image/webp' }), {
          contentType: 'image/webp', if_none_match: '*',
        })
        refs.push({ key, size: bytes.length, id: entry.obj_id, version: entry.version })
      }
    })
    if (refs.length !== 2) return
    await test('Desktop NFSP 会话握手', async () => {
      const ready = await nfs.hello()
      assert(ready.identity?.user_id === owner, 'unexpected_user')
    })
    const [first] = refs
    const src = { obj_id: first.id }
    const check = async (source, target) => {
      const plan = await nfs.sharePlan(source, { sourceApp, intent: 'app_handoff', target })
      const fit = plan.target_fit
      assert(plan.estimate?.total_size === first.size, 'size_mismatch')
      assert(fit?.mode === 'attachment' && fit.app === target && fit.kind === 'image', 'not_image_attachment')
      return true
    }
    const ok = await test('Desktop 代 Flux 核对原图 → HomeStation 图片附件', () => check(src, 'homestation'))
    await test('Desktop 代 Flux 核对原图 → MessageHub 图片附件', () => check(src, 'messagehub'))
    if (Number.isSafeInteger(first.version)) await test('固定桶版本 → HomeStation 图片附件',
      () => check({ bucket_id: bucketId, key: first.key, version: first.version }, 'homestation'))
    if (ok) await test('HomeStation 私有交接回读，附件与文案一致', async () => {
      const op = await nfs.shareAppHandoff(src, 'homestation', {
        sourceApp, title: 'Flux 临时测试图.webp', caption, idempotencyKey: crypto.randomUUID(),
      })
      const result = await nfs.waitShareOperation(op, { signal: AbortSignal.timeout(30000) })
      handoffId = result.handoff?.share_id
      assert(result.state === 'completed' && handoffId, result.error?.code || 'handoff_failed')
      const item = await nfs.shareHandoff(handoffId)
      assert(item?.open && item.kind === 'image' && item.mode === 'attachment' &&
        item.launch?.appId === 'homestation' && item.obj_id === first.id && item.caption === caption, 'handoff_mismatch')
    })
    if (handoffId) await test('取消本次交接并回读', async () => {
      const result = await nfs.shareAppReport(handoffId, 'canceled')
      assert(result.accepted && result.delivery_state === 'canceled', 'cancel_unconfirmed')
      const item = await nfs.shareHandoff(handoffId)
      assert(!item?.open, 'still_open')
      handoffId = null
    })
    const registered = await test('HomeStation 专用接口登记两张原图', async () => {
      for (const ref of refs) {
        const r = await station.call('object.register', { objId: ref.id })
        assert(r?.objId === ref.id && r.object?.size === ref.size && r.object.mime === 'image/webp', 'register_mismatch')
      }
      return true
    })
    if (registered) await test('私有草稿回读，图序、文案与未发布状态一致', async () => {
      const attachments = refs.map((ref, i) => ({
        id: crypto.randomUUID(), kind: 'image', name: 'Flux-0' + (i + 1) + '.webp', object: ref.id, status: 'uploaded',
      }))
      const input = { text: caption, attachments, link: null, tags: [], userStatus: null, audience: { kind: 'friends' }, zoneFeed: false }
      const draft = await station.call('drafts.save', { draft: { mode: 'post', input } })
      draftId = draft?.id
      assert(draftId && draft.state === 'draft' && draft.input?.text === caption, 'draft_mismatch')
      const read = await station.call('drafts.get', { id: draftId })
      assert(read?.state === 'draft' && read.input?.text === caption && read.input.attachments?.length === 2 &&
        refs.every((ref, i) => read.input.attachments[i].object === ref.id), 'draft_read_mismatch')
    })
  } finally {
    if (handoffId) await test('再次检查并结束未完成的测试交接', async () => {
      if ((await nfs.shareHandoff(handoffId))?.open) {
        assert((await nfs.shareAppReport(handoffId, 'canceled')).accepted, 'cancel_unconfirmed')
      }
    })
    if (draftId) await test('移除测试草稿', async () => {
      const read = await station.call('drafts.get', { id: draftId })
      assert(read?.state === 'draft' && read.input?.text === caption, 'draft_changed')
      await station.call('drafts.delete', { id: draftId })
      assert(!await station.call('drafts.get', { id: draftId }), 'draft_remaining')
    })
    if (nfs.sessionId) await test('关闭本次 NFSP 会话', () => nfs.bye())
    for (const ref of refs) await test('清理 Flux 临时绑定', async () => {
      const current = await files.get(bucketId, ref.key)
      assert(current?.obj_id === ref.id && current.version === ref.version, 'file_changed')
      await files.delete(bucketId, ref.key, { ifMatch: ref.id })
    })
  }
}
await test('本机分享验证全部完成', async () => {
  await main()
  assert(!process.exitCode, 'partial_failure')
})
