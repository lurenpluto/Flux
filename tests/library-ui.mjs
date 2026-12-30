import assert from 'node:assert/strict'

export async function libraryUI(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(6000)
  await page.route('**/platform.js', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `
      export * from './platform.js?real'
      import { start } from './recipe.js'
      export function connect() {
        const rows = new Map()
        const canvas = document.createElement('canvas')
        const ctx = canvas.getContext('2d')
        globalThis.addWork = (name, date) => {
          const id = crypto.randomUUID()
          ctx.fillStyle = 'hsl(' + date * 41 + ',60%,50%)'
          ctx.fillRect(0, 0, canvas.width, canvas.height)
          const recipe = start()
          const rev = { version: date, obj_id: 'test-' + date }
          const picture = { batch: id, index: 1, total: 1, width: 300, height: 150 }
          rows.set(id, name
            ? { id, name, date, kind: 'series', recipe, picture, cover: canvas.toDataURL('image/jpeg'), rev }
            : { id, date, kind: 'history', recipe, star: false, rev })
          return id
        }
        globalThis.first = addWork('山居', 20)
        globalThis.checks = 0
        return {
          user: 'alice', scope: 'mobile', pull: async () => {},
          remote: {
            async heads() {
              checks++
              return new Map([...rows].map(([id, r]) => [id, r.rev]))
            },
            async read(id) {
              await new Promise((resolve) => setTimeout(resolve, 25))
              return rows.get(id)
            },
          },
        }
      }`,
  }))
  await page.goto(origin)
  await page.locator('#account').filter({ hasText: '已同步' }).waitFor()
  await page.click('[data-tab="series"]')
  await page.click('[data-series="山居"]')
  await page.evaluate(async () => {
    const host = document.querySelector('#library')
    const ref = () => host.querySelector('[data-open="' + first + '"] img')
    let image = ref()
    await image.decode()
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    let loads = 0, swaps = 0, batches = 0, size = 1
    host.addEventListener('load', (e) => { if (e.target === ref()) loads++ }, true)
    const observer = new MutationObserver(() => {
      if (image !== ref()) {
        image = ref()
        swaps++
      }
      const count = host.querySelectorAll('.tile').length
      if (size !== count) {
        size = count
        batches++
      }
    })
    observer.observe(host, { childList: true, subtree: true })
    globalThis.finish = () => {
      observer.disconnect()
      return { size, loads, swaps, batches }
    }
    for (let i = 1; i <= 12; i++) addWork(i % 3 ? '山居' : '', i)
    dispatchEvent(new Event('online'))
  })
  await page.waitForFunction(() => document.querySelectorAll('#library .tile').length === 9)
  await page.locator('#account').filter({ hasText: '已同步' }).waitFor()
  const result = await page.evaluate(() => finish())
  assert.equal(result.size, 9)
  assert.equal(result.swaps, 0)
  assert.equal(result.loads, 0)
  assert.ok(result.batches < 8)
  await page.evaluate(async () => {
    globalThis.reading = document.querySelectorAll('#library [data-open]')[3]
    reading.scrollIntoView()
    await new Promise((resolve) => requestAnimationFrame(resolve))
    globalThis.topBefore = reading.getBoundingClientRect().top
    globalThis.newest = addWork('山居', 30)
    dispatchEvent(new Event('online'))
  })
  await page.waitForFunction(() => document.querySelector('#library [data-open]').dataset.open === newest)
  assert.ok(await page.evaluate(() => reading.isConnected && Math.abs(reading.getBoundingClientRect().top - topBefore) < 2))
  await page.click('#library [data-act="back"]')
  await page.evaluate(() => {
    globalThis.cover = document.querySelector('[data-series="山居"] img')
    addWork('山居', 18)
    addWork('远游', 40)
    dispatchEvent(new Event('online'))
  })
  await page.locator('[data-series="远游"]').waitFor()
  await page.locator('[data-series="山居"]').filter({ hasText: '11 张图片' }).waitFor()
  assert.ok(await page.evaluate(() => cover === document.querySelector('[data-series="山居"] img')))
  await page.evaluate(() => {
    globalThis.previousCover = cover.src
    addWork('山居', 50)
    dispatchEvent(new Event('online'))
  })
  await page.waitForFunction(() => document.querySelector('[data-series="山居"] img').src !== previousCover)
  await page.evaluate(() => {
    globalThis.before = checks
    globalThis.changes = 0
    const observer = new MutationObserver(() => changes++)
    const options = { childList: true, subtree: true, attributes: true }
    observer.observe(document.querySelector('#library'), options)
    observer.observe(document.querySelector('#account'), options)
    document.dispatchEvent(new Event('visibilitychange'))
    dispatchEvent(new Event('focus'))
  })
  await page.waitForFunction(() => checks > before)
  assert.equal(await page.evaluate(() => changes), 0)
  await page.click('[data-tab="history"]')
  assert.equal(await page.locator('#library .tile').count(), 4)
  console.log('PASS mobile sync, stable thumbnails, reading position, cover updates and idle foreground checks', result)
  assert.deepEqual(errors, [])
  await page.close()
}
