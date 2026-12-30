import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { serve } from '../scripts/serve.mjs'
import { directorUI } from './director-ui.mjs'
import { shareUI } from './share-ui.mjs'
import { videoUI } from './video-ui.mjs'
import { paintUI } from './paint-ui.mjs'
import { poetrySync } from './poetry-ui.mjs'
import { storyUI } from './story-ui.mjs'
import { settingsUI } from './settings-ui.mjs'
import { start } from '../web/recipe.js'

const { chromium } = createRequire(import.meta.url)(
  resolve(process.env.FLUX_PLAYWRIGHT || '../buckyos/src/frame/desktop/node_modules/@playwright/test'),
)
export async function syncUI(endpoint, token, scope, output, appSession, dailyTest) {
  const files = serve()
  await once(files, 'listening')
  const local = 'http://127.0.0.1:' + files.address().port
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.FLUX_CHROMIUM || '/opt/buckyos/tools/bin/chromium',
  })
  const errors = []
  const origin = 'https://flux.test'
  await mkdir('test-results', { recursive: true })
  const browserSDK = `
    import { bucket, buckyos as sdk, AiccClient, TaskManagerClient } from './real.mjs'
    export { bucket, ndn, ndm, validateVideoGeneration, videoGenerationRequirement } from './real.mjs'
    const key=${JSON.stringify(token)}
    const clientFor=t=>new bucket.BucketClient(new sdk.kRPCClient(location.origin+'/kapi/nfs-server',t),{dataPlaneBase:'',sessionTokenProvider:()=>t})
    const appReader=clientFor(${JSON.stringify(appSession)})
    export const buckyos = {
      initBuckyOS:()=>{},
      getZoneHostName:()=> ${JSON.stringify(JSON.parse(scope)[0])},
      getAccountInfo:()=>({user_id:'alice',session_token:key}),
      getZoneServiceURL:service=>service==='aicc'?location.origin+'/kapi/aicc':'/kapi/nfs-server',
      getServiceRpcClient:app=>({call:(method,params)=>globalThis.agentRpc(app,method,params)}),
      getAiccClient:()=>new AiccClient({call:(method,request)=>globalThis.modelRpc(method,request)}),
      getTaskManagerClient:()=>new TaskManagerClient({call:(method,request)=>globalThis.modelRpc(method,request)}),
      getBucketClient:()=>{
        const client=clientFor(key)
        for (const method of ['get','fetchObject']){
          const invoke=client[method].bind(client)
          client[method]=(id,...args)=>id.startsWith('user/aicc/')?appReader[method](id,...args):invoke(id,...args)
        }
        return client
      }
    }`
  async function device(width) {
    const p = await browser.newPage({
      viewport: { width, height: 860 },
      permissions: ['clipboard-read', 'clipboard-write'],
    })
    p.setDefaultTimeout(8000)
    const state = { offline: false, requests: 0 }
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('dialog', (dialog) => {
      errors.push('出现浏览器弹框 ' + dialog.type())
      return dialog.dismiss()
    })
    await p.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.origin !== origin) return route.abort()
      const path = url.pathname
      if (dailyTest && path === '/runtime.json') return route.fulfill({json:{version:'0.7.3',scheduler:'ready'}})
      if (path === '/blank') return route.fulfill({ contentType: 'text/html', body: '<title>Flux</title>' })
      if (path === '/sdk/browser.mjs') {
        return route.fulfill({ contentType: 'text/javascript', body: browserSDK })
      }
      const data = /^\/(ndm|bucket|kapi)\//.test(path)
      if (data) {
        state.requests++
        if (state.offline) return route.abort()
      }
      const target = (data ? endpoint : local) + (path === '/sdk/real.mjs' ? '/sdk/browser.mjs' : path) +
        url.search
      const response = await route.fetch({ url: target, maxRedirects: 0 })
      await route.fulfill({ response })
    })
    const click = (s) => p.locator(s).first().click()
    const act = (name) => click('[data-act="' + name + '"]:visible')
    const status = async (label) => {
      try {
        await p.waitForFunction((s) => document.querySelector('#account')?.innerText.includes(s), label)
      } catch (e) {
        const shown = await p.locator('#account').innerText()
        if (shown.includes('异常')) await act('account')
        throw Error(
          '等待 ' + label + '，当前 ' + shown + ' ' +
            await p.locator('#body').innerText({ timeout: 500 }).catch(() => ''),
          { cause: e },
        )
      }
    }
    const idea = async (text) => {
      await act('idea')
      await p.locator('#idea').fill(text)
      await act('submit')
    }
    const wake = () => p.evaluate(() => globalThis.dispatchEvent(new Event('online')))
    const fit = () =>
      p.evaluate(() =>
        document.body.scrollWidth <= innerWidth &&
        [...document.querySelectorAll('dialog[open], .record-info, .bar')].every((el) =>
          el.clientWidth >= el.scrollWidth - 1
        )
      )
    return { p, state, act, click, idea, status, wake, fit }
  }
  try {
    if (dailyTest) {
      await dailyTest(device, origin)
      assert.deepEqual(errors, [])
      return
    }
    const a = await device(1250)
    await a.p.goto(origin + '/blank')
    await a.p.evaluate(async ({ scope, recipe }) => {
      await new Promise((resolve, reject) => {
        const req = indexedDB.open('flux:' + scope, 1)
        req.onupgradeneeded = () => {
          const store = req.result.createObjectStore('library', { keyPath: 'id' })
          store.put({ id: crypto.randomUUID(), name: '旧版本机系列', date: 1, kind: 'series', recipe })
        }
        req.onsuccess = () => {
          req.result.close()
          resolve()
        }
        req.onerror = () => reject(req.error)
      })
    }, { scope, recipe: start() })
    await a.p.goto(origin)
    await a.p.getByText('同步这台设备的创作').waitFor()
    await a.act('close')
    assert.equal(a.state.requests, 0)
    await a.act('account')
    await a.act('submit')
    await a.status('已同步')
    await a.p.locator('#file').setInputFiles('web/scenes/train.webp')
    await a.p.locator('#picture.photo').waitFor()
    await a.act('save')
    await a.p.locator('#name').fill('跨设备试作')
    await a.act('submit')
    await a.status('已同步')
    const b = await device(390)
    await b.p.goto(origin)
    await b.status('已同步')
    assert.equal(
      await b.p.locator('#picture .cover').getAttribute('src'),
      await a.p.locator('#picture .cover').getAttribute('src'),
    )
    await b.act('account')
    await b.act('audit')
    await b.p.locator('#audit').filter({ hasText: '校验通过' }).waitFor()
    await b.act('close')
    await b.click('[data-tab=series]')
    await b.p.locator('[data-series="旧版本机系列"]').waitFor()
    await b.click('[data-series="跨设备试作"]')
    await b.act('object')
    assert.match(await b.p.locator('#body code').first().innerText(), /^jobj:[a-f0-9]{64}$/)
    assert(await b.fit())
    await b.p.screenshot({ path: 'test-results/ood-work.png' })
    await b.act('copyid')
    assert.match(await b.p.evaluate(() => navigator.clipboard.readText()), /^jobj:/)
    await b.click('nav [data-tab=studio]')
    console.log('PASS 独立浏览器中的旧版本机迁移、参考图、系列、对象 ID 复制及小屏布局')
    b.state.offline = true
    await b.idea('设备乙的森林')
    await b.status('同步异常')
    await b.p.reload()
    await b.status('同步异常')
    assert.match(await b.p.locator('#prompt').innerText(), /设备乙的森林/)
    await a.idea('设备甲的海岸')
    await a.status('已同步')
    b.state.offline = false
    await b.wake()
    await b.status('冲突')
    await b.act('account')
    assert.match(await b.p.locator('#body').innerText(), /设备乙的森林/)
    assert.match(await b.p.locator('#body').innerText(), /设备甲的海岸/)
    assert(await b.fit())
    await b.p.screenshot({ path: 'test-results/ood-conflict.png' })
    await b.act('both')
    await b.status('已同步')
    assert.match(await b.p.locator('#prompt').innerText(), /设备甲的海岸/)
    await a.wake()
    await a.click('[data-tab=history]')
    await a.act('favs')
    await a.p.locator('[data-open]').filter({ hasText: '设备乙的森林' }).first().waitFor()
    await a.click('[data-tab=series]')
    await a.click('[data-series="跨设备试作"]')
    await a.act('rename')
    await a.p.locator('#name').fill('旅行片段')
    await a.act('submit')
    await a.p.locator('.lib-head h1').filter({ hasText: '旅行片段' }).waitFor()
    await a.status('已同步')
    await b.click('[data-tab=series]')
    await b.wake()
    await b.p.locator('[data-series="旅行片段"]').waitFor()
    assert.equal(await b.p.locator('[data-series="跨设备试作"]').count(), 0)
    await a.act('remove')
    await a.click('#decision [value=accept]')
    await a.p.locator('#library [data-act=back]').waitFor({ state: 'detached' })
    await a.status('已同步')
    await b.click('[data-tab=series]')
    await b.wake()
    await b.p.locator('[data-series="旅行片段"]').waitFor({ state: 'detached' })
    console.log('PASS 浏览器离线重载、重连冲突、保留两份、跨设备收藏与移除')
    await a.click('nav [data-tab=studio]')
    await a.p.evaluate(() => {
      globalThis.calls = []
      globalThis.modelRpc = (method, request) => {
        const task_id = 'flux-ui-test-task'
        if (method === 'route.resolve') {
          return { selected_exact_model: 'demo/vision-preview', enabled_capabilities: ['streaming'] }
        }
        if (method === 'helper.llm_chat') {
          globalThis.calls.push(request)
          return new Promise((resolve) => globalThis.finishRequest = resolve)
        }
        if (method === 'inference.lookup') {
          return { task_id, state: 'running', usage_status: 'pending' }
        }
        if (method === 'list_tasks' && request.idempotency_key === globalThis.calls.at(-1).idempotency_key) {
          return { tasks: [{ task_id }] }
        }
        if (method === 'get_task') {
          return {
            task: {
              creator: { app_id: 'flux.lurenpluto.bns.did', user_id: 'alice' },
              task_id,
              schema_id: 'aicc.compute/v1',
              phase: 'Running',
              idempotency_key: globalThis.calls.at(-1).idempotency_key,
              progress: {
                progress: {
                  status: (globalThis.polls = (globalThis.polls || 0) + 1) <= 2 ? 'same_model_retry' : 'delta',
                  events: globalThis.polls <= 2 ? [] : [{ kind: 'delta', value: { type: 'text_delta', text: '雪中的石板路' } }],
                },
              },
            },
          }
        }
        throw Error('unexpected ' + method)
      }
    })
    await a.p.locator('#file').setInputFiles('web/scenes/snow.webp')
    await a.p.locator('#picture.photo').waitFor()
    await a.act('ai')
    assert.equal(await a.p.locator('.handoff').getAttribute('open'), null)
    assert.equal(await a.p.evaluate(() => globalThis.calls.length), 0)
    await a.act('run')
    await a.p.locator('.ai-sample').filter({ hasText: '雪中的石板路' }).waitFor()
    assert.match(await a.p.locator('.ai-model').innerText(), /预选模型.*demo\/vision-preview/)
    assert.equal(await a.p.evaluate(() => globalThis.calls[0].execution_mode), 'stream')
    assert.equal(await a.p.evaluate(() => globalThis.calls[0].logical_model), 'llm.vision')
    await a.click('.ai-trace summary')
    await a.click('.ai-trace .trace-copy')
    const trace = await a.p.evaluate(() => navigator.clipboard.readText())
    assert.equal(trace.match(/AICC 已开始重试/g)?.length, 1)
    assert.doesNotMatch(trace, /模型处理中/)
    assert.match(trace, /\d+s 任务 ID · flux-ui-test-task/)
    assert.match(trace, /正在接收输出/)
    await a.p.screenshot({ path: 'test-results/ai-progress.png' })
    await a.act('minimize')
    await a.p.locator('#aiDock').waitFor()
    await a.act('idea')
    await a.act('close')
    await a.p.locator('#aspect').selectOption('4:5')
    await a.p.evaluate((fields) =>
      globalThis.finishRequest({
        task_id: 'flux-ui-test-task',
        status: 'succeeded',
        usage: { input_tokens: 500, output_tokens: 250, total_tokens: 750 },
        route_trace: { final_model: 'demo/vision-final', fallback: {} },
        message: { content: [{ type: 'text', text: JSON.stringify({ title: '雪夜来信', insight: '雪夜的冷暖对比', fields }).slice(0, -1) }] },
      }), start().fields)
    await a.p.locator('#aiDock').filter({ hasText: '结果已就绪' }).waitFor()
    await a.act('reopen')
    assert.match(await a.p.locator('.ai-model').innerText(), /实际模型.*demo\/vision-final/)
    assert.match(await a.p.locator('.ai-meta').innerText(), /750 tokens/)
    assert.match(await a.p.locator('.ai-state').innerText(), /本地补全/)
    assert.deepEqual(JSON.parse(await a.p.locator('#reply').inputValue()).fields, start().fields)
    assert.match(await a.p.locator('.ai-output').innerText(), /雪夜的冷暖对比/)
    assert.equal(await a.p.locator('.ai-output dd').count(), 7)
    assert.equal(await a.p.locator('#ai-title').inputValue(), '雪夜来信')
    await a.p.locator('#ai-title').fill('雪夜里的灯')
    await a.click('.ai-trace summary')
    await a.p.screenshot({ path: 'test-results/ai-preview.png' })
    await a.act('apply')
    await a.click('#decision .btn[value=cancel]')
    assert(await a.p.locator('#popup').isVisible())
    assert.equal(await a.p.locator('#aspect').inputValue(), '4:5')
    await a.act('apply')
    await a.click('#decision [value=accept]')
    await a.p.locator('.insight').filter({ hasText: '雪夜的冷暖对比' }).waitFor()
    assert.equal(await a.p.locator('.series-target span').innerText(), '雪夜里的灯')
    await a.status('已同步')
    assert.equal(await a.p.evaluate(() => globalThis.calls.length), 1)
    await a.act('polish')
    await a.act('run')
    await a.p.waitForFunction(() => globalThis.calls.length === 2)
    await a.p.evaluate(() =>
      globalThis.finishRequest({
        status: 'failed',
        task_id: 'failed-request',
        error: { code: 'model_unavailable' },
      })
    )
    await a.p.locator('.ai-error').filter({ hasText: 'model_unavailable' }).waitFor()
    await a.act('run')
    await a.p.waitForFunction(() => globalThis.calls.length === 3)
    await a.p.evaluate(() =>
      globalThis.finishRequest({
        status: 'succeeded',
        message: { content: [{ type: 'text', text: 'not-json' }] },
      })
    )
    await a.p.locator('#reply').waitFor()
    assert.equal(await a.p.locator('#reply').inputValue(), 'not-json')
    await a.p.locator('#reply').fill('{"zh":"手动修订","en":"Edited"}')
    await a.act('submit')
    assert.equal(await a.p.locator('#prompt').innerText(), '手动修订')
    assert.deepEqual(errors, [])
    console.log('PASS AICC SDK 路由与任务回报、最小化、预览、应用、失败重试与异常结果回填')
    await settingsUI(a, b)
    await paintUI(a, b, output, scope)
    await storyUI(a, b)
    await directorUI(a, scope)
    await shareUI(a, scope)
    const large = await videoUI(a, b)
    await poetrySync(device, origin)
    assert.deepEqual(errors, [])
    return large
  } finally {
    await browser.close()
    files.close()
  }
}
