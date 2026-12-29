import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { fixtureSession } from './fixture-session.mjs'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { bucket, buckyos } from '../dist/sdk/browser.mjs'
import { station, publisher } from '../web/station.js'
import { fullPoem } from '../web/daily-poem.js'
import { poems } from '../web/poems.js'

const output = resolve('test-results')
const desktop = resolve(process.env.FLUX_DESKTOP || '../buckyos/src/frame/desktop')
const { chromium } = createRequire(import.meta.url)(join(desktop, 'node_modules/@playwright/test'))
const binary = process.env.FLUX_HOMESTATION_BIN || '/opt/buckyos/bin/homestation/homestation'
const nfs = process.env.FLUX_NFS_BIN || '/opt/buckyos/bin/nfs-server/nfs_server'
const specs = JSON.parse(execFileSync(binary, ['--bucket-specs']))
const app = 'flux.lurenpluto.bns.did'
specs[app] = JSON.parse(await readFile('dapp_meta/app.json')).service_config_tips
const root = await mkdtemp(join(tmpdir(), 'flux-station-'))
const path = (file) => join(root, file)
const children = []
async function launch(bin, args, options = {}) {
  const port = createServer().listen(0, '127.0.0.1')
  await once(port, 'listening')
  const address = '127.0.0.1:' + port.address().port
  port.close()
  await once(port, 'close')
  const proc = spawn(bin, args(address), { cwd: root, stdio: ['ignore', 'ignore', 'inherit'], ...options })
  await once(proc, 'spawn')
  children.push(proc)
  const url = 'http://' + address
  for (let i = 0; i < 150 && proc.exitCode === null; i++) {
    if (await fetch(url).catch(() => false)) return url
    await wait(100)
  }
  throw Error('未能启动 ' + bin)
}

let vite, browser, page
try {
  await mkdir('test-results', { recursive: true })
  await mkdir(path('files'))
  await mkdir(path('station'))
  await writeFile(path('specs.json'), JSON.stringify(specs))
  const user = 'alice', did = 'did:bns:alice'
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const token = fixtureSession(privateKey, app, user, true)
  await writeFile(path('auth.json'), JSON.stringify({ public_key: publicKey.export({ format: 'jwk' }).x, zone_owner: user }))
  const store = await launch(nfs, (address) => [
    '--data-dir', path('state'), '--export', 'home=' + path('files'), '--named-store', path('objects'),
    '--bucket-specs', path('specs.json'), '--listen', address, '--log-level', 'error',
  ])
  const config = {
    owner: did, user, zone: 'flux.test', nfs_server: store, workers: false, spider: false,
    private_key_pem: generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }),
    tokens: { [token]: { principal: user, did } },
  }
  await writeFile(path('config.json'), JSON.stringify(config))
  const backend = await launch(binary, (address) => [
    '--config', path('config.json'), '--data-dir', path('station'), '--listen', address, '--log-level', 'warn',
  ])
  const rpc = new buckyos.kRPCClient(backend + '/kapi/homestation', token)
  const client = new bucket.BucketClient(new buckyos.kRPCClient(store + '/kapi/nfs-server', token), {
    dataPlaneBase: store, sessionTokenProvider: () => token,
  })
  const assets = bucket.userBucketId(app, user, 'assets')
  const rows = []
  const targets = new Map()
  async function upload(name, mime, bytes) {
    const { obj_id } = await client.putBytes(assets, name, bytes, { contentType: mime, if_none_match: '*' })
    const proof = await fetch(store + '/ndm/v1/store/get_object', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ obj_id }),
    })
    assert.equal(proof.status, 200)
    const target = await rpc.call('object.upload_target', { name })
    await client.copy({ src_bucket_id: assets, src_key: name, dst_bucket_id: target.bucketId, dst_key: target.key })
    const registered = await rpc.call('object.register', { objId: obj_id, key: target.key })
    assert.equal(registered.objId, obj_id)
    assert.equal(registered.object.mime, mime)
    assert.equal(registered.object.size, bytes.length)
    targets.set(obj_id, { ...target, name })
    return { id: crypto.randomUUID(), picture: { mime }, file: { obj_id, mime, size: bytes.length } }
  }
  for (const scene of ['snow', 'canal', 'coast', 'train']) {
    const name = scene + '.webp'
    rows.push(await upload(name, 'image/webp', await readFile('web/scenes/' + name)))
  }
  console.log('PASS 独立 NFS 和 HomeStation 确认四张 Flux 原图的对象 ID、类型与大小')
  const text = '四季的旅途 🌿 #Flux'
  const selection = rows.map((r, index) => ({
    ...r, kind: 'series', name: '旅途', rev: { obj_id: r.id }, picture: { ...r.picture, index, batch: 'demo' },
  }))
  const send = station({ getServiceRpcClient: () => ({
    call: (method, params) => rpc.call(method, method === 'object.register'
      ? { ...params, key: targets.get(params.objId).key } : params),
  }) }, { author: { zone: 'flux.test' }, verifyPicture: async () => {} }, async () => ({ session_token: token }))()
  const draft = await send('draft', selection, {
    rows: new Map(selection.map((r) => [r.id, r])), conflicts: new Map(),
  }, text, null, () => {}, new AbortController().signal)
  if (process.argv.includes('--window')) {
    const { shareWindow } = await import('./share-window.mjs')
    const endpoint = await launch(nfs, (address) => [
      '--data-dir', path('share'), '--export', 'home=' + path('files'), '--named-store', path('share-objects'),
      '--debug-api', '--auth-test-config', path('auth.json'),
      '--bucket-specs', path('specs.json'), '--listen', address, '--log-level', 'error',
    ])
    const scoped = new bucket.BucketClient(new buckyos.kRPCClient(endpoint + '/kapi/nfs-server', token), {
      dataPlaneBase: endpoint, sessionTokenProvider: () => token,
    })
    const pictures = rows.map((row) => row.file.obj_id)
    for (const id of pictures) {
      const { name } = targets.get(id)
      const source = await scoped.putBytes(assets, name, await readFile('web/scenes/' + name), {
        contentType: 'image/webp', if_none_match: '*',
      })
      assert.equal(source.obj_id, id)
      const response = await fetch(backend + '/home/' + user + '/objects/' + encodeURIComponent(id) + '/ref', {
        headers: { authorization: 'Bearer ' + token },
      })
      assert.equal(response.status, 200)
      const { bucketId, key, version } = await response.json()
      const mirror = await scoped.copy({ src_bucket_id: assets, src_key: name, dst_bucket_id: bucketId, dst_key: key })
      assert.equal(mirror.version, version)
    }
    const album = { query: new URL(draft.href).search, text, pictures }
    await shareWindow({ endpoint, token, user, app, source: rows[0].file, backend, album })
  }
  const sdk = process.env.BUCKYOS_SDK_TOOL || '/opt/buckyos/libexec/buckyos-tool'
  await mkdir(output, { recursive: true })
  execFileSync(process.env.FLUX_DENO || join(sdk, 'runtime/deno'), [
    'run', '--cached-only', '--no-lock', '--allow-read=./.local/script', '--allow-write=test-results', 'tests/poem-cards.mjs',
  ], { stdio: 'inherit' })
  const card = await upload('poem.png', 'image/png', await readFile(join(output, 'daily-poem-moon.png')))
  const { exports } = JSON.parse(await readFile(join(sdk, 'package.json')))
  const alias = Object.entries(exports).filter(([, v]) => v.import).map(([name, v]) => ({
    find: new RegExp('^buckyos' + name.slice(1) + '$'), replacement: join(sdk, v.browser?.import || v.import),
  }))
  Object.assign(process.env, { VITE_CP_USE_MOCK: 'true', VITE_ZONE_PROXY: '', VITE_NFS_PROXY: '', HS_BACKEND: backend })
  process.chdir(desktop)
  const { createServer: serve } = await import(join(desktop, 'node_modules/vite/dist/node/index.js'))
  vite = await serve({
    root: desktop, cacheDir: path('cache'), logLevel: 'error', resolve: { alias },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [desktop, sdk] } },
  })
  await vite.listen()
  const ui = 'http://127.0.0.1:' + vite.httpServer.address().port
  browser = await chromium.launch({
    headless: true, executablePath: process.env.FLUX_CHROMIUM || '/opt/buckyos/tools/bin/chromium',
  })
  page = await browser.newPage({ viewport: { width: 1240, height: 840 }, locale: 'en-US', hasTouch: true, serviceWorkers: 'block' })
  page.setDefaultTimeout(15000)
  const publications = []
  await page.route('**/*', (route) => {
    const req = route.request(), url = new URL(req.url())
    if (url.origin !== ui) return route.abort()
    if (url.pathname === '/kapi/homestation' && req.method() === 'POST') {
      const { method, params } = req.postDataJSON()
      if (method === 'publish.create') publications.push(params)
    }
    return route.continue()
  })
  const url = new URL('/homestation' + new URL(draft.href).search, ui)
  assert.deepEqual([...url.searchParams.keys()], ['draft'])
  await page.addInitScript((token) => localStorage.setItem('homestation.dev', JSON.stringify({ token })), token)
  console.log('PASS HomeStation 保存并回读本人私有图集草稿，跳转地址仅含草稿 ID')
  const get = (key) => page.getByTestId('hs-' + key)
  page.on('pageerror', (e) => console.error(e.message.slice(0, 180)))
  await page.goto(url.href)
  await get('terms-agree').or(get('publish-text')).first().waitFor({ timeout: 35000 })
  if (await get('terms-agree').isVisible()) await get('terms-agree').click()
  assert.equal(await get('publish-text').inputValue(), text)
  await get('publish-attachment').nth(3).waitFor()
  assert.equal(publications.length, 0)
  await page.screenshot({ path: join(output, 'homestation-compose.png') })
  await get('publish-submit').click()
  await get('toast').getByRole('button', { name: 'View', exact: true }).click()
  assert.equal(publications.length, 1)
  assert.deepEqual(publications[0].input.attachments.map((a) => a.object), rows.map((r) => r.file.obj_id))
  const strip = get('media-grid').last()
  await strip.waitFor()
  const items = strip.getByTestId('hs-strip-item')
  assert.equal(await items.count(), 4)
  assert(await strip.evaluate((el) => el.scrollWidth > el.clientWidth))
  for (const [index, row] of rows.entries()) {
    const item = items.nth(index)
    await item.scrollIntoViewIfNeeded()
    const image = item.locator('img[data-object="' + row.file.obj_id + '"][src]')
    await image.waitFor()
    await image.evaluate((img) => img.decode())
  }
  assert(await strip.evaluate((el) => el.scrollLeft > 0))
  await strip.evaluate((el) => el.scrollLeft = 0)
  await page.screenshot({ path: join(output, 'homestation-strip.png') })
  await items.nth(1).click()
  await get('image-preview').waitFor()
  await page.getByRole('dialog', { name: 'Image 2 of 4' }).waitFor()
  await page.locator('[data-testid="hs-image-preview"][data-status="ready"]').waitFor()
  await page.keyboard.press('ArrowRight')
  const ready = (i) => page.locator('[data-testid="hs-image-preview"][data-status="ready"][data-item-index="' + i + '"]').waitFor()
  await ready(2)
  const box = await get('image-preview').boundingBox()
  const cdp = await page.context().newCDPSession(page)
  for (let i = 0; i <= 8; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: i ? 'touchMove' : 'touchStart',
      touchPoints: [{ x: box.x + box.width * (0.82 - 0.08 * i), y: box.y + box.height / 2 }],
    })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await ready(3)
  console.log('PASS 原生 HomeStation 发布页预填且不自动发布，测试站确认后按顺序显示四图，支持横滑、打开大图、方向键和触屏切图')
  const posts = []
  const service = {
    getServiceRpcClient: () => ({
      async call(method, params) {
        if (method === 'object.register') params = { ...params, key: targets.get(params.objId).key }
        if (method === 'publish.create') posts.push(params)
        return await rpc.call(method, params)
      },
    }),
  }
  const remote = {
    author: { user },
    async verifyPicture(row) {
      const binding = await client.get(assets, row === card ? 'poem.png' : 'snow.webp')
      assert.equal(binding.obj_id, row.file.obj_id)
    },
  }
  const { publish } = publisher(service, remote, async () => {})
  const r = { id: crypto.randomUUID(), image: { id: crypto.randomUUID() },
    caption: '每日雪景。', timeline: [{ step: 'publish' }] }
  const first = await publish(rows[0], r, 'friends', async () => true)
  assert(first.entry)
  assert.deepEqual(await publish(rows[0], r, 'friends', async () => true), first)
  r.timeline.push({ step: 'publish' })
  assert.deepEqual(await publish(rows[0], r, 'friends', async () => true), first)
  assert.equal(posts.length, 2)
  assert.equal(posts[0].input.audience.kind, 'friends')
  assert.equal(posts[0].input.zoneFeed, false)
  assert.equal(posts[0].input.text, r.caption)
  assert.equal(posts[0].input.attachments[0].object, rows[0].file.obj_id)
  console.log('PASS 独立 HomeStation 协议核对、好友可见图文、同键重发与回执查询（测试站使用暂存桶登记附件）')
  const poem = fullPoem(poems.find((p) => p.title === '水调歌头·明月几时有'))
  const daily = { id: crypto.randomUUID(), image: { id: rows[1].id }, card: { id: card.id },
    caption: poem, timeline: [{ step: 'publish' }] }
  const receipt = await publish(card, daily, 'friends', async () => true)
  assert(receipt.entry && receipt.entry !== first.entry)
  const post = posts.at(-1).input
  assert.equal(post.text, poem)
  assert.equal(post.attachments.length, 1)
  assert.equal(post.attachments[0].id, card.id)
  assert.equal(post.attachments[0].object, card.file.obj_id)
  console.log('PASS 独立 HomeStation 接收后台排版的 PNG 诗卡和全诗，附件指向成品')
} catch (error) {
  if (page) {
    console.error(await page.locator('[data-testid=hs-strip-item] img').evaluateAll((imgs) =>
      imgs.map((img) => [img.dataset.object, img.naturalWidth, img.dataset.thumb])))
    console.error((await page.locator('body').innerText()).slice(-560))
    await page.screenshot({ path: join(output, 'homestation-error.png') })
  }
  throw error
} finally {
  await browser?.close()
  await vite?.close()
  for (const proc of children.reverse()) {
    if (proc.exitCode !== null || proc.signalCode !== null) continue
    const done = once(proc, 'exit')
    proc.kill()
    const timer = setTimeout(() => proc.kill('SIGKILL'), 3000)
    await done
    clearTimeout(timer)
  }
  await rm(root, { recursive: true, force: true })
}
