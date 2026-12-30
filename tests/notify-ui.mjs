import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { notice } from '../service/runner.js'
import { readVote } from '../web/serial.js'

const desktop = resolve(process.env.FLUX_DESKTOP || '../buckyos/src/frame/desktop')
const { chromium } = createRequire(import.meta.url)(join(desktop, 'node_modules/@playwright/test'))
const sdk = process.env.BUCKYOS_SDK_TOOL || '/opt/buckyos/libexec/buckyos-tool'
const { systemAppUrl } = await import(join(sdk, 'dist/open-app.mjs'))
const { exports } = JSON.parse(await readFile(join(sdk, 'package.json')))
const alias = Object.entries(exports).filter(([, v]) => v.import).map(([name, v]) => ({
  find: new RegExp('^buckyos' + name.slice(1) + '$'),
  replacement: join(sdk, v.browser?.import || v.import),
}))
const cacheDir = await mkdtemp(join(tmpdir(), 'flux-notify-ui-'))
const entry = '/src/flux-notify.jsx'
const fixture = `
  import {createRoot} from 'react-dom/client'
  import {I18nProvider} from './i18n/provider'
  import {NotifyCard} from './app/messagehub/notify/NotifyCard'
  import {getNotifyWatch} from './app/messagehub/notify'
  import {ConversationMessageActionsContext} from './components/conversation/history/actions'
  const root=createRoot(document.getElementById('root'))
  window.loadCard=(data)=>{
    window.view=data
    Object.assign(getNotifyWatch().backend,{
      get:async()=>window.view,
      submitter:async()=>'alice',
      subscribe:()=>()=>{},
      getTask:async()=>({phase:'Waiting',revision:42}),
      commitResult:async(id,result,revision)=>{
        if(id!==data.task_id||revision!==42||window.view.status!=='open') throw Error('task mismatch')
        window.view={...data,status:'answered',result}
      }
    })
    root.render(<I18nProvider locale="zh-CN"><ConversationMessageActionsContext.Provider value={{handleNotify:true}}>
      <NotifyCard key={data.notify_id} message={{kind:'system',obj_id:'fixture'}} data={data} />
    </ConversationMessageActionsContext.Provider></I18nProvider>)
  }
`
let server, browser
try {
  const { createServer } = await import(join(desktop, 'node_modules/vite/dist/node/index.js'))
  server = await createServer({
    configFile: false,
    root: desktop,
    cacheDir,
    envFile: false,
    css: { postcss: { plugins: [] } },
    logLevel: 'error',
    resolve: { alias },
    esbuild: { jsx: 'automatic' },
    optimizeDeps: {
      entries: [],
      include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'zod'],
    },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [desktop, sdk] }, hmr: false },
    plugins: [{
      name: 'flux-card-test',
      resolveId(id) {
        if (id === entry) return desktop + entry
      },
      load(id) {
        if (id === desktop + entry) return fixture
      },
    }],
  })
  await server.listen()
  const url = 'http://127.0.0.1:' + server.httpServer.address().port
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.FLUX_CHROMIUM || '/opt/buckyos/tools/bin/chromium',
  })
  const page = await browser.newPage({ locale: 'zh-CN', serviceWorkers: 'block' })
  page.on('pageerror', (e) => console.error('render', e.message.slice(0, 210)))
  page.on('response', (res) => {
    if (res.status() >= 400) console.error(res.status(), res.url().slice(0, 160))
  })
  await page.route('**/*', (route) => {
    const u = new URL(route.request().url())
    if (u.origin !== url || u.pathname.startsWith('/kapi/')) return route.abort()
    if (u.pathname === '/') {
      return route.fulfill({
        contentType: 'text/html',
        body: '<div id="root"></div><script type="module" src="' + entry + '"></script>',
      })
    }
    return route.continue()
  })
  await page.goto(url)
  await page.waitForFunction(() => !!window.loadCard, null, { timeout: 10000 })
  page.setDefaultTimeout(5000)
  for (const key of ['a', 'b', 'auto', 'expired']) {
    const r = {
      id: crypto.randomUUID(),
      state: 'done',
      image: { id: crypto.randomUUID() },
      askUntil: Date.now() + 30000,
      episode: {
        number: 1,
        title: '星光茶杯',
        body: '猫在茶杯里发现了一头云鲸。',
        options: ['飞上屋顶', '去看蓝色月亮'],
      },
    }
    const data = {
      ...notice({ name: '云鲸茶馆' }, r, 'alice'),
      notify_id: 'ticket-' + r.id,
      task_id: 'task-' + r.id,
      status: key === 'expired' ? 'expired' : 'open',
    }
    r.ballot = { id: data.notify_id, until: r.askUntil }
    await page.evaluate((view) => window.loadCard(view), data)
    const card = page.locator('[data-notify-id="' + data.notify_id + '"][data-status="' + data.status + '"]')
    await card.waitFor()
    assert.match(await card.getByTestId('notify-title').innerText(), /星光茶杯/)
    const expected = systemAppUrl(url, { app: 'flux.lurenpluto.bns.did', path: '/?daily=' + r.image.id })
    const link = card.getByTestId('notify-link')
    assert.equal(await link.getAttribute('href'), '/app/flux.lurenpluto.bns.did?daily=' + r.image.id)
    assert.equal(await link.evaluate((a) => a.href), expected)
    assert.equal(await link.getAttribute('target'), null)
    if (key === 'expired') {
      assert.equal(await card.getByTestId('notify-option').count(), 0)
      assert.equal(readVote(data, r, 'alice', 'test.example'), undefined)
    } else {
      const options = card.getByTestId('notify-option')
      assert.deepEqual(await options.allTextContents(), [...r.episode.options, '交给 AI，自由发挥'])
      await card.locator('[data-option="' + key + '"]').click()
      await page.getByTestId('notify-answer').waitFor()
      const view = await page.evaluate(() => window.view)
      assert.equal(view.result.kind, 'human')
      assert.equal(readVote(view, r, 'alice', 'test.example'), key)
    }
    console.log('PASS Desktop NotifyCard + NotifyWatch · isolated task · ' + key)
  }
} finally {
  await browser?.close()
  await server?.close()
  await rm(cacheDir, { recursive: true, force: true })
}
