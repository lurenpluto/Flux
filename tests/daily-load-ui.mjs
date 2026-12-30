import assert from 'node:assert/strict'

export async function dailyLoadUI(browser, origin, delay = 70) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/runtime.json', (route) => route.fulfill({ json: { scheduler: 'ready' } }))
  await page.route('**/platform.js', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `
      export * from './platform.js?real'
      import { start } from './recipe.js'
      import { createPlan, localTime, newRun } from './daily.js'
      import { initial } from './preferences.js'
      export function connect() {
        const rows = new Map(), recipe = start(), name = '晚风'
        const rev = (n) => ({ version: 1, obj_id: 'jobj:' + String(n).padStart(64, '0') })
        for (let i = 0; i < 36; i++) {
          const id = crypto.randomUUID()
          rows.set(id, { id, recipe, kind: 'history', star: true, date: i + 1, rev: rev(i) })
        }
        const src = { id: crypto.randomUUID(), kind: 'series', name, recipe, date: 90, rev: rev(90) }
        rows.set(src.id, src)
        const p = createPlan(src, {
          name, theme: '茶馆', level: 2, locks: ['style'], time: '00:00', zone: 'Asia/Shanghai',
          days: [0, 1, 2, 3, 4, 5, 6], limit: 8, end: '', caption: 'both', voice: 'story', notify: true,
        }, initial, Date.now() - 86400000)
        p.rev = rev(100)
        const r = newRun(p, localTime(p.zone).day)
        Object.assign(r, { state: 'done', step: 'done', work: rev(91).obj_id, rev: rev(101) })
        rows.set(r.image.id, {
          ...src, id: r.image.id, rev: rev(91), date: 91,
          cover: document.createElement('canvas').toDataURL('image/jpeg'),
          picture: { batch: r.id, index: 1, total: 1, width: 300, height: 150 },
        })
        const wait = () => new Promise((resolve) => setTimeout(resolve, ${delay}))
        globalThis.reads = 0
        return {
          scope: 'daily-load', user: 'alice', pull: async () => {},
          remote: {
            heads: async () => new Map([...rows].map(([id, row]) => [id, row.rev])),
            async read(id) {
              reads++
              await wait()
              return rows.get(id)
            },
            daily: {
              async plans() { await wait(); return [p] },
              async runs() { await wait(); return [r] },
            },
          },
        }
      }`,
  }))
  try {
    await page.goto(origin)
    await page.locator('#loading').waitFor({ state: 'hidden' })
    await page.click('[data-tab="daily"]')
    const image = page.locator('#daily .dl-featured [data-open] img')
    await image.waitFor({ timeout: 4500 })
    const count = await page.evaluate(() => reads)
    assert.ok(count < 38, '今日作品不应排在全部历史记录之后')
    const first = await image.elementHandle()
    await page.locator('#account').filter({ hasText: '已同步' }).waitFor()
    assert.equal(await page.evaluate(() => reads), 38)
    assert.ok(await first.evaluate((img) => img.isConnected))
    assert.deepEqual(errors, [])
    console.log('PASS 持续创作优先显示今日作品，后台补齐历史，已展示的缩略图保持原位')
  } finally {
    await page.close()
  }
}
