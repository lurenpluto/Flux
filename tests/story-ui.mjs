import assert from 'node:assert/strict'
import { storyExample } from '../web/story.js'

const board = {
  title: '茶杯里的云鲸',
  continuity: '左侧是系蓝领巾的橘猫，右侧是戴红蝴蝶结的白猫。木桌上有青瓷茶杯，暖色水粉童书风。',
  shots: [
    { title: '茶点时间', image: '平视中景，两只猫坐在桌边，橘猫把一块柠檬蛋糕推向白猫。', motion: '推近桌面，瓷杯微微颤动。' },
    { title: '茶雾升起', image: '贴近杯沿，一缕浓白茶雾螺旋升起，两双猫眼好奇地凑近。', motion: '镜头随茶雾上摇，白雾在半空舒展开。' },
    { title: '空中巡游', image: '仰拍广角，一头半透明的云鲸弓身掠过天花板，两只猫仰头追望。', motion: '云鲸绕屋一周后化作光点，镜头跟着尾鳍转动。' },
    { title: '一屋星光', image: '俯视全景，满屋细碎星光倒映在茶水中，两只猫伸爪去接。', motion: '缓缓拉远，最后一颗星落在猫爪上。' },
  ],
}

export async function storyUI(a, b) {
  const { p, click, act } = a
  const get = (selector) => p.locator(selector)
  await p.evaluate(async (board) => {
    const images = await Promise.all(['snow', 'canal', 'coast', 'train'].map(globalThis.scene))
    const original = globalThis.modelRpc
    globalThis.scripts = []
    globalThis.modelRpc = (method, r) => {
      if (method === 'routing.groups.list') return {
        groups: [{
          name: '长篇创作', version: 3, group_id: 'studio-writing',
          usecases: { 'llm.write': { model: { value: 'writer@studio' } } },
        }],
      }
      if (method === 'route.resolve' && r.logical_model === 'llm.write') {
        return { selected_exact_model: 'writer@studio' }
      }
      if (method === 'helper.llm_chat') {
        globalThis.scripts.push(r)
        return {
          task_id: 'board', status: 'succeeded', usage: { total_tokens: 214 },
          route_trace: { final_model: 'writer@studio' },
          message: { content: [{ type: 'text', text: JSON.stringify(board) }] },
        }
      }
      const result = original(method, r)
      if (method === 'helper.text_to_image') {
        result.task_id = 'board-image-' + globalThis.renderCalls.length
        result.images = [images[globalThis.renderCalls.length - 1]]
        result.usage = { total_tokens: 300 }
      }
      return result
    }
  }, board)
  await click('nav [data-tab=studio]')
  await a.idea(storyExample)
  await act('alternate')
  await click('[data-variation=series]')
  assert.equal(await get('#story-outline').inputValue(), storyExample)
  await get('#story-outline').fill(storyExample + '清晨的天色渐亮。')
  await click('[data-shots="2"]')
  assert.match(await get('#instruction').inputValue(), /恰好 2 个/)
  await click('[data-shots="4"]')
  await p.screenshot({ path: 'test-results/story-setup.png' })
  await act('run')
  await get('.shot').nth(3).waitFor()
  const scripts = await p.evaluate(() => globalThis.scripts)
  assert.equal(scripts.length, 1)
  assert.equal(scripts[0].route_group, 'studio-writing')
  assert.match(scripts[0].messages[0].content[0].text, /同一本绘本/)
  assert.match(scripts[0].messages[0].content[0].text, /恰好 4 个/)
  assert.equal(await p.evaluate(() => globalThis.renderCalls.length), 0)
  await p.screenshot({ path: 'test-results/story-review.png' })
  await get('.shot summary').nth(1).click()
  await get('#still-1').fill('杯口特写，浓白茶雾卷成一道透亮的弧线。')
  await get('#motion-1').fill('茶雾升起，缓慢移焦到杯沿。')
  const updated = JSON.parse(await get('#reply').inputValue())
  assert.equal(updated.shots[1].motion, '茶雾升起，缓慢移焦到杯沿。')
  await act('copy-video')
  const video = await p.evaluate(() => navigator.clipboard.readText())
  assert.match(video, /0–2s .*柠檬蛋糕/)
  assert.match(video, /移焦到杯沿/)
  assert.match(video, /6–8s .*满屋细碎星光/)
  await act('apply')
  await get('[data-back-story]').waitFor()
  assert.equal(await get('#paint-name').inputValue(), board.title)
  await click('[data-back-story]')
  assert.match(await get('#still-1').inputValue(), /透亮的弧线/)
  await act('apply')
  await click('.paint-preview summary')
  const preview = await get('.paint-preview div').textContent()
  assert.doesNotMatch(preview, /移焦到杯沿|初见。|下一刻|靠近。|余韵。/)
  assert.equal(await p.evaluate(() => globalThis.renderCalls.length), 0)
  await click('#paint-start')
  await get('#paint-title').filter({ hasText: '作品已保存' }).waitFor({ timeout: 20000 })
  const renders = await p.evaluate(() => globalThis.renderCalls)
  assert.equal(renders.length, 4)
  assert.equal(new Set(renders.map((row) => row.request.idempotency_key)).size, 4)
  const moments = ['柠檬蛋糕', '透亮的弧线', '掠过天花板', '满屋细碎星光']
  renders.forEach(({ request }, i) => {
    assert(preview.includes(request.prompt))
    assert(request.prompt.includes(board.continuity))
    assert.deepEqual(moments.filter((event) => request.prompt.includes(event)), [moments[i]])
  })
  assert.match(await get('.paint-usage').innerText(), /本次创作合计 · 1,414 tokens/)
  await a.status('已同步')
  await click('[data-share-batch]')
  assert.equal(await get('.share-stage img').count(), 4)
  await click('[data-sh-close]')
  await click('[data-series-view]')
  await b.wake()
  await b.status('已同步')
  await b.click('nav [data-tab=series]')
  await b.click('[data-series="茶杯里的云鲸"]')
  const works = b.p.locator('.picture-tile [data-open]')
  await works.nth(3).waitFor()
  await b.status('已同步')
  assert.match(await works.nth(1).innerText(), /2 \/ 4 · 茶雾升起/)
  await works.nth(1).click()
  await b.click('.shot-video summary')
  assert.equal(await b.p.locator('.shot-video p').textContent(), video)
  await b.act('copy-motion')
  assert.equal(await b.p.evaluate(() => navigator.clipboard.readText()), video)
  assert(await b.fit())
  await b.act('reuse')
  assert.match(await b.p.locator('#prompt').innerText(), /透亮的弧线/)
  assert.match(await b.p.locator('.note h2').textContent(), /清晨的天色渐亮/)
  await b.click('[data-format=video]')
  assert.match(await b.p.locator('#prompt').innerText(), /移焦到杯沿/)
  console.log('PASS 故事分镜使用衍生策略和 Skill，编辑、复制、确认后逐张生图并跨端恢复视频提示词')
}
