import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { spawn } from 'node:child_process'
import { fixtureSession } from './fixture-session.mjs'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { syncUI } from './sync-ui.mjs'
import { readOutput } from '../web/media.js'
import { Library } from '../web/library.js'
import { services } from '../web/platform.js'
import { defaultPoetry } from '../web/scenes.js'
import { fromIdea, fromImage, start } from '../web/recipe.js'
import { bucket, buckyos, ndm, ndn } from '../dist/sdk/browser.mjs'

const app = 'flux.lurenpluto.bns.did'
const user = 'alice'
const binary = process.env.FLUX_NFS_BIN || '/opt/buckyos/bin/nfs-server/nfs_server'
const manifest = JSON.parse(await readFile('dapp_meta/app.json', 'utf8'))
const spec = { ...manifest.service_config_tips, show_name: manifest.show_name }
const root = await mkdtemp(join(tmpdir(), 'flux-storage-'))
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const session = fixtureSession.bind(null, privateKey, app)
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

async function verifyProjection(client, row, key) {
  const assets = bucket.userBucketId(app, user, 'assets')
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' }
  const request = async (method, options = {}) => {
    const res = await fetch(endpoint + '/nfs/v1/' + method, {
      headers, method: 'POST', body: JSON.stringify({ args: {}, ...options }),
    })
    const reply = await res.json()
    assert.equal(reply.ok, true, method + ' ' + JSON.stringify(reply.error))
    return reply.result
  }
  const { session } = await request('hello')
  const path = '/home/' + user + '/Apps/Flux/assets/' + key
  const info = await request('stat', { session, at: { realm: 'dfs', path }, want: ['base', 'ident', 'access'] })
  assert(info.flags.includes('read_only'))
  const read = info.access_urls.find((item) => item.kind === 'read')
  const res = await fetch(new URL(read.url, endpoint), { headers })
  assert.equal(res.status, 200)
  const bytes = new Uint8Array(await res.arrayBuffer())
  assert.equal(bytes.length, row.file.size)
  assert.equal(Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex'), row.file.sha256)
  assert.equal((await client.get(assets, key)).obj_id, row.file.obj_id)
  console.log('PASS 文件管理器投影 /home/alice/Apps/Flux/assets/' + key.split('/')[0] + ' · 只读、路径与原件校验')
}

async function suite() {
  await mkdir(join(root, 'files', user), { recursive: true })
  await writeFile(
    join(root, 'specs.json'),
    JSON.stringify({
      [app]: process.argv.includes('--tiny') ? { ...spec, storage_quota_mib: 6 } : spec,
      aicc: {
        storage_quota_mib: 128,
        buckets: { outputs: { kind: 'data', data_policy: 'temp', default_ttl_days: 7 } },
      },
    }),
  )
  await writeFile(
    join(root, 'auth.json'),
    JSON.stringify({ public_key: publicKey.export({ format: 'jwk' }).x, zone_owner: user }),
  )
  await launch()
  const client = clientFor(token)
  const series = bucket.userBucketId(app, user, 'series')
  if (process.argv.includes('--share') || process.argv.includes('--daily')) {
    await client.grant(series, { grantee: { kind: 'app', id: app }, prefix: 'media/v1/renders/', actions: ['read', 'write'] })
  }
  if (process.argv.includes('--share')) {
    const { shareProtocol } = await import('./share-protocol.mjs')
    return shareProtocol({
      token, client: clientFor(session(user)), endpoint, app, user, bucketId: series,
    })
  }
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
  const api = (bucketClient = clientFor(token)) =>
    services(
      {
        getZoneHostName: () => process.argv.includes('--daily') ? 'test.example' : 'flux.test',
        getAccountInfo: () => ({ user_id: user, session_token: token }),
        getBucketClient: () => bucketClient,
        getZoneServiceURL: () => endpoint + '/kapi/nfs-server',
      },
      bucket,
      user,
      ndn,
      ndm,
    )
  if (process.argv.includes('--daily')) {
    const { dailyTest } = await import('./daily-integration.mjs')
    const assets = bucket.userBucketId(app, user, 'assets')
    await client.grant(assets, { grantee: { kind: 'app', id: app }, prefix: 'renders/', actions: ['read', 'write'] })
    const appToken = session(user, false, 'app')
    const proof = async (auth, obj_id) => {
      const res = await fetch(endpoint + '/ndm/v1/store/get_object', {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth },
        body: JSON.stringify({ obj_id }),
      })
      await res.body?.cancel()
      return res.status
    }
    const key = 'renders/owner.webp'
    const owner = await client.putBytes(assets, key, await readFile('web/scenes/snow.webp'), { contentType: 'image/webp' })
    assert.equal((await clientFor(appToken).get(assets, key)).obj_id, owner.obj_id)
    assert.equal(await proof(appToken, owner.obj_id), 403)
    await dailyTest(api(), endpoint, token, appToken, syncUI, session(user, false, 'assertion'))
    const store = api().remote.daily
    const plan = (await store.plans()).find((p) => p.name === '每日星光')
    const [r] = await store.runs(plan)
    const row = await store.entry(r.image.id)
    await verifyProjection(client, row, r.archive)
    assert.equal(await proof(appToken, row.file.obj_id), 200)
    assert.equal(await proof(session(user), row.file.obj_id), 200)
    assert.equal(await proof(session('bob', true), row.file.obj_id), 403)
    console.log('PASS 原图由脚本会话直接写入，脚本和本人网页通过 NDM 对象核验，只有桶权限或其他账号无法读取')
    return
  }
  const device = (os = api(), rows = []) => new Library({ replace: async () => {}, replaceMany: async () => {} }, os, rows)
  assert.deepEqual(await api().remote.audit(), { series: 0, history: 0, draft: 0, deleted: 0, ai: 0, scene: 0 })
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
  assert.equal((await client.listObjects(assets, { prefix: 'images/' })).items.length, 0)
  assert.equal((await client.listObjects(oldBucket, { prefix: 'media/v1/images/' })).items.length, 1)
  const probe = clientFor(token)
  const fetchObject = probe.fetchObject.bind(probe)
  let photoReads = 0
  probe.fetchObject = async (bucketId, path, ...args) => {
    if (path.startsWith('media/v1/images/')) photoReads++
    return fetchObject(bucketId, path, ...args)
  }
  const parallel = api(probe).remote
  const copies = await Promise.all([history, saved].map((entry) => parallel.read(entry.id, b.rows.get(entry.id).rev)))
  assert.equal(photoReads, 1)
  assert.ok(copies.every((copy) => copy.recipe.photo === photo))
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
  const temp = bucket.userBucketId('aicc', user, 'outputs')
  const sourceKey = app + '/result/snow.webp'
  const picture = await client.putBytes(temp, sourceKey, await readFile('web/scenes/snow.webp'), {
    contentType: 'image/webp',
    if_none_match: '*',
  })
  const outputKey = app + '/' + picture.obj_id.slice(7, 23) + '/image-0'
  await client.copy({ src_bucket_id: temp, src_key: sourceKey, dst_bucket_id: temp, dst_key: outputKey })
  await client.delete(temp, sourceKey)
  const appSession = session(user)
  const reader = clientFor(appSession)
  const load = () =>
    readOutput({ getBucketClient: () => reader }, bucket, app, user, () => ({ user_id: user }), {
      resource: { kind: 'named_object', obj_id: picture.obj_id },
    })
  await assert.rejects(load(), /未授权/)
  await client.grant(temp, { grantee: { kind: 'app', id: app }, prefix: app + '/', actions: ['read'] })
  await assert.rejects(reader.listObjects(temp, { prefix: app + '/' }), { code: 'permission_denied' })
  const direct = await fetch(endpoint + '/ndm/proxy/v1/read/object/open', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + appSession },
    body: JSON.stringify({ obj_id: picture.obj_id }),
  })
  assert.equal(direct.status, 403)
  const raw = await load()
  assert.deepEqual(Buffer.from(await raw.arrayBuffer()), await readFile('web/scenes/snow.webp'))
  console.log('PASS 复现应用身份裸读 403 与列表权限拒绝，仅凭 AICC 目录 read 权限取回同一张原图')
  const large = await syncUI(endpoint, token, api().scope, { id: picture.obj_id, key: outputKey }, appSession)
  await client.delete(temp, outputKey)
  await stop()
  await launch()
  const restored = device()
  await restored.sync()
  const works = restored.records.filter((r) => r.picture)
  assert.equal(works.length, 15)
  const card = works.find((r) => r.name === '诗卡集')
  const sourcePicture = works.find((r) => r.rev.obj_id === card.parent)
  assert.equal(sourcePicture.name, '山行')
  assert.equal(card.base.obj_id, sourcePicture.file.obj_id)
  assert.notEqual(card.file.obj_id, card.base.obj_id)
  assert.equal(card.picture.taskId, null)
  assert.equal(card.file.mime, 'image/png')
  assert.equal(card.card.layout, 'moon')
  assert.deepEqual(card.card.excerpt, [2, 3])
  const cardDoc = await (await client.fetchObject(objects, 'works/' + card.rev.obj_id)).json()
  assert.equal(cardDoc.schema, 'flux.card.v1')
  assert.equal((await client.get(objects, 'cards/' + card.id)).obj_id, card.rev.obj_id)
  await assert.rejects(client.get(objects, 'entries/' + card.id), {code:'no_such_key'})
  assert.equal((await api().remote.read(card.id, {obj_id:card.rev.obj_id})).file.obj_id, card.file.obj_id)
  await api().remote.verifyPicture(card)
  assert.equal(cardDoc.card.seal, '见山')
  const poems = works.filter((r) => r.name === '山行')
  assert.equal(poems.length, 4)
  assert(poems.every((r) => r.recipe.idea.includes('霜叶红于二月花') && r.picture.prompt.includes('绘制规则仅限本场景')))
  assert.equal(restored.scenes.find((r) => r.name === '同步测试 · 诗画').template.count, 4)
  const board = works.filter((r) => r.name === '茶杯里的云鲸')
  assert.equal(board.length, 4)
  assert.equal(new Set(board.map((r) => r.picture.batch)).size, 1)
  assert.equal(new Set(board.map((r) => r.picture.prompt)).size, 4)
  assert.match(board.find((r) => r.picture.index === 2).recipe.fields.motion.zh, /移焦到杯沿/)
  const scene = works.find((r) => r.picture.taskId === 'initial')
  assert.equal(works.filter((r) => r.parent === scene.rev.obj_id).length, 2)
  const aliases = await client.listObjects(assets, { prefix: 'Pictures/' })
  const cardAlias = aliases.items.find((i) => i.key.includes(card.id))
  assert.equal(cardAlias.obj_id, card.file.obj_id)
  await verifyProjection(client, card, cardAlias.key)
  const renamed = works.find((r) => r.name === '山城新作')
  assert.equal(renamed.picture.taskId, 'remix')
  const versions = aliases.items.filter((file) => file.key.includes(renamed.id))
  assert.deepEqual(versions.map((file) => file.key.split('/')[1]).sort(), ['山城新作', '附图再创作'].sort())
  assert(versions.every((v) => v.obj_id === renamed.file.obj_id))
  assert.equal(aliases.items.length, works.length + 1)
  assert.equal(new Set(aliases.items.map((file) => file.key.split('/').at(-1))).size, works.length)
  console.log('PASS 生图后系列改名，服务重启后同一作品的两个归档路径仍指向同一原件')
  const alias = aliases.items.find((i) => i.key.includes(scene.id)).key
  await verifyProjection(client, scene, alias)
  await client.delete(assets, alias)
  await api().remote.verifyPicture(scene)
  const day = new Date(scene.date).toISOString().slice(0, 10)
  await client.putBytes(assets, alias, new Uint8Array([5]), { if_none_match: '*' })
  await assert.rejects(api().remote.archiveMedia(scene, day), /同名文件/)
  assert.equal((await client.get(assets, alias)).size, 1)
  await client.delete(assets, alias)
  assert.equal(await api().remote.archiveMedia(scene, day), alias)
  console.log('PASS 删除目录项不影响原作，整理旧作不覆盖冲突并可补齐')
  await assert.rejects(api().remote.verifyPicture({ ...scene, rev: board[0].rev }), /作品版本已变化/)
  const downloaded = await api().remote.original(scene.file)
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), await readFile('web/scenes/snow.webp'))
  console.log('PASS AICC 临时输出移除与存储重启后，' + works.length + ' 张作品、原图与派生关系完整')
  const video = restored.records.find((r) => r.video?.taskId === 't-film')
  assert.equal(restored.records.find((r) => r.video?.taskId === 't-pair').video.route.model, 'direct@studio')
  assert.equal(video.name, '茶杯里的云鲸')
  assert.equal(video.video.taskId, 't-film')
  assert.equal(video.video.shots.length, 4)
  assert.equal(video.video.actual, 'movie@studio')
  assert.equal(video.video.usage.video_seconds, 8)
  assert.equal(video.video.usage.total_tokens, 2345)
  assert.equal(video.parent, board.find((r) => r.picture.index === 1).rev.obj_id)
  assert.doesNotMatch(JSON.stringify(video), /signed-output/)
  assert.equal(video.video.duration, 1)
  const remote = api().remote
  const film = await remote.original(video.file)
  const copy = await remote.original(large)
  assert.equal(copy.size, film.size + 32 * 1024 * 1024)
  assert.equal(copy.type, film.type)
  console.log('PASS 视频重启回读、分镜引用、计量和大于 32 MiB 的 NDM 分块上传与校验')
  const privateItems = (await client.listObjects(oldBucket, { prefix: 'media/v1/' })).items
  const rawFile = privateItems.find((item) => item.obj_id === scene.file.obj_id)
  const movie = privateItems.find((item) => item.obj_id === video.file.obj_id)
  const preview = privateItems.find((item) => item.obj_id === work.asset.obj_id)
  const clips = (await client.listObjects(assets, { prefix: 'Videos/' })).items
  const clip = clips.find((item) => item.key.includes(video.id))
  await verifyProjection(client, video, clip.key)
  const internal = (await client.listObjects(assets)).items.filter((item) => !/^(Videos|Pictures)\//.test(item.key))
  if (process.argv.includes('--tiny')) {
    assert(internal.some((item) => item.key.startsWith('Resources/videos/') && item.obj_id === large.obj_id))
    assert(internal.every((item) => item.key.startsWith('Resources/')))
    console.log('PASS 应用空间不足，大视频保存到文档区 Resources，可完整回读')
  } else assert.equal(internal.length, 0)
  const legacyKey = (item) => item.key.slice('media/v1/'.length)
  for (const item of [rawFile, movie, preview]) {
    await client.copy({
      src_bucket_id: oldBucket, src_key: item.key, dst_bucket_id: assets, dst_key: legacyKey(item),
    })
    await client.delete(oldBucket, item.key)
  }
  await client.delete(assets, clip.key)
  const legacyApi = api().remote
  assert.equal((await legacyApi.read(saved.id, b.rows.get(saved.id).rev)).recipe.photo, photo)
  assert.equal((await legacyApi.original(scene.file)).size, scene.file.size)
  assert.equal((await legacyApi.original(video.file)).size, video.file.size)
  await client.delete(assets, alias)
  await client.putBytes(assets, alias, new Uint8Array([1]))
  await assert.rejects(legacyApi.organize(scene, day), /同名文件/)
  assert.equal((await client.get(assets, legacyKey(rawFile))).obj_id, rawFile.obj_id)
  await client.delete(assets, alias)
  assert.equal(await legacyApi.organize(scene, day), 1)
  assert.equal(await legacyApi.organize(scene, day), 0)
  const videoDay = new Date(video.date).toISOString().slice(0, 10)
  await client.copy({
    src_bucket_id: assets, src_key: legacyKey(movie), dst_bucket_id: oldBucket, dst_key: movie.key,
  })
  assert.equal(await legacyApi.organize(video, videoDay), 1)
  const competing = clientFor(token)
  const remove = competing.delete.bind(competing)
  competing.delete = async (id, key, options) => {
    assert.equal(key, legacyKey(preview))
    await client.putBytes(assets, key, new Uint8Array([2]))
    return remove(id, key, options)
  }
  await assert.rejects(api(competing).remote.organize(b.rows.get(saved.id)), { code: 'precondition_failed' })
  assert.equal((await client.get(assets, legacyKey(preview))).size, 1)
  await client.copy({
    src_bucket_id: oldBucket, src_key: preview.key, dst_bucket_id: assets, dst_key: legacyKey(preview),
  })
  assert.equal(await legacyApi.organize(b.rows.get(saved.id)), 1)
  for (const item of [rawFile, movie, preview]) {
    assert.equal((await client.get(oldBucket, item.key)).obj_id, item.obj_id)
    await assert.rejects(client.get(assets, legacyKey(item)), { code: 'no_such_key' })
  }
  await client.delete(oldBucket, rawFile.key)
  assert.equal((await api().remote.original(scene.file)).size, scene.file.size)
  assert.equal((await client.get(assets, clip.key)).obj_id, video.file.obj_id)
  console.log('PASS 旧图、参考图和视频仅在校验后整理，遇到冲突保留原件，支持中断恢复和归档回读')
  if (process.argv.includes('--tiny')) {
    const remaining = 6 * 1024 * 1024 - (await client.stat(oldBucket)).unique_bytes
    await client.putBytes(oldBucket, 'fill', new Uint8Array(remaining - 1024))
    await client.copy({ src_bucket_id: assets, src_key: alias, dst_bucket_id: assets, dst_key: legacyKey(rawFile) })
    await assert.rejects(api().remote.organize(scene, day), { code: 'quota_exceeded' })
    assert.equal((await client.get(assets, legacyKey(rawFile))).obj_id, scene.file.obj_id)
    const extra = 'data:image/jpeg;base64,' + Buffer.alloc(64000, 5).toString('base64')
    const extraRecipe = fromImage(extra, ['#234567'], '9:16', '素材空间测试')
    const payload = await api().remote.prepare({ ...history, recipe: extraRecipe })
    const ref = JSON.parse(payload.obj_data).asset
    assert.equal((await client.get(assets, 'Resources/images/' + ref.sha256 + '.jpg')).obj_id, ref.obj_id)
    console.log('PASS 空间不足时中止旧图整理、保留原件，新参考图回退到文档区')
  }
  const left = device(), right = device()
  await left.sync()
  const template = defaultPoetry(recipe)
  template.rules.mood = { mode: 'input' }
  const poetry = await left.saveScene({ name: '秋日诗画', template, photo })
  await left.sync()
  await right.sync()
  const readScene = right.rows.get(poetry.id)
  assert.equal(readScene.photo, photo)
  assert.deepEqual(readScene.template, template)
  const firstVersion = readScene.rev.obj_id
  const pinned = 'scene-versions/' + firstVersion
  const object = await (await client.fetchObject(objects, 'scenes/' + poetry.id)).json()
  assert.equal(object.schema, 'flux.scene.v1')
  assert.deepEqual(object.author, work.author)
  assert.equal(String(ndn.buildNamedObjectByJson('jobj', object)[0]), firstVersion)
  assert.equal(object.asset.obj_id, work.asset.obj_id)
  assert.equal(object.recipe, undefined)
  assert(!JSON.stringify(object).includes(';base64,'))
  assert(!right.records.some((r) => r.id === poetry.id))
  await left.saveScene({ ...readScene, name: '秋山甲' }, left.rows.get(poetry.id))
  await right.saveScene({ ...readScene, name: '秋山乙' }, readScene)
  await left.sync()
  await right.sync()
  const conflict = right.conflicts.get(poetry.id)
  assert.equal(conflict.remote.name, '秋山甲')
  await right.resolve(conflict, 'both')
  await right.sync()
  await left.sync()
  const duplicate = left.scenes.find((r) => r.name.includes('秋山乙'))
  assert(duplicate && duplicate.id !== poetry.id)
  await left.saveScene(null, left.rows.get(poetry.id))
  await left.sync()
  await right.sync()
  assert(right.rows.get(poetry.id).deleted)
  assert.equal(right.rows.get(duplicate.id).photo, photo)
  assert.equal((await client.get(objects, pinned)).obj_id, firstVersion)
  assert.equal((await client.get(objects, 'works/' + workId)).obj_id, workId)
  console.log('PASS 独立场景对象、共享风格原件、并发编辑、保留两份和移除后历史版本绑定')
  const audit = await api().remote.audit()
  assert(audit.scene >= 1)
  assert.equal(audit.ai, 8)
  assert.equal(restored.rows.get('ai-caption').choice.policy.local_only, true)
  assert.equal(restored.rows.get('ai-captionVision').choice.model, 'visual@studio')
  assert.equal(restored.rows.get('ai-captionVision').choice.skill.text, '保留季节的变化。')
  const oldPrefs = await client.listObjects(objects, { prefix: 'preferences/' })
  assert(!oldPrefs.items.some((r) => r.key.includes('ai-caption')))
  assert(audit.deleted >= 2 && audit.series >= 2 && audit.draft === 1)
  const cards = device()
  await cards.sync()
  await cards.renameSeries('诗卡集', '秋天的诗卡')
  await cards.sync()
  assert.equal(cards.rows.get(card.id).rev.card, true)
  await cards.edit({ kind:'series', id:card.id, deleted:true })
  await cards.sync()
  const marker = await (await client.fetchObject(objects, 'cards/' + card.id)).json()
  assert.equal(marker.schema, 'flux.deleted.v1')
  assert.equal((await client.get(objects, 'works/' + card.rev.obj_id)).obj_id, card.rev.obj_id)
  console.log('PASS 诗卡走独立索引，旧版作品列表不受影响，改名与移除保留旧版和底图')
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
}

try {
  await suite()
} finally {
  await stop()
  await rm(root, { recursive: true, force: true })
}
