import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { serve } from '../scripts/serve.mjs'
import { cardUI } from './card-ui.mjs'
import { libraryUI } from './library-ui.mjs'
import { dailyLoadUI } from './daily-load-ui.mjs'
import { poetryUI } from './poetry-ui.mjs'
import { scenes } from '../web/catalog.js'

const require = createRequire(import.meta.url)
const { chromium } = require(
  resolve(process.env.FLUX_PLAYWRIGHT || '../buckyos/src/frame/desktop/node_modules/@playwright/test'),
)
const output = resolve('test-results')
await mkdir(output, { recursive: true })
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.FLUX_CHROMIUM || '/opt/buckyos/tools/bin/chromium',
})
const server = serve()
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const errors = []
try {
  await libraryUI(browser, origin)
  await dailyLoadUI(browser, origin)
  const p = await browser.newPage({
    viewport: { width: 1440, height: 960 },
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('dialog', (dialog) => {
    errors.push('出现浏览器弹框 ' + dialog.type())
    return dialog.dismiss()
  })
  p.on('response', (r) => {
    if (!r.ok()) errors.push(r.status() + ': ' + r.url())
  })
  p.setDefaultTimeout(4200)
  const el = (s) => p.locator(s)
  const act = (id) => el('[data-act="' + id + '"]:visible').first().click()
  const click = (s) => el(s).first().click()
  const prompt = () => el('#prompt').innerText()
  const clip = () => p.evaluate(() => navigator.clipboard.readText())
  const snap = async (name) => {
    await p.evaluate(() =>
      Promise.all([...document.images].filter((i) => i.offsetWidth).map((i) => i.decode()))
    )
    await p.screenshot({
      path: output + '/' + name + '.png',
      fullPage: !['handoff', 'mobile-paint'].includes(name),
      animations: 'disabled',
      style: '#toast{display:none!important}',
    })
  }
  const fit = async () => {
    const issues = await p.evaluate(() =>
      [...document.querySelectorAll('body,section,dialog,main,header,div')].filter((v) =>
        v.clientWidth && v.scrollWidth > v.clientWidth + 2 && getComputedStyle(v).overflowX !== 'hidden'
      ).map((v) => v.id || v.className || v.nodeName)
    )
    assert.deepEqual(issues, [])
  }
  await p.goto(origin)
  await el('.field').first().waitFor()
  const { version } = JSON.parse(await readFile('dapp_meta/app.json', 'utf8'))
  assert.equal(await el('.brand small').textContent(), 'v' + version)
  await snap('studio')
  const first = await prompt()
  assert.match(first, /厚涂油画/)
  assert.equal(await el('[data-act="shuffle"]').count(), 0)
  assert.match(await el('[data-act="ai"]').innerText(), /BuckyOS AI/)
  await click('[data-act=roll][data-key=story]')
  assert.notEqual(await prompt(), first)
  assert.match(await prompt(), /午夜蓝/)
  await act('undo')
  assert.equal(await prompt(), first)
  await act('redo')
  assert.notEqual(await prompt(), first)
  await click('[data-field=style]')
  assert.equal(await el('#body textarea').count(), 1)
  assert.equal(await el('#description').inputValue(), scenes[0].fields.style.zh)
  await click('[data-pick="3"]')
  await act('submit')
  assert.doesNotMatch(await prompt(), /油画/)
  assert.match(await prompt(), /羊毛毡/)
  await click('[data-format=video]')
  await act('film')
  assert.equal(await el('#film-title').innerText(), '文字生视频')
  assert(await el('[data-film-start]').isDisabled())
  await el('#film-seconds').selectOption('12')
  await el('#film-aspect').selectOption('16:9')
  await click('#film .handoff summary')
  await click('[data-script-copy]')
  assert.match(await clip(), /12 秒的 16:9.*9–12 秒/)
  await fit()
  await click('[data-film-fold]')
  await el('#ref').check()
  await act('film')
  assert.equal(await el('#film-title').innerText(), '图片动态化')
  assert.equal(await el('#film .paint-source img').count(), 1)
  await click('[data-film-fold]')
  await el('#ref').uncheck()
  await click('[data-format=loop]')
  await el('#aspect').selectOption('16:9')
  await click('[data-lang=en]')
  assert.match(await prompt(), /16:9.*loop/)
  await el('#ref').check()
  await act('copy')
  assert.match(await clip(), /attached image/)
  await click('[data-lang=negative]')
  assert.match(await prompt(), /flicker/)
  await click('[data-lang=zh]')
  await act('edit')
  await el('#manual').fill('本地人工修订的配方。')
  await act('submit')
  assert.equal(await prompt(), '本地人工修订的配方。')
  await act('star')
  await act('save')
  await el('#name').fill('灯下 <夜> "故事"')
  await act('submit')
  await act('today')
  await click('[data-tab=series]')
  await click('[data-series]')
  await click('[data-open]')
  assert.equal(await prompt(), '本地人工修订的配方。')
  await p.reload()
  await el('.field').first().waitFor()
  assert.equal(await prompt(), '本地人工修订的配方。')
  await click('[data-tab=history]')
  await act('favs')
  assert.equal(await el('[data-open]').count(), 1)
  await click('[data-open]')
  await act('idea')
  await el('#idea').fill('太空站的一朵蓝色花 <em>hello</em>')
  await act('submit')
  assert.equal(await el('#picture em').count(), 0)
  assert.match(await prompt(), /太空站/)
  await act('ai')
  await act('brief')
  assert.match(await clip(), /太空站/)
  await el('#reply').fill('{"fields":{}}')
  await act('submit')
  await el('#error').waitFor()
  await el('#reply').fill(JSON.stringify({ fields: scenes[1].fields, insight: '蓝色天空' }))
  await act('submit')
  assert.equal(await el('.insight').innerText(), '蓝色天空')
  assert.match(await prompt(), /山崖/)
  await act('ai')
  await click('[data-step=polish]')
  await el('#reply').fill('{"zh":"润色后的画面","en":"Revised prompt"}')
  await act('submit')
  await click('[data-lang=en]')
  assert.equal(await prompt(), 'Revised prompt')
  await el('#file').setInputFiles('web/scenes/train.webp')
  await el('#picture.photo').waitFor()
  assert.equal(await el('.swatches button').count(), 5)
  assert.equal(await el('#aspect').inputValue(), '1:1')
  assert.equal(await el('#ref').isChecked(), true)
  await act('export')
  await act('fullbrief')
  assert.match(await clip(), /原图色板/)
  const [dl] = await Promise.all([p.waitForEvent('download'), act('recipe')])
  const data = JSON.parse(await readFile(await dl.path(), 'utf8'))
  assert.match(data.recipe.photo, /^data:image\/jpeg;base64,/)
  assert.equal(data.recipe.kind, 'image')
  assert.equal(data.prompts.image.standalone, null)
  assert.ok(data.prompts.video.reference.en)
  await act('close')
  await act('today')
  await el('#json').setInputFiles({
    name: 'return.flux.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(data)),
  })
  await el('#picture.photo').waitFor()
  assert.equal(await el('#picture .cover').getAttribute('src'), data.recipe.photo)
  await el('#ref').click()
  await el('#description').fill('一片漂浮的森林')
  await act('submit')
  assert.equal(await el('#ref').isChecked(), false)
  assert.match(await prompt(), /一片漂浮的森林/)
  assert.match(await el('#notice').innerText(), /自定义描述/)
  assert.doesNotMatch(await prompt(), /reference image/)
  await act('undo')
  assert.equal(await el('#ref').isChecked(), true)
  await p.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 160
    canvas.height = 90
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#f03617'
    ctx.fillRect(0, 0, 160, 90)
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
  })
  await act('paste')
  await el('#picture.photo').getByText('剪贴板图片').waitFor()
  assert.equal(await el('#aspect').inputValue(), '16:9')
  await click('[data-scene=snow]')
  await p.keyboard.press('Control+v')
  await el('#picture.photo').getByText('剪贴板图片').waitFor()
  await act('idea')
  await el('#idea').fill('不会被替换')
  await p.keyboard.press('Control+v')
  assert.equal(await el('#idea').inputValue(), '不会被替换')
  await act('close')
  await p.evaluate(() => navigator.clipboard.writeText('https://example.invalid/not-an-image.png'))
  await act('paste')
  await el('#toast').filter({ hasText: '没有可用图片' }).waitFor()
  await act('ai')
  assert.equal(await el('[data-step=analyze]').getAttribute('aria-pressed'), 'true')
  await act('close')
  const types = await p.evaluate(async () => {
    const { services } = await import('./platform.js')
    const { start } = await import('./recipe.js')
    const { buckyos, bucket } = await import('./sdk/browser.mjs')
    const calls = []
    const stub = {
      getAccountInfo: () => ({ user_id: 'alice' }),
      getZoneHostName: () => 'test',
      getAiccClient: () => ({
        helperLlmChat: (r) => {
          calls.push(r)
          return { status: 'succeeded', message: { content: [{ type: 'text', text: 'ok' }] } }
        },
      }),
    }
    await services(stub, bucket, 'alice').run(start(), 'analyze')
    const r = calls[0], part = r.messages[0].content[1]
    return [
      typeof buckyos.getAiccClient,
      r.logical_model,
      r.requirements.vision,
      part.type,
      part.source.kind,
      part.source.mime,
      atob(part.source.data_base64).length > 500,
    ]
  })
  assert.deepEqual(types, ['function', 'llm.vision', true, 'image', 'base64', 'image/jpeg', true])
  await click('[data-scene=snow]')
  await click('[data-format=image]')
  await click('[data-lang=zh]')
  await el('#aspect').selectOption('9:16')
  await click('[data-tab=gallery]')
  await snap('gallery')
  await click('#library [data-scene=snow]')
  await act('settings')
  await click('[data-phase=polish]')
  await el('#skill-file').setInputFiles({
    name: 'SKILL.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('---\nname: 海风\n---\n保留画面右上方的留白。'),
  })
  await el('#skill-text').waitFor()
  assert.equal(await el('#skill-name').inputValue(), '海风')
  const skill = '保留画面右上方的留白，平衡海岸线。'
  await el('#skill-text').fill(skill)
  const decision = el('#decision')
  const cancel = '#decision .btn[value=cancel]'
  const accept = '#decision [value=accept]'
  await el('#skill-file').setInputFiles({
    name: 'SKILL.md', mimeType: 'text/markdown', buffer: Buffer.from('---\nname: <img>\n---\n这次不替换。'),
  })
  await decision.waitFor()
  assert.equal(await el('#decision img').count(), 0)
  assert.match(await decision.innerText(), /<img>/)
  await click('#decision .icon')
  assert.equal(await el('#skill-text').inputValue(), skill)
  await click('.route-policy summary')
  await el('#local_only').check()
  await click('[data-mode=model]')
  await decision.waitFor()
  assert.match(await decision.innerText(), /外部模型/)
  assert(await el(cancel).evaluate((button) => button === document.activeElement))
  await p.keyboard.press('Enter')
  await decision.waitFor({ state: 'hidden' })
  assert(await el('#local_only').isChecked())
  await el('#local_only').uncheck()
  await p.keyboard.press('Escape')
  await decision.waitFor()
  assert.match(await decision.innerText(), /放弃修改/)
  await p.screenshot({ path: output + '/decision-settings.png' })
  await p.keyboard.press('Escape')
  await decision.waitFor({ state: 'hidden' })
  assert(await el('#settings').isVisible())
  assert.equal(await el('#skill-text').inputValue(), skill)
  await click('#pref-save')
  await act('polish')
  assert.match(await el('#instruction').inputValue(), /平衡海岸线/)
  await click('[data-step=vary]')
  assert.doesNotMatch(await el('#instruction').inputValue(), /平衡海岸线/)
  await click('[data-config]')
  await el('#skill').selectOption({ label: '复制自润色提示词 · 海风' })
  assert.match(await el('#skill-text').inputValue(), /平衡海岸线/)
  await click('#pref-save')
  await el('#settings').waitFor({ state: 'hidden' })
  assert.match(await el('#instruction').inputValue(), /平衡海岸线/)
  await act('close')
  await p.reload()
  await el('.field').first().waitFor()
  for (const width of [1440, 1221, 1081, 1024, 921, 815, 768, 390, 320]) {
    await p.setViewportSize({ width, height: 850 })
    await fit()
    if (width === 390) await snap('mobile')
    await act('paint')
    await click('[data-count="4"]')
    assert.equal(await el('#paint-start').isDisabled(), true)
    await fit()
    if (width === 390) await snap('mobile-paint')
    await click('#paint .paint-preview summary')
    await fit()
    if (width === 390) {
      await click('[data-copy-prompts]')
      assert.equal(await clip(), await el('.paint-preview div').textContent())
      assert.match(await clip(), /4 \/ 4/)
    }
    await el('#story-mode').selectOption('same')
    assert.equal(await el('.frame-notes textarea').count(), 0)
    await click('#paint [data-hide]')
    await act('settings')
    if (width > 720) await click('[data-phase=polish]')
    else await el('#phase').selectOption('polish')
    assert.equal(await el('#skill-name').inputValue(), '海风')
    await click('.route-policy summary')
    await fit()
    await click('[data-mode=model]')
    await fit()
    await click('[data-mode=system]')
    await click('#settings [data-dismiss]')
    await act('polish')
    await fit()
    if (width === 390) await snap('handoff')
    await click('[data-step=vary]')
    await fit()
    await act('close')
    await click('[data-field=scene]')
    await fit()
    await act('close')
  }
  await act('paint')
  await click('[data-count="2"]')
  await click('[data-plan-story]')
  assert.equal(await el('[data-shots="2"]').getAttribute('aria-pressed'), 'true')
  await act('brief')
  assert.match(await el('#error').innerText(), /先写下故事经过/)
  await click('[data-example]')
  assert.match(await el('#story-outline').inputValue(), /云鲸/)
  await act('brief')
  assert.match(await clip(), /恰好 2 个/)
  assert.match(await clip(), /平衡海岸线/)
  await fit()
  const story = {
    title: '雪夜里的奇遇', continuity: '深蓝夜空，暖黄橱窗，一只红围巾小猫。',
    shots: [
      { title: '雪夜 <img>', image: '远景，雪地里只有一排猫爪印。', motion: '沿脚印推近。' },
      { title: '相遇', image: '近景，小猫仰头看着橱窗里的蛋糕。', motion: '小猫用鼻尖碰了碰玻璃。' },
    ],
  }
  await el('#reply').fill(JSON.stringify({ ...story, shots: story.shots.slice(0, 1) }))
  await act('submit')
  assert.match(await el('#error').innerText(), /正好有 2 镜/)
  assert.equal(await el('.shot').count(), 0)
  await el('#reply').fill(JSON.stringify(story))
  await act('submit')
  assert.equal(await el('.shot').count(), 2)
  assert.equal(await el('.shot img').count(), 0)
  await fit()
  await act('copy-stills')
  const prompts = await clip()
  assert.match(prompts, /雪地里只有一排猫爪印/)
  assert.equal(prompts.match(/深蓝夜空/g).length, 2)
  assert.doesNotMatch(prompts, /沿脚印推近|云鲸/)
  await p.setViewportSize({ width: 390, height: 850 })
  await p.screenshot({ path: 'test-results/story-mobile.png' })
  await act('apply')
  assert.equal(await el('#paint-start').isDisabled(), true)
  await fit()
  await el('#paint-name').fill('小猫的旅行')
  await el('#paint-avoid').check()
  await click('[data-back-story]')
  await act('apply')
  assert.equal(await el('#paint-name').inputValue(), '小猫的旅行')
  assert.equal(await el('#paint-avoid').isChecked(), true)
  await click('[data-back-story]')
  await click('.shot summary')
  await el('#still-0').fill(story.shots[1].image)
  await act('apply')
  assert.match(await el('#error').innerText(), /重复/)
  assert.equal(await el('#paint').isVisible(), false)
  await act('discard')
  await click(cancel)
  assert.equal(await el('.shot').count(), 2)
  await act('discard')
  await click(accept)
  await act('close')
  await click('[data-tab=series]')
  await click('[data-series]')
  await act('remove')
  await click(accept)
  await el('.blank').waitFor()
  const taskGuard = await p.evaluate(async () => {
    const { database } = await import('./platform.js')
    const a = await database('guard'), b = await database('guard')
    await Promise.all([a.pendingRender(), b.pendingRender()])
    await a.keepRender({ id: 'progress' })
    try {
      await b.keepRender(null)
    } catch (e) {
      return [e.message, (await b.pendingRender()).id]
    }
  })
  assert.match(taskGuard[0], /另一标签页/)
  assert.equal(taskGuard[1], 'progress')
  const stale = await p.evaluate(async () => {
    const { database } = await import('./platform.js')
    const a = await database('stale'), b = await database('stale')
    const old = { id: 'draft', stamp: 'old' }
    await a.replace(null, old)
    await a.replace(old, { ...old, stamp: 'current' })
    try {
      await b.replace(old, { ...old, stamp: 'stale' })
      return false
    } catch (e) {
      return e.message.includes('标签页') && (await b.all())[0].stamp === 'current'
    }
  })
  assert(stale, '旧标签页不能覆盖新的草稿')
  const untouched = await p.evaluate(async () => {
    const { database } = await import('./platform.js')
    const db = await database('rename-guard')
    const a = { id: 'a', stamp: 'a1' }, b = { id: 'b', stamp: 'b1' }
    await db.replace(null, a)
    await db.replace(null, b)
    await db.replace(b, { ...b, stamp: 'b2' })
    try {
      await db.replaceMany([[a, { ...a, stamp: 'a2' }], [b, { ...b, stamp: 'b3' }]])
    } catch {
      return (await db.all()).map((r) => r.stamp)
    }
  })
  assert.deepEqual(untouched, ['a1', 'b2'])
  await click('nav [data-tab=studio]')
  await el('#file').setInputFiles({
    name: 'very-long-photo-name-from-browser.webp', mimeType: 'image/webp', buffer: await readFile('web/scenes/snow.webp'),
  })
  await el('#picture.photo').getByText('图片灵感').waitFor()
  await act('ai')
  assert.match(await el('#instruction').inputValue(), /系列名 title/)
  await el('#reply').fill(JSON.stringify({ title: '灯火归途', fields: scenes[0].fields, insight: '重彩油画' }))
  await act('submit')
  assert.equal(await el('.series-target span').innerText(), '灯火归途')
  const poem = '远上寒山石径斜 白云深处有人家。停车坐爱枫林晚 霜叶红于二月花'
  await click('[data-field="story"]')
  await el('#description').fill(poem)
  assert(await el('#as-subject').isChecked())
  await fit()
  await p.screenshot({ path: 'test-results/poem-editor.png', animations: 'disabled' })
  await act('submit')
  await click('[data-level="0"]')
  assert.equal(await el('[data-act=lock][data-key=scene]').getAttribute('aria-pressed'), 'false')
  for (const key of ['style', 'story']) {
    assert.equal(await el('[data-act=lock][data-key=' + key + ']').getAttribute('aria-pressed'), 'true')
  }
  await act('ai')
  assert.equal(await el('.subject-excerpt').isVisible(), true)
  assert((await el('#instruction').inputValue()).includes(poem))
  await click('[data-variation=series]')
  assert.equal(await el('#story-outline').inputValue(), poem)
  assert.match(await el('#instruction').inputValue(), /"lines":\["远上寒山石径斜","白云深处有人家"/)
  await click('[data-variation=single]')
  const newFields = { ...scenes[1].fields, scene: { zh: '曲折的石径通向秋山', en: 'A winding path in autumn' } }
  await el('#reply').fill(JSON.stringify({ fields: newFields }))
  await act('submit')
  assert((await prompt()).includes(poem))
  assert.match(await prompt(), /曲折的石径/)
  assert.doesNotMatch(await prompt(), /圣诞小镇/)
  await act('polish')
  assert((await el('#instruction').inputValue()).includes(poem))
  await el('#reply').fill(JSON.stringify({ zh: '晚照里的红枫与山径', en: 'Red maples in evening light' }))
  await act('submit')
  await act('target')
  await el('#name').fill('山行 · 秋色')
  await act('submit')
  await p.reload()
  await el('.series-target span').filter({ hasText: '山行 · 秋色' }).waitFor()
  await fit()
  await act('paint')
  assert.equal(await el('#paint-name').inputValue(), '山行 · 秋色')
  assert.match(await el('.paint-destination').innerText(), /新建系列/)
  assert((await el('#paint-text').inputValue()).includes(poem))
  assert.match(await el('#paint-text').inputValue(), /红枫与山径/)
  await click('#paint [data-hide]')
  await click('[data-tab=series]')
  assert.equal(await el('[data-series="山行 · 秋色"]').count(), 0)
  await click('nav [data-tab=studio]')
  await act('save')
  assert.equal(await el('#name').inputValue(), '山行 · 秋色')
  await el('#name').fill('秋山诗画')
  await act('submit')
  await act('paint')
  assert.equal(await el('#paint-name').inputValue(), '秋山诗画')
  assert.match(await el('.paint-destination').innerText(), /追加到已有系列/)
  await click('#paint [data-hide]')
  await click('[data-tab=series]')
  await click('[data-series="秋山诗画"]')
  await act('rename')
  await el('#name').fill('山行')
  await act('submit')
  await el('.lib-head h1').filter({ hasText: '山行' }).waitFor()
  await click('[data-open]')
  assert.equal(await el('.series-target span').innerText(), '山行')
  await p.setViewportSize({ width: 1280, height: 940 })
  await snap('poem-studio')
  console.log('PASS 上传识图命名、诗文锁定、按句分镜、润色、保存配方和已有系列改名')
  await poetryUI({ p, click, act, fit })
  await cardUI({ p, click, act, fit })
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  phone.setDefaultTimeout(5000)
  phone.on('pageerror', (e) => errors.push(e.message))
  const imageId = crypto.randomUUID()
  const direct = 'https://flux.test.example/?daily=' + imageId
  const launch = 'https://test.example/app/flux.lurenpluto.bns.did?daily=' + imageId
  await phone.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.href === launch) return route.fulfill({ contentType: 'text/html', body: 'Desktop' })
    if (url.origin !== 'https://flux.test.example') return route.abort()
    if (url.pathname === '/1.0/identifiers/self') return route.fulfill({ json: { hostname: 'test.example' } })
    if (url.pathname === '/sso_refresh') return route.fulfill({ status: 401, json: {} })
    const response = await route.fetch({ url: origin + url.pathname, maxRedirects: 0 })
    return route.fulfill({ response })
  })
  await phone.goto(direct)
  const reopen = phone.getByRole('link', { name: '通过 BuckyOS 打开' })
  await reopen.waitFor()
  assert.equal(phone.url(), direct)
  assert.equal(await reopen.getAttribute('href'), launch)
  assert.ok((await reopen.boundingBox()).height >= 44)
  await phone.screenshot({ path: output + '/mobile-daily-reopen.png', animations: 'disabled' })
  await reopen.click()
  await phone.waitForURL(launch)
  await phone.goto(direct + '&daily=' + crypto.randomUUID())
  await phone.locator('#loading').waitFor({ state: 'hidden' })
  assert.equal(await reopen.count(), 0)
  await phone.close()
  console.log('PASS mobile legacy daily link · missing Flux session, explicit desktop launch, invalid target rejected')
  assert.deepEqual(errors, [])
  console.log(
    'Flux UI passed · studio, media, transfer, photo, storyboard, series, history, clipboard, SDK, Skill, settings, nine widths',
  )
} finally {
  await browser.close()
  server.close()
}
