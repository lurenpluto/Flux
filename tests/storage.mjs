import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { syncUI } from './sync-ui.mjs'
import { Library } from '../web/library.js'
import { services } from '../web/platform.js'
import { fromIdea, fromImage, start } from '../web/recipe.js'
import { bucket, buckyos, ndm, ndn } from '../dist/sdk/browser.mjs'

const app = 'flux.lurenpluto.bns.did'
const user = 'alice'
const binary = process.env.FLUX_NFS_BIN || '/opt/buckyos/bin/nfs-server/nfs_server'
const spec = JSON.parse(await readFile('dapp_meta/app.json', 'utf8')).service_config_tips
const root = await mkdtemp(join(tmpdir(), 'flux-storage-'))
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
function session(sub, fixture = false) {
  const claims = {
    sub,
    iss: 'verify-hub',
    exp: Math.floor(Date.now() / 1000) + 900,
    ...(fixture
      ? { appid: 'control-panel', target_kind: 'system' }
      : { appid: app, app_instance_id: app + '@' + sub, app_owner_user_id: sub, target_kind: 'app' }),
    principal_kind: 'user',
    token_use: 'session',
    sudo: false,
  }
  const input = encode({ alg: 'EdDSA', typ: 'JWT' }) + '.' + encode(claims)
  return input + '.' + sign(null, Buffer.from(input), privateKey).toString('base64url')
}
const port = createServer()
port.listen(0, '127.0.0.1')
await once(port, 'listening')
const address = '127.0.0.1:' + port.address().port
const endpoint = 'http://' + address
port.close()
await once(port, 'close')
const token = session(user, true)
const clientFor = (sessionToken) =>
  new bucket.BucketClient(new buckyos.kRPCClient(endpoint + '/kapi/nfs-server', sessionToken), {
    dataPlaneBase: endpoint,
    sessionTokenProvider: () => sessionToken,
  })
let service
async function launch() {
  service = spawn(binary, [
    '--data-dir',
    join(root, 'state'),
    '--export',
    'home=' + join(root, 'files'),
    '--named-store',
    join(root, 'objects'),
    '--bucket-specs',
    join(root, 'specs.json'),
    '--auth-test-config',
    join(root, 'auth.json'),
    '--debug-api',
    '--listen',
    address,
    '--log-level',
    'warn',
  ], { stdio: ['ignore', 'ignore', 'ignore'] })
  await once(service, 'spawn')
  for (let i = 0; i < 100 && service.exitCode === null; i++) {
    try {
      await fetch(endpoint)
      return
    } catch {
      await wait(60)
    }
  }
  throw Error('测试用 nfs_server 未启动')
}
async function stop() {
  if (!service?.pid || service.exitCode !== null || service.signalCode !== null) return
  const done = once(service, 'exit')
  service.kill()
  const timeout = setTimeout(() => service.kill('SIGKILL'), 3000)
  try {
    await done
  } finally {
    clearTimeout(timeout)
  }
}

try {
  await mkdir(join(root, 'files'))
  await writeFile(join(root, 'specs.json'), JSON.stringify({ [app]: spec }))
  await writeFile(
    join(root, 'auth.json'),
    JSON.stringify({ public_key: publicKey.export({ format: 'jwk' }).x, zone_owner: user }),
  )
  await launch()
  const client = clientFor(token)
  const objects = bucket.userBucketId(app, user, 'objects')
  const value = { schema: 'flux.probe.v1', text: '星夜' }
  const [id, text] = ndn.buildNamedObjectByJson('jobj', value)
  const key = 'probe/test'
  try {
    await ndm.putObject({ obj_id: String(id), obj_data: text }, { endpoint, sessionToken: session(user) })
    console.log('独立服务接受应用身份登记')
  } catch (e) {
    if (e.status !== 403 || e.errorCode !== 'permission_denied') throw e
    console.log('独立服务未授予测试应用身份登记权限（403），后续读写使用临时 Control Panel 测试会话')
  }
  await ndm.putObject({ obj_id: String(id), obj_data: text }, { endpoint, sessionToken: token })
  const first = await client.put(objects, { key, obj_id: String(id), if_none_match: '*' })
  assert.equal((await client.listObjects(objects, { prefix: 'probe/' })).items[0].obj_id, String(id))
  assert.deepEqual(await (await client.fetchObject(objects, key)).json(), value)
  await assert.rejects(client.put(objects, { key, obj_id: String(id), if_version: first.version + 1 }), {
    code: 'precondition_failed',
  })
  await assert.rejects(clientFor(session('bob')).fetchObject(objects, key))
  console.log('PASS 隔离测试会话的原生对象写入、读取、条件写和跨用户隔离')
  const api = () =>
    services(
      {
        getZoneHostName: () => 'flux.test',
        getAccountInfo: () => ({ user_id: user, session_token: token }),
        getBucketClient: () => clientFor(token),
        getZoneServiceURL: () => endpoint + '/kapi/nfs-server',
      },
      bucket,
      user,
      ndn,
    )
  const device = (os = api(), rows = []) => new Library({ replace: async () => {} }, os, rows)
  assert.deepEqual(await api().remote.audit(), { series: 0, history: 0, draft: 0, deleted: 0, ai: 0 })
  const a = device(), b = device()
  const legacy = { id: crypto.randomUUID(), kind: 'series', date: 10, name: '旧版', recipe: start() }
  const oldBucket = bucket.userBucketId(app, user, 'series')
  await client.putBytes(oldBucket, 'versions/' + legacy.id + '.json', JSON.stringify(legacy), {
    contentType: 'application/json',
  })
  const photo = 'data:image/jpeg;base64,' +
    Buffer.from([255, 216, 12, 34, 56, 78, 255, 217]).toString('base64')
  const recipe = fromImage(photo, ['#123456'], '9:16', '雪夜')
  const history = { id: crypto.randomUUID(), kind: 'history', recipe, date: 11, star: true }
  const saved = { id: crypto.randomUUID(), kind: 'series', date: 12, name: '雪夜', recipe }
  const draft = { id: 'draft', kind: 'draft', snapshot: history.id, recipe }
  for (const row of [draft, history, saved]) await a.edit(row)
  await a.sync()
  assert.equal(a.pending, 0)
  await b.sync()
  assert.equal(b.records.length, 3)
  assert.equal(b.rows.get('draft').recipe.photo, photo)
  assert.equal(b.rows.get(history.id).star, true)
  const assets = bucket.userBucketId(app, user, 'assets')
  assert.equal((await client.listObjects(assets, { prefix: 'images/' })).items.length, 1)
  const workId = b.rows.get(saved.id).rev.obj_id
  const work = await (await client.fetchObject(objects, 'works/' + workId)).json()
  assert.equal(String(ndn.buildNamedObjectByJson('jobj', work)[0]), workId)
  assert(work.prompts.video.reference.zh)
  assert(!JSON.stringify(work).includes(';base64,'))
  console.log('PASS 旧系列迁移、两端读取、原生作品对象、图片去重和校验')
  await a.edit({ ...draft, recipe: fromIdea('甲') })
  await b.edit({ ...draft, recipe: fromIdea('乙') })
  await Promise.all([a.sync(), b.sync()])
  const loser = a.conflicts.size ? a : b
  const other = loser === a ? b : a
  assert.equal(loser.conflicts.size, 1)
  assert.equal(other.conflicts.size, 0)
  await loser.resolve(loser.conflicts.get('draft'), 'both')
  await loser.sync()
  await other.sync()
  assert.deepEqual(
    new Set([other.rows.get('draft').recipe.idea, other.records.find((r) => r.recipe.idea)?.recipe.idea]),
    new Set(['甲', '乙']),
  )
  console.log('PASS 并发写草稿、双版本恢复')
  await a.edit({ id: legacy.id, kind: 'series', deleted: true })
  await a.edit({ ...saved, id: crypto.randomUUID(), parent: workId, recipe: fromIdea('冬天') })
  await a.sync()
  await stop()
  await launch()
  const after = device()
  await after.sync()
  assert.equal(after.rows.get(legacy.id).deleted, true)
  assert.equal(after.records.find((r) => r.recipe.idea === '冬天').parent, workId)
  assert.equal(after.rows.get(saved.id).recipe.photo, photo)
  console.log('PASS 存储服务重启后图片、作品来源和删除标记留存，旧版备份不会复活')
  await syncUI(endpoint, token, api().scope)
  const audit = await api().remote.audit()
  assert.equal(audit.ai, 4)
  assert(audit.deleted >= 2 && audit.series >= 2 && audit.draft === 1)
  const before = await api().remote.heads()
  await assert.rejects(api().remote.read(history.id, before.get(saved.id)), /内容校验/)
  const pageSize = 105
  for (let n = 0; n < pageSize; n += 15) {
    const ops = Array.from(
      { length: 15 },
      () => ({ op: 'put', key: 'entries/' + crypto.randomUUID(), obj_id: String(id), if_none_match: '*' }),
    )
    await client.batch(objects, ops)
  }
  const paged = await api().remote.heads()
  assert.equal(paged.size, before.size + pageSize)
  await assert.rejects(api().remote.audit(), /校验失败/)
  console.log('PASS 索引分页、只读核验和损坏绑定检测')
} finally {
  await stop()
  await rm(root, { recursive: true, force: true })
}
