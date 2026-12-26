import assert from 'node:assert/strict'
import { captionUI, singleCaption } from './caption-ui.mjs'

export async function shareUI(a, scope) {
  const { p, act, click } = a
  const get = (s) => p.locator(s)
  const size = p.viewportSize()
  const files = await p.evaluate(async (scope) => {
    const { database } = await import('./platform.js')
    const rows = (await (await database(scope)).all())
      .filter((r) => r.name === '茶杯里的云鲸' && r.picture && !r.deleted)
      .sort((a, b) => a.picture.index - b.picture.index)
    const original = globalThis.agentRpc
    globalThis.stationCalls = []
    globalThis.agentRpc = (service, method, params) => {
      if (service !== 'homestation') return original(service, method, params)
      globalThis.stationCalls.push({ method, params })
      if (globalThis.stationCalls.length === 1) throw Error('permission_denied')
      return { objId: params.objId, object: rows.find((r) => r.file.obj_id === params.objId).file }
    }
    return rows.map((r) => r.file.obj_id)
  }, scope)
  assert.equal(new Set(files).size, 4)
  await p.context().route('https://flux.test/homestation**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>HomeStation</title>' }))
  await get('.picture-tile [data-open]').nth(1).click()
  await click('#body [data-act=share]')
  assert.equal(await get('.share-stage img').count(), 1)
  assert.equal(await get('#share-caption').inputValue(), '')
  await click('[data-sh-drop]')
  assert(await get('[data-sh-go]').isDisabled())
  await click('[data-sh-choice="1"]')
  await singleCaption(a)
  await p.evaluate(() => {
    globalThis.restoreOpen = window.open
    window.open = () => null
  })
  await click('[data-sh-go]')
  await get('[data-sh-status]').filter({ hasText: '权限' }).waitFor()
  await click('[data-sh-go]')
  const link = get('#share footer a')
  await link.waitFor()
  const single = JSON.parse(new URL(await link.getAttribute('href')).searchParams.get('compose'))
  assert.deepEqual(single.attachments.map((r) => r.object), [files[1]])
  await click('[data-sh-name]')
  assert(await link.isHidden())
  await p.evaluate(() => { window.open = globalThis.restoreOpen })
  await click('[data-sh-close]')
  await act('share')
  assert.equal(await get('.share-stage img').count(), 4)
  await get('.share-stage').press('ArrowRight')
  assert.match(await get('.share-pager').innerText(), /2 \/ 4/)
  await click('[data-sh-left]')
  await click('[data-sh-next]')
  await click('[data-sh-drop]')
  await click('[data-sh-pick]')
  await click('[data-sh-choice="0"]')
  await click('[data-sh-pick]')
  await click('[data-sh-index="0"]')
  const caption = await captionUI(a)
  assert(await a.fit())
  await p.screenshot({ path: 'test-results/share.png' })
  await p.setViewportSize({ width: 360, height: 780 })
  assert(await a.fit())
  const preview = await get('.share-preview').boundingBox()
  assert(preview.y + preview.height <= (await get('.share-editor').boundingBox()).y)
  await p.screenshot({ path: 'test-results/share-mobile.png' })
  await get('.share-stage').evaluate((el) => el.scrollLeft = el.clientWidth * 2)
  await get('.share-pager').filter({ hasText: '3 / 4' }).waitFor()
  const popup = p.context().waitForEvent('page')
  await click('[data-sh-go]')
  const tab = await popup
  await tab.waitForURL('https://flux.test/homestation**', { timeout: 6000 })
  assert(await tab.evaluate(() => window.opener === null))
  const url = new URL(tab.url())
  assert.deepEqual([...url.searchParams.keys()], ['compose'])
  const attachments = [1, 2, 3, 0].map((i, j) => ({
    kind: 'image', object: files[i], status: 'uploaded', name: 'Flux-0' + (j + 1) + '.webp',
  }))
  assert.deepEqual(JSON.parse(url.searchParams.get('compose')), { text: caption, attachments })
  assert.deepEqual(await p.evaluate(() => globalThis.stationCalls), [files[1], files[1], ...attachments.map((r) => r.object)]
    .map((objId) => ({ method: 'object.register', params: { objId } })))
  await tab.close()
  await click('[data-sh-close]')
  await p.setViewportSize(size)
  console.log('PASS HomeStation 单图、系列顺序、滑动、拒绝重试和弹窗拦截，仅传入所选原图与文案')
}
