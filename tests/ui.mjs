import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { serve } from '../scripts/serve.mjs'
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
  const p = await browser.newPage({
    viewport: { width: 1440, height: 960 },
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  p.on('pageerror', (e) => errors.push(e.message))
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
      fullPage: name !== 'handoff',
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
  await snap('studio')
  const first = await prompt()
  assert.match(first, /厚涂油画/)
  await act('shuffle')
  assert.notEqual(await prompt(), first)
  assert.match(await prompt(), /午夜蓝/)
  await act('undo')
  assert.equal(await prompt(), first)
  await act('redo')
  assert.notEqual(await prompt(), first)
  await click('[data-field=style]')
  await click('[data-pick="3"]')
  await act('submit')
  assert.doesNotMatch(await prompt(), /油画/)
  assert.match(await prompt(), /羊毛毡/)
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
  await act('external')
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
  await el('#task').selectOption('polish')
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
  await el('#zh').fill('一片漂浮的森林')
  await el('#en').fill('A floating forest')
  await act('submit')
  assert.equal(await el('#ref').isChecked(), false)
  assert.match(await prompt(), /floating forest/)
  assert.doesNotMatch(await prompt(), /reference image/)
  await act('undo')
  assert.equal(await el('#ref').isChecked(), true)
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
  for (const width of [1440, 1024, 815, 768, 390, 320]) {
    await p.setViewportSize({ width, height: 850 })
    await fit()
    if (width === 390) await snap('mobile')
    await act('external')
    await fit()
    if (width === 390) await snap('handoff')
    await act('close')
    await click('[data-field=scene]')
    await fit()
    await act('close')
  }
  await click('[data-tab=series]')
  await click('[data-series]')
  await act('remove')
  await act('submit')
  await el('.blank').waitFor()
  assert.deepEqual(errors, [])
  console.log('Flux UI passed · studio, media, transfer, photo, series, history, clipboard, SDK, six widths')
} finally {
  await browser.close()
  server.close()
}
