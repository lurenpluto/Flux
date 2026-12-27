import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

async function mockImages({ id, ready }) {
  const load = async (name) => {
    const bytes = new Uint8Array(await (await fetch('/scenes/' + name + '.webp')).arrayBuffer())
    let text = ''
    for (let i = 0; i < bytes.length; i += 16384) text += String.fromCharCode(...bytes.subarray(i, i + 16384))
    return { kind: 'base64', data_base64: btoa(text), mime: 'image/webp' }
  }
  globalThis.scene = load
  const [forest, city] = await Promise.all([load('forest'), load('city')])
  const source = { kind: 'named_object', obj_id: id }
  const timedOut = {
    code: 'provider_error', message: 'provider studio: HTTP request timed out after 600s https://private.invalid/secret',
    retriable: true, details: { request_id: 'aicc-remix', http_status: null },
  }
  globalThis.renderCalls = []
  globalThis.usageQueries = []
  const metering = {
    initial: { input_tokens: 120, output_tokens: 1380, image_output_tokens: 1300 },
    failure: { total_tokens: 15 },
    delayed: { total_tokens: 900 },
    done: { total_tokens: 750 },
  }
  globalThis.modelRpc = (method, r) => {
    if (method === 'usage.query') {
      globalThis.usageQueries.push(r)
      return {
        events: r.filters.task_ids.filter((key) => metering[key]).map((key) => ({
          user_id: 'alice', caller_app_id: 'flux.lurenpluto.bns.did', task_id: key,
          event_id: 'event-' + key, usage_json: metering[key],
        })),
      }
    }
    if (method === 'inference.lookup') {
      if (r.idempotency_key !== globalThis.renderCalls[0]?.request.idempotency_key || ready) {
        return { state: 'not_found', usage_status: 'unknown' }
      }
      return { state: 'running', task_id: 'initial', usage_status: 'unknown' }
    }
    if (method === 'helper.llm_chat') {
      return {
        task_id: 'polish', status: 'succeeded', usage: { total_tokens: 111 },
        message: { content: [{ type: 'text', text: JSON.stringify({ zh: '冬夜', en: 'Winter' }) }] },
      }
    }
    if (method === 'models.list') {
      return {
        models: [{ api_types: ['image.txt2img'], exact_model: 'free-image@studio' }, {
          api_types: ['llm', 'image.txt2img', 'image.img2img'],
          exact_model: 'gpt-6.3-astra@openai-main',
        }],
      }
    }
    if (method === 'route.resolve') {
      return {
        selected_exact_model: r.logical_model === 'image.img2img' ? 'reference@studio' : 'free-image@studio',
      }
    }
    if (method === 'get_task') {
      const record = {
        creator: { app_id: 'flux.lurenpluto.bns.did', user_id: 'alice' },
        task_id: r.task_id,
        schema_id: 'aicc.compute/v1',
      }
      if (r.task_id === 'old-route') {
        return { task: {
          ...record, phase: 'Terminal', outcome: 'Failed', created_at: 10000, completed_at: 106193,
          error: { code: timedOut.code, message: timedOut.message, detail: timedOut },
          progress: { progress: { status: 'same_model_retry' } },
        } }
      }
      if (r.task_id === 'delayed' && !ready) return { task: { ...record, phase: 'Running' } }
      if (r.task_id === 'initial' || r.task_id.startsWith('t-')) throw Error('task_not_found')
      const output = { value: { images: [forest] }, usage: metering.delayed }
      return { task: { ...record, phase: 'Terminal', outcome: 'Succeeded', result: { result: { output } } } }
    }
    if (['images.generate', 'helper.text_to_image', 'image.img2img'].includes(method)) {
      const log = globalThis.renderCalls
      log.push({ method, request: r })
      if (method === 'image.img2img' && r.exact_model === 'reference@studio') {
        return { task_id: 'old-route', status: 'failed', error: timedOut, route_trace: { final_model: r.exact_model } }
      }
      if (!ready && log.length === 2) {
        return { task_id: 'failure', status: 'failed', usage: metering.failure, error: { code: 'provider_unavailable' } }
      }
      if (!ready && log.length === 3) return { task_id: 'delayed', status: 'running' }
      const named = !ready && log.length === 1
      const result = {
        status: 'succeeded',
        route_trace: { final_model: r.exact_model || 'free-image@studio' },
        task_id: named ? 'initial' : method === 'image.img2img' ? 'remix' : 'done',
        usage: named ? metering.initial : method === 'image.img2img' ? { image_units: 1 } : metering.done,
        images: [named ? source : city],
      }
      if (named) {
        return new Promise((resolve) => {
          globalThis.releaseImage = () => resolve(result)
        })
      }
      return result
    }
    throw Error('意外 RPC ' + method)
  }
}

export async function paintUI(a, b, output, scope) {
  const { p, act, click } = a
  const el = (s) => p.locator(s)
  const calls = () => p.evaluate(() => globalThis.renderCalls)
  const newer = 'gpt-6.3-astra@openai-main'
  const switchModel = async () => {
    await click('#paint [data-plan]')
    await click('[data-mode=model]')
    await el('#pick-route').selectOption({ label: 'gpt-6.3-astra · openai-main' })
    assert.equal(await el('#pref-save').isEnabled(), true)
    assert.match(await el('[data-phase][aria-pressed=true] small').innerText(), /gpt-6\.3-astra/)
    await click('#pref-save')
    await el('#settings').waitFor({ state: 'hidden' })
    await el('#paint [data-plan]').filter({ hasText: newer }).waitFor()
  }
  const acceptRetry = async (index) => {
    const button = '[data-retry="' + index + '"]'
    const before = (await calls()).length
    await click(button)
    assert((await el('#decision').innerText()).includes(newer))
    await click('#decision .btn[value=cancel]')
    assert.equal((await calls()).length, before)
    await click(button)
    await click('#decision [value=accept]')
  }
  await p.evaluate(mockImages, output)
  await click('nav [data-tab=studio]')
  await click('[data-scene=snow]')
  await el('#ref').uncheck()
  await act('polish')
  await act('run')
  await el('.ai-meta').filter({ hasText: '111 tokens' }).waitFor()
  await act('apply')
  await act('paint')
  await el('#paint-name').fill('冬夜三幕')
  assert.match(await el('.paint-destination').innerText(), /新建系列「冬夜三幕」/)
  await click('[data-count="3"]')
  await el('#paint-text').fill('日落到深夜，雪山脚下暖色灯光的村庄，厚涂油画，午夜蓝与琥珀金。')
  await el('.frame-notes textarea').first().fill('风车旁的小店刚刚亮起第一盏灯。')
  await click('[data-count="4"]')
  await click('[data-count="3"]')
  assert.match(await el('.frame-notes textarea').first().inputValue(), /第一盏灯/)
  await el('#paint-avoid').check()
  assert.equal((await calls()).length, 0)
  assert(await a.fit())
  assert.equal(await el('[data-count][aria-pressed=true]').count(), 1)
  await p.screenshot({ path: 'test-results/paint.png', animations: 'disabled' })
  await click('#paint-start')
  await p.waitForFunction(() => !!globalThis.releaseImage)
  await click('#paint .ai-trace summary')
  await el('#paint .ai-trace ol').filter({ hasText: '模型处理中' }).waitFor()
  assert.match(await el('#paint .ai-trace').innerText(), /任务 ID · initial/)
  await click('#pause')
  await p.evaluate(() => globalThis.releaseImage())
  await el('[data-continue]').waitFor()
  assert.equal((await calls()).length, 1)
  assert.equal(await el('.view-art').count(), 1)
  const meter = el('.paint-usage')
  assert.match(await meter.innerText(), /1,500 tokens/)
  assert.match(await meter.innerText(), /本次创作合计 · 1,611 tokens/)
  assert.match(await meter.innerText(), /图片输出 1,300 tokens/)
  assert.equal(await el('#paint .ai-trace').getAttribute('open'), '')
  assert(await el('#paint .ai-trace ol').evaluate((ol) =>
    ol.scrollTop > 0 && ol.scrollHeight - ol.clientHeight - ol.scrollTop < 4
  ))
  assert(await a.fit())
  await p.screenshot({ path: 'test-results/paint-details.png', animations: 'disabled' })
  await click('[data-continue]')
  await el('[data-retry="1"]').waitFor({ timeout: 15000 }).catch(async (e) => {
    throw Error(await el('#paint').innerText(), { cause: e })
  })
  assert.match(await el('#paint').innerText(), /provider_unavailable/)
  await a.status('已同步')
  const first = await calls()
  assert.equal(first.length, 2)
  assert.equal(first[0].method, 'images.generate')
  assert.equal(first[0].request.exact_model, 'free-image@studio')
  assert.match(first[0].request.prompt, /第一盏灯/)
  assert.match(first[0].request.negative_prompt, /水印/)
  assert.equal(first[0].request.n, 1)
  assert.notEqual(first[0].request.idempotency_key, first[1].request.idempotency_key)
  await click('[data-continue]')
  await el('#live-phase').filter({ hasText: '模型处理中' }).waitFor()
  await click('[data-fold]')
  await el('#paintDock').waitFor()
  assert.equal((await calls()).length, 3)
  await p.reload()
  await p.evaluate(mockImages, { ...output, ready: true })
  await a.status('已同步')
  await click('#paintDock')
  await click('[data-take="2"]')
  await el('.view-art').nth(1).waitFor()
  await el('[data-retry="1"]').waitFor()
  assert.equal((await calls()).length, 0)
  await switchModel()
  await acceptRetry(1)
  await el('#paint-title').filter({ hasText: '作品已保存' }).waitFor()
  await a.status('已同步')
  assert.equal((await calls()).length, 1)
  assert.equal((await calls())[0].request.exact_model, newer)
  assert.equal((await calls())[0].method, 'images.generate')
  assert.match(await meter.innerText(), /生图合计 · 3,150 tokens/)
  assert.match(await meter.innerText(), /本次创作合计 · 3,165 tokens/)
  await p.screenshot({ path: 'test-results/results.png' })
  await click('[data-series-view]')
  assert.equal(await el('.picture-tile').count(), 3)
  assert.match(await el('#library .usage-panel').innerText(), /3,150 tokens/)
  assert.equal(await el('.tile-usage').first().innerText(), '1,500 tokens')
  for (let i = 1; i <= 3; i++) {
    assert((await el('.picture-tile').nth(i - 1).innerText()).startsWith(i + ' / 3'))
  }
  await p.screenshot({ path: 'test-results/picture-series.png' })
  await el('.picture-tile button[data-open]').filter({ hasText: '1 / 3' }).click()
  const state = el('#art-state')
  await state.filter({ hasText: '校验通过' }).waitFor().catch(async (e) => {
    throw Error(await state.innerText(), { cause: e })
  })
  assert.match(await el('.art-prompt').innerText(), /第一盏灯/)
  assert.match(await el('.art-info .usage-panel').innerText(), /输入 120 tokens · 输出 1,380 tokens/)
  await p.screenshot({ path: 'test-results/artwork.png' })
  await act('reuse')
  assert.match(await el('#prompt').innerText(), /第一盏灯/)
  console.log(
    'PASS 分镜预览、手选模型、具名图片转存、暂停继续、部分失败保留、刷新只取回、单张重试、用原配方继续创作',
  )
  await b.p.reload()
  await b.status('已同步')
  await b.p.evaluate(mockImages, { ...output, ready: true })
  await b.click('[data-tab=series]')
  await b.click('[data-series="冬夜三幕"]')
  await b.p.locator('#library .usage-panel').filter({ hasText: '3,150 tokens' }).waitFor()
  assert.deepEqual(await b.p.evaluate(() => globalThis.usageQueries[0].filters.task_ids.sort()),
    ['delayed', 'done', 'initial'])
  assert.equal(await b.p.evaluate(() => globalThis.renderCalls.length), 0)
  assert(await b.fit())
  await b.p.screenshot({ path: 'test-results/mobile-usage.png' })
  assert.equal(await b.p.locator('.picture-tile').count(), 3)
  await b.p.locator('.picture-tile button[data-open]').filter({ hasText: '1 / 3' }).click()
  await b.p.locator('#art-state').filter({ hasText: '校验通过' }).waitFor()
  assert(await b.fit())
  const file = b.p.waitForEvent('download')
  await b.act('original')
  assert.deepEqual(await readFile(await (await file).path()), await readFile('web/scenes/snow.webp'))
  await b.act('close')
  console.log('PASS 第二台设备打开作品，下载原图与 AICC 输出逐字节一致')
  await el('#ref').check()
  await act('paint')
  await el('#paint-name').fill('附图再创作')
  await click('#paint-start')
  await el('[data-retry="0"]').waitFor()
  assert.equal(await el('.series-target span').textContent(), '附图再创作')
  const img = (await calls()).at(-1)
  assert.equal(img.method, 'image.img2img')
  assert.equal(img.request.images[0].mime, 'image/jpeg')
  assert.equal(img.request.exact_model, 'reference@studio')
  assert(!('n' in img.request))
  for (const reload of [false, true]) {
    if (reload) {
      await p.reload()
      await p.evaluate(mockImages, { ...output, ready: true })
      await a.status('已同步')
      await click('#paintDock')
    }
    await el('[data-failure="0"]').filter({ hasText: '模型服务请求超时 · 任务耗时 96.2 秒 · AICC 已重试同一模型' }).waitFor()
    assert.equal(await el('[data-take]').count(), 0)
    assert.match(await el('.frame-usage').innerText(), /token 用量未上报/)
    await click('#paint .ai-trace summary')
    await click('#paint .trace-copy')
    await el('#paint .trace-copy').filter({ hasText: '已复制' }).waitFor()
    const trace = await p.evaluate(() => navigator.clipboard.readText())
    for (const s of ['任务 ID · old-route', 'reference@studio', 'provider_error', '请求 ID aicc-remix',
      '服务标记为可重试', '96.2 秒', '配置上限']) assert(trace.includes(s), trace)
    assert.doesNotMatch(trace, /secret|private.invalid/)
    assert(await a.fit())
    if (reload) {
      assert.equal((await calls()).length, 0)
      await p.screenshot({ path: 'test-results/paint-timeout.png', animations: 'disabled' })
    }
    await click('#paint .ai-trace summary')
  }
  console.log('PASS 生图超时显示任务实际耗时和重试，刷新补查并复制脱敏诊断，不重复生图')
  await switchModel()
  await p.screenshot({ path: 'test-results/new-model.png', animations: 'disabled' })
  await acceptRetry(0)
  await el('#paint-title').filter({ hasText: '作品已保存' }).waitFor()
  assert.match(await meter.innerText(), /token 用量未上报/)
  assert.match(await el('.frame-usage').innerText(), /图片计量 1 张/)
  assert.equal(await el('[data-failure]').count(), 0)
  assert.equal((await calls()).length, 1)
  const remix = (await calls()).at(-1)
  assert.equal(remix.method, 'image.img2img')
  assert.equal(remix.request.exact_model, newer)
  assert.notEqual(remix.request.idempotency_key, img.request.idempotency_key)
  await click('[data-finish]')
  await a.status('已同步')
  await click('nav [data-tab=series]')
  await click('[data-series="附图再创作"]')
  assert.equal(await el('.picture-tile').count(), 1)
  await act('rename')
  await el('#name').fill('冬夜三幕')
  await act('submit')
  await el('#error').filter({ hasText: '同名系列' }).waitFor()
  await el('#name').fill('山城新作')
  await act('submit')
  await el('.lib-head h1').filter({ hasText: '山城新作' }).waitFor()
  await a.status('已同步')
  await click('nav [data-tab=studio]')
  assert.equal(await el('.series-target span').innerText(), '山城新作')
  console.log('PASS 文生图、参考图生图重试都重新读取用户选择，确认前提示，SDK 精确传入 6.3')
  await el('#ref').uncheck()
  await act('paint')
  await click('[data-plan]')
  await click('#pref-reset')
  await click('#pref-save')
  await el('#settings').waitFor({ state: 'hidden' })
  await el('#paint-name').fill('断线后同步')
  await a.status('已同步')
  a.state.offline = true
  await click('#paint-start')
  await el('#paint-title').filter({ hasText: '作品已保存' }).waitFor()
  assert.equal((await calls()).at(-1).method, 'helper.text_to_image')
  await click('[data-finish]')
  await a.status('同步异常')
  await p.reload()
  await a.status('同步异常')
  await click('[data-tab=series]')
  await click('[data-series="断线后同步"]')
  await click('.picture-tile [data-open]')
  await state.filter({ hasText: '本机原图' }).waitFor()
  await act('close')
  a.state.offline = false
  await a.wake()
  await a.status('已同步')
  await click('.picture-tile [data-open]')
  await state.filter({ hasText: 'OOD 原图' }).waitFor()
  await act('close')
  console.log('PASS 原图上传遇到断网后，本机重载保留原图，重连后确认 OOD 原图并释放临时副本')
  console.log('PASS 参考图路由与独立系统文生图，嵌套设置对当前预览生效')
  const taskId = 't-' + '1'.repeat(32)
  await p.evaluate(async ({ scope, taskId }) => {
    const { database } = await import('./platform.js')
    const { plan } = await import('./batch.js')
    const { start } = await import('./recipe.js')
    const { initial } = await import('./preferences.js')
    const db = await database(scope)
    const group = plan({ ...start(), ref: true }, {
      name: '旧版待取回',
      base: '旧版的冬日小镇',
      notes: [''],
      choice: initial(),
    })
    group.schema = 1
    Object.assign(group.items[0], {
      sent: true,
      taskId,
      selected: 'reference@studio',
      actual: 'reference@studio',
      error: '无法读取生成图片（HTTP 403）',
    })
    await db.pendingRender()
    await db.keepRender(group)
  }, { scope, taskId })
  await p.reload()
  await p.evaluate(mockImages, { ...output, ready: true })
  await a.status('已同步')
  await click('#paintDock')
  await click('[data-take="0"]')
  await el('#paint .paint-cell').filter({ hasText: '任务中心无法读取' }).waitFor()
  await act('recover')
  const images = [{ taskId: 't-' + '2'.repeat(32), objectId: output.id }, { taskId, objectId: output.id }]
  await el('#receipt').setInputFiles({
    name: 'receipts.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ schema: 'flux.receipts.v1', images })),
  })
  await el('#recovered [data-save]').waitFor()
  assert.equal(await el('#recovered [data-save]').count(), 1)
  assert.equal(await el('#recovered [data-download]').count(), 2)
  const download = p.waitForEvent('download')
  await click('[data-download]')
  assert.deepEqual(await readFile(await (await download).path()), await readFile('web/scenes/snow.webp'))
  await p.screenshot({ path: 'test-results/recover.png', animations: 'disabled' })
  await click('[data-save]')
  await el('#paint-title').filter({ hasText: '作品已保存' }).waitFor()
  await a.status('已同步')
  await click('[data-series-view]')
  await click('.picture-tile [data-open]')
  await state.filter({ hasText: '校验通过' }).waitFor()
  assert.match(await el('.art-prompt').innerText(), /旧版的冬日小镇/)
  assert.match(await el('.art-info').innerText(), /reference@studio/)
  assert.equal((await calls()).length, 0)
  await act('close')
  console.log('PASS 0.2.0 遗留 403，任务不可见时两项回执仅下载和精确配方匹配，取回及同步没有提交任何模型调用')
}
