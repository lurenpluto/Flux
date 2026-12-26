import assert from 'node:assert/strict'

const drafts = [
  '从小桥走到海边，挑了四张最舍不得删的画。最后那扇亮着灯的窗，你看到了吗？',
  '借来一盏河灯，坐上沿海的列车。等雪落下，它已经变成小镇窗口的暖光。',
  '一盏灯顺流而下\n天色从海蓝走到橘红\n窗台上有了第一场雪',
]

function installMock(drafts) {
  const prior = globalThis.modelRpc
  globalThis.restoreWriter = () => { globalThis.modelRpc = prior }
  globalThis.captions = []
  globalThis.modelRpc = (method, request) => {
    if (method === 'models.list') return { models: [
      { exact_model: 'text@studio', api_types: ['llm'] },
      { exact_model: 'visual@studio', api_types: ['llm'], capabilities: { vision: true } },
    ] }
    if (method === 'route.resolve' && request.api_type === 'llm') {
      return { selected_exact_model: request.requirements?.vision ? 'visual@studio' : 'writer@studio' }
    }
    if (['helper.llm_chat', 'chat.completions.create'].includes(method)) {
      const count = globalThis.captions.push({ method, request })
      const response = {
        task_id: 'caption-' + count, status: 'succeeded', usage: { input_tokens: 222, output_tokens: 100 },
        message: { content: [{ type: 'text', text: JSON.stringify({ captions: drafts }) }] },
        route_trace: { final_model: request.exact_model || (request.requirements?.vision ? 'visual@studio' : 'writer@studio') },
      }
      if (globalThis.waitForCaption) {
        globalThis.waitForCaption = false
        return new Promise((resolve) => { globalThis.releaseCaption = () => resolve(response) })
      }
      if (globalThis.badCaption) {
        globalThis.badCaption = false
        response.message.content[0].text = 'not-json'
      }
      return response
    }
    return prior(method, request)
  }
}

export async function singleCaption({ p, click }) {
  await p.evaluate(installMock, drafts)
  await click('[data-caption-toggle]')
  await p.locator('#caption-source').selectOption('image')
  await click('[data-caption-run]')
  await p.locator('.caption-drafts').waitFor()
  const call = await p.evaluate(() => {
    const { request } = globalThis.captions[0]
    const [info, file] = request.messages[0].content
    return { route: request.logical_model, requires: request.requirements, text: info.text, mime: file.source.mime }
  })
  assert.equal(call.route, 'llm.vision')
  assert.equal(call.requires.vision, true)
  assert.equal(call.mime, 'image/jpeg')
  assert.doesNotMatch(call.text, /透亮的弧线|柠檬蛋糕|云鲸|prompts":\[/)
  assert.equal(await p.locator('#share-caption').inputValue(), '')
  await click('[data-caption-toggle]')
}

export async function captionUI(a) {
  const { p, click } = a
  const get = (s) => p.locator(s)
  const field = get('#share-caption')
  const manual = '这是一份私人草稿'
  const screen = p.viewportSize()
  const source = get('#caption-source')
  const tabs = get('.caption-drafts .seg button')
  const draft = get('.caption-drafts p')
  const run = get('[data-caption-run]')
  await field.fill(manual)
  await click('[data-caption-toggle]')
  assert.equal(await source.inputValue(), 'prompt')
  await get('#caption-notes').fill('带一点旅行的感觉')
  assert.equal(await p.evaluate(() => globalThis.captions.length), 1)
  await click('.caption-material summary')
  await click('[data-caption-copy]')
  const copied = await p.evaluate(() => navigator.clipboard.readText())
  assert.equal(await p.evaluate(() => globalThis.captions.length), 1)
  assert(await get('.caption-material img').isHidden())
  await click('.caption-material summary')
  await run.click()
  await tabs.nth(1).waitFor()
  const { request, method } = await p.evaluate(() => globalThis.captions.at(-1))
  assert.equal(method, 'helper.llm_chat')
  assert.equal(request.logical_model, 'llm.write')
  assert.equal(request.messages[0].content.length, 1)
  const text = request.messages[0].content[0].text
  assert.equal(text, copied)
  assert.match(text, /带一点旅行的感觉/)
  assert.doesNotMatch(text, /私人草稿|cyfile:|jobj:|base64|移焦到杯沿/)
  const context = JSON.parse(text.split('\n').at(-1))
  assert.equal(context.prompts.length, 4)
  for (const [i, word] of ['透亮的弧线', '掠过天花板', '满屋细碎星光', '柠檬蛋糕'].entries()) {
    assert(context.prompts[i].includes(word))
  }
  assert.equal(await field.inputValue(), manual)
  assert.deepEqual(await tabs.allTextContents(), ['日常随笔', '微故事', '短诗'])
  assert.match(await get('.caption-progress [role=status]').textContent(), /writer@studio.*322 tokens/)
  assert.match(await get('#caption-panel .ai-trace ol').textContent(), /实际模型 · writer@studio.*caption-2/)
  await tabs.nth(1).click()
  assert.equal(await draft.textContent(), drafts[1])
  assert(await a.fit())
  await p.screenshot({ path: 'test-results/share-caption.png', animations: 'disabled' })
  await click('[data-caption-apply]')
  assert.equal(await field.inputValue(), drafts[1])
  await click('[data-caption-undo]')
  assert.equal(await field.inputValue(), manual)
  await click('[data-caption-toggle]')
  await get('#caption-style').selectOption('playful')
  assert(await draft.isHidden())
  await p.evaluate(() => { globalThis.badCaption = true })
  await run.click()
  await get('.caption-progress .share-error').filter({ hasText: '草稿已保留' }).waitFor()
  assert.equal(await field.inputValue(), manual)
  await p.evaluate(() => { globalThis.waitForCaption = true })
  await run.click()
  await p.waitForFunction(() => globalThis.releaseCaption)
  assert(await run.isDisabled())
  await click('[data-sh-right]')
  await p.evaluate(() => globalThis.releaseCaption())
  await get('.caption-progress .share-error').filter({ hasText: '结果已忽略' }).waitFor()
  await click('[data-sh-left]')
  assert(await draft.isHidden())
  assert.equal(await field.inputValue(), manual)
  await click('[data-caption-settings]')
  assert.equal(await get('#phase').inputValue(), 'caption')
  await click('.route-policy summary')
  await get('#local_only').check()
  await click('[data-phase=captionVision]')
  await click('[data-mode=model]')
  await get('#pick-route').selectOption('0')
  assert.equal(await get('#pick-route option:enabled').count(), 1)
  await get('#skill').selectOption('custom')
  await get('#skill-name').fill('分享笔记')
  await get('#skill-text').fill('保留季节的变化。')
  await click('#pref-save')
  await get('#settings').waitFor({ state: 'hidden' })
  await source.selectOption('both')
  assert.match(await get('.caption-plan').textContent(), /visual@studio.*分享笔记/)
  await click('.caption-material summary')
  await get('.caption-material img').waitFor()
  await get('.caption-material img').evaluate((img) => img.decode())
  await p.screenshot({ path: 'test-results/share-caption-source.png', animations: 'disabled' })
  await click('.caption-material summary')
  await run.click()
  await draft.waitFor()
  assert.match(await get('.caption-progress [role=status]').textContent(), /visual@studio/)
  const vision = await p.evaluate(async () => {
    const { request, method } = globalThis.captions.at(-1)
    const [info, media] = request.messages[0].content
    const img = new Image()
    img.src = 'data:image/jpeg;base64,' + media.source.data_base64
    await img.decode()
    if (img.src !== document.querySelector('.caption-material img').src) throw Error('预览与提交内容不一致')
    return { type: media.type, width: img.width, height: img.height, text: info.text, model: request.exact_model, method }
  })
  assert.equal(vision.method, 'chat.completions.create')
  assert.equal(vision.model, 'visual@studio')
  assert.match(vision.text, /保留季节的变化/)
  assert.match(vision.text, /俏皮互动/)
  assert.match(vision.text, /透亮的弧线/)
  assert.equal(vision.type, 'image')
  assert.equal(vision.width, 1024)
  assert.equal(vision.height, 1024)
  await p.setViewportSize({ width: 360, height: 780 })
  await tabs.last().click()
  assert(await a.fit())
  assert(await get('#caption-panel').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await get('[data-caption-apply]').scrollIntoViewIfNeeded()
  await p.screenshot({ path: 'test-results/share-caption-mobile.png', animations: 'disabled' })
  await click('[data-caption-apply]')
  assert.equal(await field.inputValue(), drafts[2])
  const caption = drafts[2] + '\n#故事 & 光'
  await field.fill(caption)
  assert(await get('[data-caption-undo]').isHidden())
  assert.equal(await p.evaluate(() => globalThis.stationCalls.length), 2)
  assert.equal(await p.evaluate(() => globalThis.captions.length), 5)
  await p.evaluate(() => globalThis.restoreWriter())
  await p.setViewportSize(screen)
  await a.status('已同步')
  console.log('PASS 分享文案按选图发提示词、单图识图、拼图视觉模型、Skill、用量、失败保留、撤销和旧回执隔离')
  return caption
}
