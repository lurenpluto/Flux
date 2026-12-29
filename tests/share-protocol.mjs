import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { NfspClient } from '/opt/buckyos/libexec/buckyos-tool/dist/node.mjs'

export async function shareProtocol({ endpoint, client, token, user, app, bucketId }) {
  const nfs = new NfspClient({ baseUrl: endpoint, sessionToken: async () => token })
  const image = await readFile('web/scenes/train.webp')
  const key = 'media/v1/renders/scene.webp'
  const file = await client.putBytes(bucketId, key, new Blob([image], { type: 'image/webp' }), {
    contentType: 'image/webp', if_none_match: '*',
  })
  assert.equal((await client.get(bucketId, key)).obj_id, file.obj_id)
  console.log('PASS 隔离 Flux 网页会话上传成品并读取私有桶，系统会话另行核对分享')
  const sourceApp = app + '@' + user
  const source = { obj_id: file.obj_id }
  try {
    const boot = await nfs.hello()
    assert.equal(boot.identity.user_id, user)
    for (const src of [source, { bucket_id: bucketId, key, version: file.version }]) {
      for (const target of ['homestation', 'messagehub']) {
        const plan = await nfs.sharePlan(src, { sourceApp, intent: 'app_handoff', target })
        assert.equal(plan.estimate.total_size, image.length)
        assert.equal(plan.target_fit.app, target)
        assert.equal(plan.target_fit.kind, 'image')
        assert.equal(plan.target_fit.mode, 'attachment')
      }
    }
    console.log('PASS 分享原图和固定桶版本，HomeStation / MessageHub 均识别为图片附件')
    if (process.argv.includes('--window')) {
      const { shareWindow } = await import('./share-window.mjs')
      await shareWindow({ endpoint, token, user, app, source })
    }
    const caption = '测试图文'
    const op = await nfs.shareAppHandoff(source, 'homestation', { sourceApp, title: 'Flux-01.webp', caption })
    const result = await nfs.waitShareOperation(op, { signal: AbortSignal.timeout(10000) })
    assert.equal(result.state, 'completed')
    const id = result.handoff.share_id
    const item = await nfs.shareHandoff(id)
    assert.equal(item.obj_id, file.obj_id)
    assert.equal(item.caption, caption)
    assert.equal(item.mode, 'attachment')
    assert.equal(item.launch.appId, 'homestation')
    assert.deepEqual(item.launch.payload, { shareId: id })
    const closed = await nfs.shareAppReport(id, 'canceled')
    assert.equal(closed.delivery_state, 'canceled')
    assert(!(await nfs.shareHandoff(id))?.open)
    console.log('PASS 隔离系统交接图片和文案，启动参数只有短 ID，取消后关闭交接')
  } finally {
    if (nfs.sessionId) await nfs.bye()
  }
}
