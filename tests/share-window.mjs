import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { once } from 'node:events'
import { serve } from '../scripts/serve.mjs'

const { chromium } = createRequire(import.meta.url)(
  resolve(process.env.FLUX_PLAYWRIGHT || '../buckyos/src/frame/desktop/node_modules/@playwright/test'),
)

export async function shareWindow({ endpoint, token, user, app, source, backend, album }) {
  const zone = 'studio.test'
  const parent = 'https://sys.' + zone
  const origin = 'https://flux.' + zone
  const files = serve()
  await once(files, 'listening')
  const local = 'http://127.0.0.1:' + files.address().port
  const browser = await chromium.launch({ headless: true, executablePath: process.env.FLUX_CHROMIUM || '/opt/buckyos/tools/bin/chromium' })
  const context = await browser.newContext({ locale: 'zh-CN', serviceWorkers: 'block', viewport: { width: 1180, height: 800 } })
  const p = await context.newPage()
  await context.addInitScript(() => { delete Navigator.prototype.serviceWorker })
  const requests = []
  const blank = '<!doctype html><html lang="zh-CN"><body><dialog id="share">Flux</dialog></body></html>'
  try {
    p.setDefaultTimeout(10000)
    await context.route('**/*', async (route) => {
      const req = route.request()
      const u = new URL(req.url())
      if (u.origin === origin || u.origin === parent) {
        if (u.pathname === '/') return route.fulfill({ contentType: 'text/html', body: blank })
        if (req.method() === 'GET') return route.fulfill({ response: await route.fetch({ url: local + u.pathname }) })
      }
      if (u.origin !== 'https://' + zone) return route.abort()
      const path = u.pathname
      if (path === '/1.0/identifiers/self') return route.fulfill({ json: { hostname: zone } })
      if (path === '/sso_refresh') return route.fulfill({
        json: { session_token: token, identity: { kind: 'account', user_id: user, did: 'did:bns:' + user, user_type: 'user', restricted: false, zone_host: zone } },
      })
      if (path.startsWith('/nfs/v1/')) {
        requests.push(path)
        const res = await route.fetch({ url: endpoint + path + u.search, maxRedirects: 0 })
        return route.fulfill({ response: res })
      }
      if (backend && (path.startsWith('/kapi/homestation') || path.startsWith('/home/'))) {
        if (path.startsWith('/kapi/') && req.postDataJSON()?.method === 'publish.create') throw Error('不应自动发布')
        const res = await route.fetch({
          url: backend + path + u.search, maxRedirects: 0, headers: { ...req.headers(), authorization: 'Bearer ' + token },
        })
        return route.fulfill({ response: res })
      }
      if (path.startsWith('/kapi/nfs-server') || path.startsWith('/ndm/') || path.startsWith('/bucket/')) {
        const res = await route.fetch({
          url: endpoint + path + u.search, maxRedirects: 0, headers: { ...req.headers(), authorization: 'Bearer ' + token },
        })
        return route.fulfill({ response: res })
      }
      if (req.method() === 'POST' && path.startsWith('/kapi/')) {
        const { sys } = req.postDataJSON()
        return route.fulfill({ json: { sys: [sys[0]], result: {} } })
      }
      if (req.method() === 'GET' && (path === '/embed/sysdlg/share' || path === '/homestation' || path.startsWith('/assets/'))) {
        const response = await fetch('http://127.0.0.1:4020' + path, { redirect: 'error', signal: AbortSignal.timeout(8000) })
        return route.fulfill({ status: response.status, contentType: response.headers.get('content-type'), body: Buffer.from(await response.arrayBuffer()) })
      }
      return route.abort()
    })
    const params = { source: { kind: 'object-id', objectId: source.obj_id }, title: 'Flux-01.webp', caption: '山间来信', preferred: 'homestation' }
    await p.goto(parent)
    for (const enabled of [false, true]) {
      await p.evaluate(async ({ origin, enabled }) => {
        const { AppFrameHost } = await import('/sdk/app-frame.mjs')
        const nonce = crypto.randomUUID()
        const child = document.createElement('iframe')
        document.body.replaceChildren(child)
        globalThis.calls = []
        globalThis.host?.dispose()
        globalThis.host = new AppFrameHost({
          origin, target: () => child.contentWindow,
          init: { nonce, theme: { mode: 'light' }, windowId: 'test', locale: 'zh-CN', shellCapabilities: enabled ? ['sysdlg/share'] : [] },
          onSystemDialog: (path, params) => {
            globalThis.calls.push({ path, params })
            return { ok: true, result: { action: 'link', shareId: 'synthetic' } }
          },
          onReady() { child.id = 'ready' },
        })
        child.src = origin + '/#bfp=' + nonce
      }, { origin, enabled })
      const child = p.frames().find((f) => f.parentFrame())
      await child.waitForURL(origin + '/#bfp=*')
      await child.evaluate(async ({ zone, app }) => {
        const { connectFrame } = await import('/system-share.js')
        globalThis.prepare = connectFrame(await import('/sdk/app-frame.mjs'), zone, app)
      }, { zone, app })
      await p.locator('#ready').waitFor()
      const result = await child.evaluate(async (request) => {
        try {
          const open = await globalThis.prepare(new AbortController().signal)
          return await open(request)
        } catch { return 'refused' }
      }, params)
      assert.deepEqual(result, enabled ? { action: 'link', shareId: 'synthetic' } : 'refused')
      assert.deepEqual(await p.evaluate(() => globalThis.calls), enabled ? [{ path: 'sysdlg/share', params }] : [])
    }
    console.log('PASS 真实 SDK 桌面握手、能力拒绝和单图交接消息，模拟回执')
    await p.goto(origin)
    const open = () => p.evaluate(async ({ zone, app, params }) => {
      const { connectFrame } = await import('/system-share.js')
      const prepare = connectFrame(await import('/sdk/app-frame.mjs'), zone, app)
      document.querySelector('dialog').showModal()
      const open = await prepare(new AbortController().signal)
      globalThis.receipt = open(params)
    }, { zone, app, params })
    await open()
    const dialog = p.frameLocator('[data-buckyos-sysdlg=share] iframe')
    await dialog.getByTestId('share-dialog-target-homestation').waitFor()
    await dialog.locator('[data-testid=share-dialog-target-continue]:enabled').waitFor()
    assert.match(await dialog.getByTestId('share-dialog-caption').innerText(), /山间来信/)
    assert(!await dialog.getByTestId('share-dialog-link-form').count())
    await p.screenshot({ path: 'test-results/system-share.png' })
    await dialog.getByRole('button', { name: '返回', exact: true }).click()
    await dialog.getByTestId('share-dialog-link-form').waitFor()
    await p.screenshot({ path: 'test-results/system-choices.png' })
    await dialog.getByTestId('share-dialog-messagehub').click()
    await dialog.getByTestId('share-dialog-target-messagehub').waitFor()
    await dialog.locator('[data-testid=share-dialog-target-continue]:enabled').waitFor()
    assert.match(await dialog.getByTestId('share-dialog-caption').innerText(), /山间来信/)
    await p.screenshot({ path: 'test-results/system-message.png' })
    await dialog.getByTestId('share-close').click()
    assert.deepEqual(await p.evaluate(() => globalThis.receipt), { action: 'cancelled' })
    assert(await p.locator('dialog:modal').isVisible())
    assert(requests.includes('/nfs/v1/share.plan'))
    assert(!requests.some((path) => path.endsWith('/share.create') || path.endsWith('/share.app.handoff')))
    console.log('PASS 本机 OOD 系统分享嵌页，隔离账号和文件服务，单图与配文可预览，取消恢复 Flux')
    if (backend) {
      await open()
      const popup = context.waitForEvent('page', { timeout: 14000 })
      await dialog.getByTestId('share-dialog-target-continue').click()
      const tab = await popup
      assert.equal((await p.evaluate(() => globalThis.receipt)).action, 'handed_off')
      const checkEditor = async (page, text, pictures) => {
        const editor = page.getByTestId('hs-publish-text')
        await editor.waitFor({ timeout: 16000 })
        assert.equal(await editor.inputValue(), text)
        if (await page.getByTestId('hs-terms-agree').isVisible()) await page.getByTestId('hs-terms-agree').click()
        const items = page.getByTestId('hs-publish-attachment')
        for (const [i, id] of pictures.entries()) {
          const image = items.nth(i).locator('img')
          await image.waitFor({ timeout: 10000 })
          await image.evaluate((img) => img.decode())
          assert.equal(await items.nth(i).locator('[data-object]').getAttribute('data-object'), id)
        }
        assert.equal(await items.count(), pictures.length)
      }
      await checkEditor(tab, params.caption, [source.obj_id])
      await tab.screenshot({ path: 'test-results/system-target.png' })
      console.log('PASS 本机 OOD 的 HomeStation 编辑器收到一张可解码的图片和原配文，无发布')
      await tab.close()
      const draft = await context.newPage()
      await draft.goto('https://' + zone + '/homestation' + album.query)
      await checkEditor(draft, album.text, album.pictures)
      await draft.screenshot({ path: 'test-results/system-draft.png' })
      console.log('PASS 本机 OOD 的 HomeStation 打开图集草稿，四张图片可解码、顺序和配文一致')
    }
  } finally {
    await browser.close()
    files.close()
  }
}
