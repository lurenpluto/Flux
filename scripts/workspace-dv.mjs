import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { bucket, buckyos } from '/opt/buckyos/libexec/buckyos-tool/dist/node.mjs'
import { authenticate } from './deploy-ood.mjs'
import { APP } from '../web/platform.js'

const endpoint = 'http://127.0.0.1:3180'
const file = '.local/workspace-dv.log'
const lines = []
await mkdir('.local', { recursive: true, mode: 0o700 })
async function log(...values) {
  const line = [new Date().toISOString(), ...values].join(' ')
  console.log(line)
  lines.push(line)
  await writeFile(file, lines.join('\n') + '\n', { mode: 0o600 })
}
function failure(e) {
  const codes = [e?.code, e?.subcode, e?.error?.code, e?.data?.code, e?.name].filter(
    (s) => typeof s === 'string' && /^[a-z0-9_]{1,48}$/i.test(s),
  )
  const text = String(e?.message || e?.detail || e)
  return [...codes, ...['authentication-required', 'permission denied', 'forbidden', 'not found', 'session token',
    'unauthorized', 'expired', 'invalid password', 'timeout', '403', '401'].filter((s) => text.toLowerCase().includes(s))].join(' ') || 'FAILED'
}
const assert = (ok, code) => { if (!ok) throw { code } }
let stage = 'login'
async function main() {
  await log('Flux → AI Workspace · 只用内置风景图，结束后移除本次测试绑定与临时工作区')
  const { token, owner } = await authenticate({ fluxUser: true })
  const client = (name) => new buckyos.kRPCClient(endpoint + '/kapi/' + name, token, null, {
    fetcher: (url, init) => fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(25000) }),
  })
  const remote = client('aiworkspace')
  const files = new bucket.BucketClient(client('nfs-server'), {
    dataPlaneBase: endpoint, sessionTokenProvider: async () => token,
  })
  const name = 'flux-check-' + crypto.randomUUID()
  const bucketId = bucket.userBucketId(APP, owner, 'series')
  const key = 'checks/' + name + '.webp'
  const bytes = await readFile(new URL('../web/scenes/train.webp', import.meta.url))
  let created, bound
  async function rpc(method, params = {}) {
    stage = method
    const result = await remote.call(method, params)
    if (result?.ok === false || result?.error || !result) throw result?.error || result
    return result
  }
  async function unbind() {
    stage = 'remove-test-file'
    const current = await files.get(bucketId, key)
    assert(current.obj_id === bound.obj_id && current.version === bound.version, 'BINDING_CHANGED')
    await files.delete(bucketId, key, { ifMatch: current.obj_id })
    bound = null
  }
  try {
    await log('Flux app target · signed-in')
    const ws = await rpc('ws.ensure', { name, title: 'Flux · 导演台授权验证' })
    assert(ws.created === true && ws.name === name && ws.head_seq === 0, 'NEW_WORKSPACE_REQUIRED')
    created = ws.workspace_id
    const scoped = { workspace_id: created }
    const info = await rpc('ws.get_info', scoped)
    await log('ws.get_info', 'same-account=' + (info.principal === owner), 'owner=' + info.owner,
      'owned_by_caller_user=' + info.owned_by_caller_user, 'page=' + Boolean(info.public_base), 'protocol=' + info.protocol_version)
    assert(info.principal === owner && info.owner && info.owned_by_caller_user && !info.anonymous, 'WORKSPACE_IDENTITY')
    stage = 'Flux.putBytes'
    bound = await files.putBytes(bucketId, key, new Blob([bytes], { type: 'image/webp' }), {
      contentType: 'image/webp', if_none_match: '*',
    })
    const asset = await rpc('asset.import_object', { ...scoped, obj_id: bound.obj_id })
    assert(asset.object_id === bound.obj_id && asset.size === bytes.length, 'OBJECT_MISMATCH')
    await log('asset.import_object by cyfile · verified')
    const request = {
      ...scoped, epoch: ws.epoch, protocol_version: '1.3', session_id: 'flux-check',
      idempotency_key: name, origin: 'human',
      operations: [{ op: 'entity.create', entity_id: 'frame', parent_id: 'data', order_key: 'a', name: '试镜',
        type_id: 'buckyos.asset-ref', payload: { object_id: asset.object_id, file_name: 'train.webp' } }],
    }
    const receipt = await rpc('doc.commit', request)
    if (receipt.status !== 'accepted') throw receipt
    const replay = await rpc('doc.commit', request)
    assert(replay.replayed && replay.seq === receipt.seq, 'REPLAY_MISMATCH')
    await log('doc.commit · accepted, replay safe')
    await unbind()
    const r = await rpc('doc.read', { ...scoped, entity_id: 'frame' })
    assert(r.content?.payload?.object_id === asset.object_id, 'ASSET_REF')
    const stream = await rpc('asset.stream_url', { ...scoped, object_id: asset.object_id })
    assert(stream.url.startsWith('/kapi/aiworkspace/stream/'), 'STREAM_PATH')
    const res = await fetch(endpoint + stream.url, { redirect: 'error', signal: AbortSignal.timeout(20000) })
    assert(res.ok && bytes.equals(Buffer.from(await res.arrayBuffer())), 'STREAM_MISMATCH')
    await log('PASS · AI Workspace 在移除 Flux 测试绑定后可读，原图逐字节一致')
  } catch (e) {
    await log(stage, failure(e))
    process.exitCode = 1
  } finally {
    if (bound) {
      try { await unbind() } catch (e) { await log('cleanup test file', key, failure(e)); process.exitCode = 1 }
    }
    if (created) {
      try {
        await rpc('ws.delete', { workspace_id: created })
        await log('临时工作区已移到回收站')
      } catch (e) { await log('cleanup test workspace', created, failure(e)); process.exitCode = 1 }
    }
  }
}
main().catch(async (e) => {
  await log(stage, failure(e))
  process.exitCode = 1
})
