import assert from 'node:assert/strict'

export async function directorUI(a, scope) {
  const { p, act, click } = a
  const get = (s) => p.locator('#director ' + s)
  const size = p.viewportSize()
  const href = 'https://aiws-2612test.flux.test/workspace/surface?id=board'
  await p.context().route(href, (r) => r.fulfill({ contentType: 'text/html', body: '<title>AI Workspace</title>' }))
  await p.evaluate(async (scope) => {
    const { database } = await import('./platform.js')
    const rows = (await (await database(scope)).all()).filter((r) => r.name === '茶杯里的云鲸' && r.picture)
    const orig = globalThis.agentRpc
    globalThis.beforeDirector = { orig, open: window.open }
    globalThis.directorCalls = []
    window.open = () => null
    let first = true, name, saved = false
    globalThis.agentRpc = (svc, method, params) => {
      if (svc !== 'aiworkspace') return orig(svc, method, params)
      globalThis.directorCalls.push({ method, params })
      const workspace_id = 'ws_2612test', epoch = 'epoch'
      if (method === 'ws.ensure') {
        name ??= params.name
        return { workspace_id, epoch, name }
      }
      if (method === 'ws.get_info') return {
        workspace_id, epoch, owner: true, principal: 'alice', owned_by_caller_user: true,
        public_base: 'https://aiws-2612test.flux.test', head_seq: saved ? 1 : 0,
      }
      if (method === 'asset.import_object') {
        if (first) { first = false; return { ok: false, error: { code: 'PERMISSION_DENIED' } } }
        const file = rows.find((r) => r.file.obj_id === params.obj_id).file
        return { object_id: params.obj_id, media_type: file.mime, size: file.size }
      }
      if (method === 'doc.commit') { saved = true; return { status: 'accepted' } }
      if (method === 'doc.get_submission') return { status: 'accepted' }
      throw Error(method)
    }
  }, scope)
  await act('director')
  assert.equal(await get('[data-dr-index]').count(), 4)
  await click('[data-dr-index="1"]')
  assert.match(await get('[data-dr-motion]').inputValue(), /移焦到杯沿/)
  await get('[data-dr-motion]').fill('跟着雾气飞出天窗')
  await click('[data-dr-left]')
  await click('[data-dr-next]')
  await click('[data-dr-drop]')
  await click('[data-dr-pick]')
  await click('[data-dr-choice="0"]')
  await click('[data-dr-pick]')
  await click('[data-dr-play]')
  await get('[data-dr-count]').filter({ hasText: '第 2 镜' }).waitFor()
  await click('[data-dr-play]')
  await click('[data-dr-index="0"]')
  assert.equal(await get('[data-dr-motion]').inputValue(), '跟着雾气飞出天窗')
  await click('[data-dr-copy]')
  const text = await p.evaluate(() => navigator.clipboard.readText())
  assert.match(text, /0–2s · @\{shot1\} .*透亮的弧线。\n跟着雾气飞出天窗/)
  assert(await a.fit())
  await p.screenshot({ path: 'test-results/director.png' })
  await p.setViewportSize({ width: 360, height: 780 })
  await click('#director summary')
  await click('[data-dr-include]')
  assert(await get('[data-dr-still]').isDisabled())
  assert(await a.fit())
  await p.screenshot({ path: 'test-results/director-mobile.png' })
  await click('[data-dr-open]')
  await get('[data-dr-status]').filter({ hasText: '权限' }).waitFor()
  await click('[data-dr-open]')
  await get('footer a').waitFor()
  assert.equal(await get('footer a').getAttribute('href'), href)
  await p.evaluate(() => { window.open = globalThis.beforeDirector.open })
  const opening = p.context().waitForEvent('page')
  await click('[data-dr-open]')
  const page = await opening
  await page.waitForURL(href, { timeout: 6000 })
  assert(await page.evaluate(() => window.opener === null))
  await page.close()
  const calls = await p.evaluate(() => {
    globalThis.agentRpc = globalThis.beforeDirector.orig
    return globalThis.directorCalls
  })
  const commits = calls.filter((c) => c.method === 'doc.commit')
  assert.equal(commits.length, 1)
  const ops = commits[0].params.operations
  assert.equal(ops.find((o) => o.entity_id === 'premiere').payload.steps.length, 4)
  assert.equal(ops.find((o) => o.op === 'table.insert_records').records[0].values.motion, '跟着雾气飞出天窗')
  assert.equal(calls.filter((c) => c.method === 'asset.import_object').length, 5)
  await click('[data-dr-close]')
  await p.setViewportSize(size)
  console.log('PASS 故事导演台选片、重排、试映、运镜、授权拒绝、恢复与安全打开')
}
