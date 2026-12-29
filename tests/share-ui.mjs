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
    globalThis.imageCalls = []
    globalThis.testShareReply = { action: 'cancelled' }
    let saved
    globalThis.agentRpc = (service, method, params) => {
      if (service !== 'homestation') return original(service, method, params)
      globalThis.stationCalls.push({ method, params })
      if (globalThis.stationCalls.length === 1) throw Error('permission_denied')
      if (method === 'drafts.save') {
        saved = { id: 'draft-test', state: 'draft', ...params.draft }
        return saved
      }
      if (method === 'drafts.get') return saved
      return { objId: params.objId, object: rows.find((r) => r.file.obj_id === params.objId).file }
    }
    return rows.map((r) => r.file.obj_id)
  }, scope)
  assert.equal(new Set(files).size, 4)
  await p.route('**/embed/sysdlg/share', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<script type="module">
      import { SelectEmbedHost } from '/sdk/app-frame.mjs'
      const host = new SelectEmbedHost({accept: () => true, onInit: ({params}) => {
        parent.imageCalls.push(params)
        document.querySelector('button').onclick = () => host.result(parent.testShareReply)
      }})
    </script><button>确认模拟结果</button>`,
  }))
  await get('.picture-tile [data-open]').nth(1).click()
  await click('#body [data-act=share]')
  assert.equal(await get('.share-stage img').count(), 1)
  assert.equal(await get('#share-caption').inputValue(), '')
  await click('[data-sh-drop]')
  assert(await get('[data-sh-go]').isDisabled())
  await click('[data-sh-choice="1"]')
  await singleCaption(a)
  const authorText = await get('#share-caption').inputValue()
  const openShare = async () => {
    await click('[data-sh-go]')
    const frame = p.frameLocator('[data-buckyos-sysdlg=share] iframe')
    await frame.getByRole('button').click()
    await get('#share[open]').waitFor()
  }
  await openShare()
  await get('[data-sh-status]').filter({ hasText: '已取消' }).waitFor()
  assert.equal(await get('#share-caption').inputValue(), authorText)
  await p.evaluate(() => { globalThis.testShareReply = { action: 'handed_off', shareId: 'one' } })
  await openShare()
  await get('[data-sh-status]').filter({ hasText: '已交给目标应用' }).waitFor()
  assert(await get('[data-sh-go]').isDisabled())
  assert.deepEqual(await p.evaluate(() => globalThis.stationCalls), [])
  const calls = await p.evaluate(() => globalThis.imageCalls)
  assert.equal(calls.length, 2)
  assert.equal(calls[0].source.objectId, files[1])
  assert.equal(calls[0].caption, authorText.trim())
  assert.equal(calls[0].preferred, 'homestation')
  assert.deepEqual(calls[1], calls[0])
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
  assert(await get('[data-sh-go]').isHidden())
  await click('[data-sh-single]')
  assert.equal(await get('.share-stage img').count(), 1)
  assert(await get('[data-sh-go]').isVisible())
  await click('[data-sh-single]')
  assert.equal(await get('.share-stage img').count(), 4)
  assert.equal(await get('#share-caption').inputValue(), caption)
  await click('[data-sh-draft]')
  await get('[data-sh-status]').filter({ hasText: '权限' }).waitFor()
  await click('[data-sh-draft]')
  const link = get('#share footer a')
  await link.waitFor()
  assert.equal(await link.getAttribute('href'), 'https://flux.test/homestation?draft=draft-test')
  assert(await get('[data-sh-draft]').isDisabled())
  assert.equal(await p.evaluate(() => globalThis.imageCalls.length), 2)
  const all = await p.evaluate(() => globalThis.stationCalls)
  const saved = all.find((c) => c.method === 'drafts.save').params.draft
  assert.equal(saved.input.text, caption)
  assert.deepEqual(saved.input.attachments.map((item) => item.object), [1, 2, 3, 0].map((i) => files[i]))
  assert(!all.some((c) => c.method === 'publish.create'))
  await click('[data-sh-name]')
  assert(await link.isHidden())
  await click('[data-sh-close]')
  await p.setViewportSize(size)
  console.log('PASS SDK 分享窗口、取消与交接、图集还原、滑动、拒绝重试、HomeStation 私有草稿和顺序')
}
