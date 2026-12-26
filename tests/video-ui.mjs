import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const sample = Buffer.from('GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAH9EU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHGTbuMU6uEElTDZ1OsggEiTbuMU6uEHFO7a1OsggHn7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkBNgIRMYXZmV0GETGF2ZkSJiECPQAAAAAAAFlSua9euAQAAAAAAAE7XgQFzxYgAAAAAAAAAAZyBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhB3NZQDgkLCBSLqBgJqBAlWwhFW5gQFV7oEA7AEAAAAAAAACAAASVMNn0HNzzWPAi2PFiAAAAAAAAAABZ8iYRaOHRU5DT0RFUkSHi0xhdmMgbGlidnB4Z8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMS4wMDAwMDAwMDAAH0O2devngQCjzYEAAIAQBQCdASpIAIAAAEcIhYWIhYSIAgICdaoD+AP6AgbX20+pvcReWAa6m9xF5YBrqb3C4P7wUx//kb+PnRv/I4//4C8dTalf/AAAo5eBAfQA8QEABRCsABgAGFgv9AAIiPiAABxTu2uRu4+zgQC3iveBAfGCAXfwgQM=', 'base64')

export async function videoUI(a, b) {
  const { p, click, act } = a
  const get = (s) => p.locator(s)
  await p.evaluate(() => {
    const original = globalThis.modelRpc
    globalThis.videoCalls = []
    globalThis.modelRpc = (method, r) => {
      if (method === 'models.list') return { models: globalThis.videoReady ? [{ exact_model: 'movie@studio', api_types: ['video.generate'] }] : [] }
      if (method === 'helper.llm_chat') {
        return {
          task_id: 'direct', status: 'succeeded', usage: { total_tokens: 101 },
          message: { content: [{ type: 'text', text: JSON.stringify({ motions: ['远景','中景','近景','特写'] }) }] },
        }
      }
      if (method === 'route.resolve' && r.api_type === 'video.generate') {
        globalThis.videoRoute = r
        return { selected_exact_model: 'movie@studio' }
      }
      if (method === 'helper.video_generate') {
        globalThis.videoCalls.push(r)
        return { status: 'running', task_id: 't-film', route_trace: { final_model: 'movie@studio' } }
      }
      if (method === 'get_task' && r.task_id === 't-film') throw Error('task_not_found')
      return original(method, r)
    }
  })
  await act('film')
  await get('.film-models p').filter({ hasText: '没有可用的视频模型' }).waitFor()
  assert(await get('[data-film-start]').isDisabled())
  assert(await get('#film .handoff[open]').isVisible())
  assert.equal(await p.evaluate(() => globalThis.videoCalls.length), 0)
  await p.screenshot({ path: 'test-results/film-empty.png' })
  await p.evaluate(() => { globalThis.videoReady = true })
  await click('[data-check-models]')
  await get('.film-models summary').filter({ hasText: '可用视频模型 · 1' }).waitFor()
  assert(await get('[data-film-start]').isEnabled())
  await click('#film .handoff summary')
  assert.equal(await get('[data-shot]').count(), 4)
  await click('[data-shot="1"]')
  assert.match(await get('#film-motion').inputValue(), /移焦到杯沿/)
  await click('[data-move-back]')
  assert.match(await get('#film-prompt').inputValue(), /@\{shot1\} .*透亮的弧线/)
  await click('[data-move-next]')
  await get('.film-remove').last().click()
  await get('.film-remove').last().click()
  await click('[data-pair]')
  assert.match(await get('#film-prompt').inputValue(), /从首帧/)
  await get('.film-remove').last().click()
  assert.match(await get('.film-heading').innerText(), /图片动态化/)
  await click('[data-film-pick-toggle]')
  for (const name of ['茶雾升起', '空中巡游', '一屋星光']) {
    await get('[data-film-pick]').filter({ hasText: name }).click()
  }
  await click('[data-film-pick-toggle]')
  await click('[data-direct]')
  await get('[data-revert]').waitFor()
  assert.equal(await get('#film-motion').inputValue(), '特写')
  await click('[data-revert]')
  await get('#film-motion').fill('拉远，停在猫爪上的星星')
  await get('#film-seconds').selectOption('8')
  await get('#film-audio').selectOption('none')
  assert(await a.fit())
  await p.screenshot({ path: 'test-results/film.png' })
  await p.setViewportSize({ width: 360, height: 800 })
  assert(await a.fit())
  await p.screenshot({ path: 'test-results/film-mobile.png' })
  await p.setViewportSize({ width: 1250, height: 860 })
  await click('[data-film-start]')
  try {
    await get('[data-resume]').waitFor()
  } catch (e) {
    throw Error((await get('#film').innerText()).slice(-600), { cause: e })
  }
  assert.match(await get('#film .paint-error').innerText(), /应用身份/)
  const [calls, route] = await p.evaluate(() => [globalThis.videoCalls, globalThis.videoRoute])
  assert.equal(calls.length, 1)
  assert.equal(route.requirements.video.reference_images, 4)
  const request = calls[0]
  assert.equal(request.output.audio, 'none')
  assert.equal(request.conditions.length, 4)
  assert(request.conditions.every((c) => c.type === 'reference_image' && c.resource.kind === 'named_object'))
  assert.match(request.prompt, /拉远，停在猫爪上的星星/)
  await p.reload()
  await get('#filmDock').waitFor()
  await p.evaluate(() => {
    globalThis.resumed = []
    globalThis.modelRpc = (method, r) => {
      globalThis.resumed.push(method)
      if (method === 'get_task' && r.task_id === 't-film') {
        const resource = { kind: 'url', url: 'https://example.invalid/signed-output' }
        const output = {
          value: { videos: [{ resource }] },
          usage: { total_tokens: 2345, video_seconds: 8, reference_images: 4 },
          cost: { amount: 0.08, currency: 'USD' },
        }
        return { task: {
          task_id: r.task_id, schema_id: 'aicc.compute/v1', phase: 'Terminal', outcome: 'Succeeded',
          creator: { user_id: 'alice', app_id: 'app:flux.lurenpluto.bns.did@alice' },
          result: { result: { output } },
        } }
      }
      if (method === 'inference.lookup') return { state: 'not_found', usage_status: 'unknown' }
      return { events: [] }
    }
  })
  let opens = 0
  await p.route('**/kapi/aicc/artifact/open', async (r) => {
    assert.equal(r.request().method(), 'POST')
    assert(r.request().headers()['x-auth'])
    assert.equal(r.request().postDataJSON().url, 'https://example.invalid/signed-output')
    opens++
    await r.fulfill({ body: sample, contentType: 'video/webm' })
  })
  await click('#filmDock')
  await click('[data-resume]')
  try {
    await get('[data-play-film]').waitFor()
  } catch (e) {
    throw Error((await get('#film').innerText()).slice(-600), { cause: e })
  }
  assert.equal(opens, 1)
  assert(!(await p.evaluate(() => globalThis.resumed)).includes('helper.video_generate'))
  assert.match(await get('.film-summary').innerText(), /2,345 tokens/)
  await a.status('已同步')
  await click('[data-play-film]')
  await p.waitForFunction(() => document.querySelector('video')?.duration === 1)
  assert(await a.fit())
  const file = p.waitForEvent('download')
  await click('[data-download-film]')
  assert.deepEqual(await readFile(await (await file).path()), sample)
  await act('close')
  const large = await p.evaluate(async () => {
    const { connect, database } = await import('./platform.js')
    const { remote, scope } = await connect()
    const rows = await (await database(scope)).all()
    const row = rows.find((r) => r.video)
    const film = await remote.original(row.file)
    const original = new Blob([film, new Uint8Array(32 * 1024 * 1024)], { type: film.type })
    const uploaded = await remote.prepare({ ...row, id: crypto.randomUUID(), original })
    return uploaded.file
  })
  assert.equal(large.size, 32 * 1024 * 1024 + sample.length)
  await b.wake()
  await b.status('已同步')
  await b.click('nav [data-tab=series]')
  await b.click('[data-series="茶杯里的云鲸"]')
  await b.p.locator('.picture-tile [data-open]').filter({ hasText: '视频 ·' }).click()
  await b.p.waitForFunction(() => document.querySelector('video')?.duration === 1)
  assert(await b.fit())
  await b.click('[data-revisit]')
  await b.click('[data-shot="3"]')
  assert.equal(await b.p.locator('#film-motion').inputValue(), '拉远，停在猫爪上的星星')
  assert.equal(await b.p.locator('#film-prompt').inputValue(), request.prompt)
  await b.click('[data-film-fold]')
  console.log('PASS 分镜选片与排序、运镜优化、刷新恢复、应用实例身份、AICC 取回、跨端播放下载')
  await p.evaluate((data_base64) => {
    const original = globalThis.modelRpc
    globalThis.modelRpc = (method, r) => {
      if (method === 'models.list') {
        return { models: [
          { exact_model: 'photo@studio', api_types: ['image.txt2img'] },
          { exact_model: 'direct@studio', api_types: ['video.generate'],
            capabilities: { video_generation: {
              keyframes: { positions: ['start','end'] }, output: { durations: { values: [6] } },
            } } },
        ] }
      }
      if (method === 'video.generate') {
        globalThis.exactRequest = r
        return {
          task_id: 't-pair', status: 'succeeded', usage: { video_seconds: 6 },
          videos: [{ resource: { kind: 'base64', mime: 'video/webm', data_base64 } }],
          route_trace: { final_model: 'direct@studio' },
        }
      }
      return original(method, r)
    }
  }, sample.toString('base64'))
  await click('nav [data-tab=series]')
  await click('[data-series="茶杯里的云鲸"]')
  await act('film')
  await get('.film-remove').last().click()
  await get('.film-remove').last().click()
  await click('[data-pair]')
  await click('[data-config-film]')
  await click('[data-mode=model]')
  await get('#pick-route').selectOption('0')
  assert.equal(await get('#pick-route option:enabled').count(), 1)
  await click('#pref-save')
  await get('#film .ai-plan').filter({ hasText: 'direct@studio' }).waitFor()
  await click('[data-film-start]')
  await get('#film .paint-error').filter({ hasText: '不支持该时长' }).waitFor()
  assert.equal(await p.evaluate(() => globalThis.exactRequest), undefined)
  await get('#film-seconds').selectOption('6')
  await click('#film .handoff summary')
  await get('#film-compress').check()
  await click('[data-film-start]')
  try {
    await get('[data-view-film]').waitFor()
  } catch (e) {
    throw Error((await get('#film').innerText()).slice(-600), { cause: e })
  }
  const exact = await p.evaluate(() => globalThis.exactRequest)
  assert.equal(exact.exact_model, 'direct@studio')
  assert.equal(exact.logical_model, undefined)
  assert.deepEqual(exact.conditions.map((c) => c.position), ['start', 'end'])
  assert(exact.conditions.every((c) => c.resource.kind === 'base64' && c.resource.mime === 'image/jpeg'))
  await click('[data-view-film]')
  await a.status('已同步')
  console.log('PASS 指定视频模型、时长阻断、JPEG 副本、首尾帧与内联视频原件')
  return large
}
