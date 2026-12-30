import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { start } from '../web/recipe.js'
import { fullPoem } from '../web/daily-poem.js'
import { poems } from '../web/poems.js'
import { createPlan, localTime, newRun } from '../web/daily.js'
import { initial } from '../web/preferences.js'

async function withWorker(endpoint, token, appSession, assertion, run, behavior = 'ok') {
  const sock = createServer().listen(0, '127.0.0.1')
  await once(sock, 'listening')
  const port = sock.address().port
  sock.close()
  await once(sock, 'close')
  const app = 'flux.lurenpluto.bns.did'
  const deno = process.env.FLUX_DENO || '/opt/buckyos/libexec/buckyos-tool/runtime/deno'
  const child = spawn(deno, [
    'run',
    '--cached-only',
    '--no-lock',
    '--allow-env',
    '--allow-read=./.local/script',
    '--allow-net=127.0.0.1:' + port + ',' + new URL(endpoint).host,
    'tests/daily-runtime.mjs',
  ], {
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      FLUX_TEST_ORIGIN: endpoint,
      FLUX_TEST_BEHAVIOR: behavior,
      FLUX_TEST_SESSION: token,
      BUCKYOS_APP_DID: 'did:bns:flux.lurenpluto',
      BUCKYOS_DATA_DIR: '/tmp/flux-fixture',
      NO_COLOR: '1',
      BUCKYOS_OWNER_USER_ID: 'alice',
      BUCKYOS_APP_ID: app,
      BUCKYOS_APP_INSTANCE_ID: app + '@alice',
      BUCKYOS_APP_TOKEN: assertion,
      FLUX_TEST_APP_SESSION: appSession,
      BUCKYOS_SERVICE_PORT: String(port),
      BUCKYOS_HOST_GATEWAY: '127.0.0.1',
      BUCKYOS_ZONE_CONFIG: JSON.stringify({
        zone_document: JSON.stringify({ oods: ['test-node'], hostname: 'test.example' }),
      }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let messages = ''
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (b) => {
      messages += b
    })
  }
  const addr = 'http://127.0.0.1:' + port
  try {
    for (let i = 0; i < 300 && child.exitCode == null; i++) {
      const info = await fetch(addr + '/runtime.json').then((res) => res.json()).catch(() => null)
      if (info?.scheduler === 'unavailable') throw Error('scheduler unavailable')
      if (info?.scheduler === 'ready') {
        assert.equal(info.version, '0.7.5')
        for (
          const path of [
            '/',
            '/app.js',
            '/sdk/browser.mjs',
            '/daily-ui.js',
            '/daily-review.js',
            '/serial.js',
            '/links.js',
            '/daily.css',
          ]
        ) {
          assert.equal((await fetch(addr + path)).status, 200, path)
        }
        for (const path of ['/main.ts', '/service/runner.js', '/service/fonts/flux-song.otf', '/vendor/index_bg.wasm', '/sdk/node.mjs', '/runtime.json/../deno.json']) {
          assert.equal((await fetch(addr + path)).status, 404)
        }
        return await run(messages)
      }
      await wait(100)
    }
    throw Error('AppService did not start')
  } catch (e) {
    console.error(messages.replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[fixture]').slice(-1500))
    throw e
  } finally {
    if (child.exitCode == null) {
      const closed = once(child, 'exit')
      child.kill()
      await closed
    }
  }
}

export async function dailyTest(api, endpoint, token, appSession, syncUI, assertion) {
  const row = {
    id: crypto.randomUUID(),
    name: '猫与云鲸',
    kind: 'series',
    recipe: { ...start(), ref: true },
    date: Date.now(),
  }
  const legacy = process.env.FLUX_OLD_WEB
  if (legacy) {
    const platform = await import(pathToFileURL(resolve(legacy, 'platform.js')))
    const { bucket, ndn, ndm, buckyos } = await import(pathToFileURL(resolve(legacy, 'sdk/browser.mjs')))
    const old = platform.services(
      {
        getZoneHostName: () => 'test.example',
        getZoneServiceURL: () => endpoint + '/kapi/nfs-server',
        getAccountInfo: () => ({ user_id: 'alice', session_token: token }),
        getBucketClient: () =>
          new bucket.BucketClient(new buckyos.kRPCClient(endpoint + '/kapi/nfs-server', token), {
            dataPlaneBase: endpoint,
            sessionTokenProvider: () => token,
          }),
      },
      bucket,
      'alice',
      ndn,
      ndm,
    )
    assert(!old.remote.daily)
    row.rev = await old.remote.write(row, await old.remote.prepare(row))
    const reloaded = await api.remote.read(row.id, row.rev)
    assert.deepEqual(reloaded.recipe, row.recipe)
    console.log('PASS 0.3.2 static Web wrote the source, 0.7.5 verified its identity and recipe')
  } else row.rev = await api.remote.write(row, await api.remote.prepare(row))
  const store = api.remote.daily
  const originalPlan = createPlan(
    row,
    {
      name: row.name,
      theme: '在茶馆里旅行',
      level: 2,
      locks: ['style'],
      time: '00:00',
      zone: 'Asia/Shanghai',
      days: [0, 1, 2, 3, 4, 5, 6],
      limit: 8,
      end: '',
      caption: 'both',
      voice: 'story',
      notify: true,
    },
    initial,
    Date.now() - 86400000,
  )
  originalPlan.schema = 'flux.plan.v1'
  for (const key of ['audience', 'captionNotes']) delete originalPlan[key]
  const p = await store.save(originalPlan)
  let r
  assert.equal((await store.runs(p)).length, 0)
  const changed = { ...row, recipe: { ...start(), ref: false, title: '已修改的原配方' } }
  await api.remote.write(changed, await api.remote.prepare(changed), row.rev)
  assert.deepEqual((await store.source(p)).recipe, row.recipe)
  await assert.rejects(store.save({ ...p, rev: undefined }), { code: 'precondition_failed' })
  await withWorker(endpoint, token, appSession, assertion, async (log) => {
    assert.equal(log.match(/app login OK/g)?.length, 1)
    const [run] = await store.runs(p)
    assert.equal(run.day, localTime(p.zone).day)
    r = run
    assert.equal(run.state, 'done', run.step + ' ' + run.error)
    assert.equal(run.delivery, 'sent')
    assert.equal(run.caption, '晚风从灯芯上走过。')
    assert.match(log, /vary,paint,caption,notify/)
    const saved = await store.entry(r.image.id)
    assert.equal(saved.parent, row.rev.obj_id)
    assert.equal(saved.rev.obj_id, run.work)
    assert.match(run.archive ?? '', /^Pictures\/[^/]+\/\d{4}-\d{2}\/\d{4}-\d{2}-\d{2}_.+\.webp$/)
    assert.equal(await api.remote.archiveMedia(saved, run.day), run.archive)
    assert(saved.cover.startsWith('data:image/jpeg;base64,'))
    await api.remote.verifyPicture(saved)
    console.log(
      'PASS calendar trigger · packaged Deno · real isolated NFS · mock inference and private notification',
    )
  })
  await withWorker(endpoint, token, appSession, assertion, async (log) => {
    assert.equal(log.match(/app login OK/g)?.length, 1)
    assert.doesNotMatch(log, /fixture /)
    assert.equal((await store.runs(p)).length, 1)
    console.log('PASS restart, no duplicate inference')
  })
  await syncUI(endpoint, token, api.scope, null, appSession, async (device, origin) => {
    const a = await device(1280)
    await a.p.goto(origin + '/?daily=' + r.image.id)
    await a.status('已同步')
    await a.click('[data-do=refresh]')
    await a.p.locator('#daily .dl-caption').waitFor()
    assert(await a.fit())
    await a.p.locator('#daily [data-open] img').first().evaluate((img) => img.decode())
    await a.p.screenshot({ path: 'test-results/daily.png', fullPage: true })
    await a.click('[data-do=share]')
    assert.equal(await a.p.locator('#share-caption').inputValue(), '晚风从灯芯上走过。')
    await a.p.keyboard.press('Escape')
    await a.click('[data-do=toggle]')
    await a.p.getByText('已暂停', { exact: true }).waitFor()
    assert.equal((await store.plan(p)).status, 'paused')
    const b = await device(375)
    await b.p.goto(origin + '/')
    await b.status('已同步')
    await b.click('nav [data-tab=daily]')
    await b.p.getByText('已暂停', { exact: true }).waitFor()
    assert(await b.fit())
    const form = '#daily-form '
    await a.click('[data-do=edit]')
    await b.click('[data-do=edit]')
    assert.equal(await b.p.locator(form + '[name=title]').inputValue(), p.name)
    assert.equal(await b.p.locator(form + '[name=theme]').inputValue(), p.theme)
    assert.equal(await b.p.locator(form + '[name=audience]').inputValue(), 'manual')
    assert(await b.p.locator(form + '[name=source]').isDisabled())
    await b.p.locator(form + '[name=time]').fill('19:35')
    await b.p.locator(form + '[name=theme]').fill('茶馆里的新朋友')
    await b.p.locator(form + '[name=captionNotes]').fill('以猫的第一人称写一首短诗')
    await b.p.locator(form + '[name=audience]').selectOption('friends')
    await b.p.evaluate(() => {
      globalThis.modelRpc = (method) => {
        if (method === 'models.list') {
          return { models: [{ exact_model: 'second@cloud', api_types: ['image.img2img'] }] }
        }
        throw Error('unexpected method ' + method)
      }
      globalThis.agentRpc = (service, method) => {
        if (service === 'homestation' && method === 'portal.home') {
          return {
            viewer: { user: 'alice', terms: globalThis.agreed ? { version: 1 } : null },
          }
        }
        throw Error('unexpected service ' + service)
      }
    })
    await b.click(form + '.dl-policy summary')
    await b.click(form + '[data-policy=vary]')
    assert.equal(await b.p.locator('#phase option').count(), 3)
    await b.click('#settings .route-policy summary')
    await b.p.locator('#profile').selectOption('quality')
    await b.p.locator('#skill').selectOption('custom')
    await b.p.locator('#skill-name').fill('猫猫日记')
    await b.p.locator('#skill-text').fill('每天记录一位新朋友的外貌。')
    await b.p.locator('#phase').selectOption('remix')
    await b.click('#settings [data-mode=model]')
    await b.p.locator('#pick-route').selectOption('0')
    assert(await b.fit())
    await b.click('#pref-save')
    await b.p.locator('#settings').waitFor({ state: 'hidden' })
    assert.equal((await store.plan(p)).time, p.time)
    await b.p.locator(form + '[type=submit]').scrollIntoViewIfNeeded()
    assert(await b.fit())
    await b.p.screenshot({ path: 'test-results/daily-edit-mobile.png' })
    const yes = '#decision [value=accept]'
    const cancel = '#decision .btn[value=cancel]'
    const decision = b.p.locator('#decision')
    await b.click(form + '[type=submit]')
    await decision.waitFor()
    assert.match(await decision.innerText(), /好友可见/)
    assert(await b.fit())
    await b.p.keyboard.press('Escape')
    await decision.waitFor({ state: 'hidden' })
    assert.equal(await b.p.locator(form + '[name=theme]').inputValue(), '茶馆里的新朋友')
    assert.equal((await store.plan(p)).schema, 'flux.plan.v1')
    await b.click(form + '[type=submit]')
    await b.click(yes)
    await b.p.locator(form + '.dl-error').filter({ hasText: /同意发布协议/ }).waitFor()
    assert.equal((await store.plan(p)).schema, 'flux.plan.v1')
    await b.p.evaluate(() => {
      globalThis.agreed = true
    })
    await b.click(form + '[type=submit]')
    await b.click(yes)
    await b.p.locator('#daily-edit').waitFor({ state: 'hidden' })
    const edited = await store.plan(p)
    assert.equal(edited.schema, 'flux.plan.v2')
    assert.equal(edited.status, 'paused')
    assert.equal(edited.work, p.work)
    assert.equal(edited.time, '19:35')
    assert.equal(edited.theme, '茶馆里的新朋友')
    assert.equal(edited.captionNotes, '以猫的第一人称写一首短诗')
    assert.equal(edited.choices.vary.policy.profile, 'quality')
    assert.equal(edited.choices.vary.skill.name, '猫猫日记')
    assert.equal(edited.choices.paint.model, 'second@cloud')
    assert.equal(edited.audience, 'friends')
    assert.equal((await store.runs(p))[0].rev.version, r.rev.version)
    assert(!(await api.remote.heads()).has('ai-vary'))
    await a.click(form + '[type=submit]')
    await a.p.locator(form + '.dl-error').filter({ hasText: /另一台设备/ }).waitFor()
    await a.p.keyboard.press('Escape')
    await a.click('[data-do=refresh]')
    await a.p.locator('#daily .dl-header').filter({ hasText: /19:35/ }).waitFor()
    await a.click('[data-do=edit]')
    assert.equal(await a.p.locator(form + '[name=audience]').inputValue(), 'friends')
    await a.p.keyboard.press('Escape')
    await a.click('[data-do=archive]')
    await a.p.locator('#decision').waitFor()
    await a.p.screenshot({ path: 'test-results/decision-archive.png' })
    await a.click(cancel)
    await b.click('[data-do=archive]')
    await decision.waitFor()
    assert.match(await decision.innerText(), /已同步作品 · 1 件/)
    assert.match(await decision.innerText(), /Pictures.*Videos/)
    assert(await b.fit())
    await b.p.screenshot({ path: 'test-results/decision-archive-mobile.png' })
    await b.click(yes)
    await b.p.getByText('已核对 1 件作品').first().waitFor()
    console.log(
      'PASS edit v1 plan in place, paused, pinned source, policy, Skill, model, consent, conflict and archive',
    )
    await b.click('[data-do=new]')
    await b.p.locator('#daily-edit [name=title]').fill('星夜小镇')
    await b.click('#daily-form .dl-pair label:nth-child(2)')
    await b.p.locator('[name=theme]').fill('小镇，每日一个故事')
    assert(await b.fit())
    await b.p.screenshot({ path: 'test-results/daily-mobile.png' })
    await b.click('#daily-form [type=submit]')
    await b.p.locator('#daily .dl-plan').nth(1).waitFor()
    assert.equal((await store.plans()).length, 2)
    await b.p.locator('#daily [data-open] img').first().evaluate((img) => img.decode())
    await b.p.getByText('已开启持续创作', { exact: true }).waitFor({ state: 'hidden' })
    await b.p.screenshot({ path: 'test-results/daily-plans.png', fullPage: true })
    await b.click('[data-do=now]')
    await b.click(cancel)
    const pending = (await store.plans()).find((plan) => plan.id !== p.id)
    assert.equal((await store.runs(pending)).length, 0)
    await b.click('[data-do=now]')
    await b.click(yes)
    await b.p.locator('#daily .dl-result').filter({ hasText: '等待执行' }).first().waitFor()
    const other = (await store.plans()).find((plan) => plan.id !== p.id)
    assert.equal((await store.runs(other)).length, 1)
    assert(await b.fit())
    console.log('PASS daily plan · create, pause, cross-device refresh, caption handoff')
    await b.click('#run-' + (await store.runs(other))[0].image.id + ' [data-do=trace]')
    await b.p.locator('#daily-edit .dl-watch').getByText(/自动更新中/).waitFor()
    await withWorker(endpoint, token, appSession, assertion, async (log) => {
      assert.match(log, /vary,paint,failure/)
      assert.doesNotMatch(log, /caption,notify/)
    }, 'timeout')
    const [failed] = await store.runs(other)
    assert.equal(failed.state, 'failed', failed.error)
    assert.equal(failed.timeline.at(-1).notice, 'sent')
    assert.equal(failed.timeline.at(-1).diagnostic.requestId, 'aicc-1234')
    assert(!JSON.stringify(failed).includes('private.invalid'))
    assert.equal(failed.paintStage, 'remix')
    assert.equal(failed.work, undefined)
    await b.p.locator('#daily-edit .dl-problem').getByText('模型服务请求超时').waitFor({ timeout: 12000 })
    await b.p.locator('#daily-edit [data-pane=retry]').waitFor()
    await b.p.keyboard.press('Escape')
    await b.p.locator('[data-do=retry]').first().waitFor()
    console.log('PASS open execution panel follows queued job to failure with no click')
    await withWorker(
      endpoint,
      token,
      appSession,
      assertion,
      async (log) => assert.doesNotMatch(log, /fixture /),
    )
    await a.p.goto(origin + '/?daily=' + failed.image.id)
    await a.status('已同步')
    const item = '#run-' + failed.image.id
    await a.p.locator(item + '.dl-focus').waitFor()
    const modal = '#daily-edit'
    await a.p.getByText('模型服务请求超时', { exact: true }).first().waitFor()
    await a.p.screenshot({ path: 'test-results/daily-failure.png', fullPage: true })
    await a.click(item + ' [data-do=trace]')
    await a.p.locator(modal + ' .dl-trace').getByText(/aicc-1234/).waitFor()
    await a.click(modal + ' [data-copy-trace]')
    const trace = await a.p.evaluate(() => navigator.clipboard.readText())
    assert.match(trace, /HTTP request timed out after 600s/)
    assert.match(trace, /t-daily-timeout/)
    assert.match(trace, /已知 140 tokens · 1 次未上报/)
    assert(!trace.includes('private.invalid'))
    assert(!trace.includes(failed.image.prompt))
    await a.p.screenshot({ path: 'test-results/daily-trace.png' })
    await a.click(modal + ' [data-pane=outputs]')
    await a.click(modal + ' [data-copy-part]')
    assert.equal(await a.p.evaluate(() => navigator.clipboard.readText()), failed.image.prompt)
    await a.p.locator('[data-part]').selectOption({ label: '配方 JSON' })
    await a.click(modal + ' [data-copy-part]')
    assert.deepEqual(JSON.parse(await a.p.evaluate(() => navigator.clipboard.readText())).fields, failed.fields)
    await a.p.keyboard.press('Escape')
    await a.click(item + ' [data-do=retry]')
    await a.p.keyboard.press('Escape')
    assert.equal((await store.runs(other))[0].state, 'failed')
    await b.click('[data-do=refresh]')
    await b.click(item + ' [data-do=outputs]')
    await b.p.screenshot({ path: 'test-results/daily-output-mobile.png' })
    assert(await b.fit())
    await b.p.keyboard.press('Escape')
    for (const page of [a.p, b.p]) {
      await page.evaluate(() => {
        globalThis.modelRpc = (method, request) => {
          if (method === 'models.list' && request.view === 'use') {
            return {
              models: [
                { exact_model: 'second@cloud', api_types: ['image.img2img'] },
                { exact_model: 'plain@local', api_types: ['image.txt2img'] },
                { exact_model: 'inactive@local', api_types: ['image.img2img'], usable: false },
              ],
            }
          }
          if (method === 'get_task' && request.task_id === 't-daily-timeout') {
            return {
              task: {
                task_id: request.task_id,
                schema_id: 'aicc.compute/v1',
                creator: { app_id: 'app:flux.lurenpluto.bns.did@alice', user_id: 'alice' },
                phase: 'Terminal',
                outcome: 'Failed',
                error: {
                  code: 'provider_error',
                  message: 'provider local: HTTP request timed out after 600s',
                  detail: { details: { request_id: 'aicc-older' }, retriable: true },
                },
              },
            }
          }
          throw Error('unexpected ' + method)
        }
      })
    }
    const legacyRun = { ...failed, schema: 'flux.run.v1' }
    for (const key of ['timeline', 'aspect', 'paintStage', 'negative', 'config']) delete legacyRun[key]
    await store.save(legacyRun)
    await b.click('[data-do=refresh]')
    await b.p.locator(item + ' .dl-error').filter({ hasText: 'provider_error' }).waitFor()
    await b.click(item + ' [data-do=trace]')
    await b.p.locator(modal + ' .dl-trace').getByText(/aicc-older/).waitFor()
    await b.p.locator(modal + ' .dl-problem').getByText('模型服务请求超时').waitFor()
    await b.p.locator(modal + ' .dl-trace').getByText(/旧记录未保存分步时间/).first().waitFor()
    await b.click(modal + ' [data-pane=retry]')
    await b.p.locator('[data-model]').selectOption('second@cloud')
    assert.equal(await b.p.locator('[data-model] option').count(), 2)
    assert(await b.fit())
    await b.p.screenshot({ path: 'test-results/daily-retry-mobile.png' })
    await b.click('[data-confirm-retry]')
    await b.p.locator('#daily-edit').waitFor({ state: 'hidden' })
    const [queued] = await store.runs(other)
    assert.equal(queued.schema, 'flux.run.v2')
    assert.equal(queued.state, 'queued')
    assert.equal(queued.image.override, 'second@cloud')
    assert.equal(queued.timeline.at(-1).diagnostic.requestId, 'aicc-older')
    assert.equal(queued.image.prompt, failed.image.prompt)
    assert.deepEqual((await store.plan(other)).choices, other.choices)
    await assert.rejects(store.save({ ...legacyRun, state: 'queued' }), { code: 'precondition_failed' })
    await a.click('[data-do=refresh]')
    await a.p.locator(item).filter({ hasText: '等待执行' }).waitFor()
    await a.click(item + ' [data-do=trace]')
    await a.p.locator(modal + ' .dl-watch').getByText(/自动更新中/).waitFor()
    await b.p.locator(item).filter({ hasText: '等待执行' }).waitFor()
    await b.click(item + ' [data-do=outputs]')
    await b.p.locator(modal + ' .dl-watch').getByText(/自动更新中/).waitFor()
    await b.p.locator('[data-part]').selectOption({ label: '配方 JSON' })
    const part = b.p.locator('.dl-text')
    await part.evaluate((el) => {
      el.dataset.reading = 'true'
      el.setSelectionRange(12, 25)
    })
    const before = await part.inputValue()
    b.state.offline = true
    await b.click('[data-check]')
    await b.p.locator(modal + ' .dl-watch.stale').waitFor()
    await b.p.screenshot({ path: 'test-results/daily-offline-mobile.png' })
    assert(await b.fit())
    await withWorker(endpoint, token, appSession, assertion, async (log) => {
      assert.match(log, /second,caption,notify/)
      assert.doesNotMatch(log, /vary|fixture failure/)
    }, 'recover')
    const [fixed] = await store.runs(other)
    assert.equal(fixed.state, 'done', fixed.error)
    assert.equal(fixed.image.id, failed.image.id)
    assert.equal(fixed.delivery, 'sent')
    assert.equal(fixed.calls.render.actual, 'second@cloud')
    assert.equal(fixed.image.output.resource.kind, 'named_object')
    assert(!Object.hasOwn(fixed.image.output, 'ref'))
    assert(!fixed.timeline.some((e) => e.state === 'interrupted'))
    assert.equal(fixed.timeline.find((e) => e.state === 'failed').call.taskId, 't-daily-timeout')
    b.state.offline = false
    await b.wake()
    await b.p.locator(modal + ' .dl-watch').getByText(/已保存到我的系列/).waitFor({ timeout: 11000 })
    assert.equal(await b.p.locator('[data-part]').inputValue(), '配方 JSON')
    assert.equal(await part.getAttribute('data-reading'), 'true')
    assert.equal(await part.inputValue(), before)
    assert.deepEqual(await part.evaluate((el) => [el.selectionStart, el.selectionEnd]), [
      12,
      25,
    ])
    await b.click('[data-pane=trace]')
    await b.p.locator('.dl-trace').getByText('发送通知 · 完成').waitFor()
    await b.click('[data-copy-trace]')
    assert.match(await b.p.evaluate(() => navigator.clipboard.readText()), /second@cloud/)
    await b.p.screenshot({ path: 'test-results/daily-complete-mobile.png' })
    assert(await b.fit())
    await b.p.keyboard.press('Escape')
    await b.p.locator(item + ' [data-open]').waitFor()
    console.log('PASS OOD reconnect, copy updated history, selection and saved work after closing panel')
    const work = await store.entry(fixed.image.id)
    assert.equal(work.picture.actual, 'second@cloud')
    await api.remote.verifyPicture(work)
    await a.p.locator(modal + ' .dl-watch.complete').waitFor({ timeout: 12000 })
    await a.p.locator(modal + ' .dl-trace').getByText('发送通知 · 完成').waitFor()
    await a.p.screenshot({ path: 'test-results/daily-recovered.png' })
    await a.p.keyboard.press('Escape')
    await a.p.locator(item + ' [data-do=copy]').waitFor()
    await a.click(item + ' [data-do=outputs]')
    await a.p.locator('[data-part]').selectOption({ label: '候选文案 2' })
    await a.click('[data-copy-part]')
    assert.equal(await a.p.evaluate(() => navigator.clipboard.readText()), fixed.captions[1])
    await a.click(modal + ' [data-pane=trace]')
    await a.click(modal + ' [data-copy-trace]')
    const history = await a.p.evaluate(() => navigator.clipboard.readText())
    assert.match(history, /旧记录未保存分步时间/)
    assert.match(history, /aicc-older/)
    assert.match(history, /实际模型 · second@cloud/)
    assert.match(history, /已知 420 tokens · 1 次未上报/)
    assert.match(history, /发送通知 · 完成/)
    console.log(
      'PASS image timeout, failure notice, copy, v1 recovery, temporary model, OOD, caption and success notice',
    )
  })
  const auto = await store.save(
    createPlan(
      row,
      { ...originalPlan, name: '每日星光', captionNotes: '写成五言诗', audience: 'followers' },
      initial,
      Date.now() - 86400000,
    ),
  )
  await withWorker(endpoint, token, appSession, assertion, async (log) => {
    const [run] = await store.runs(auto)
    assert.equal(run.state, 'done', run.error)
    assert.equal(run.publication.entry, 'sample-entry')
    assert.match(run.captionInstruction, /写成五言诗/)
    assert.match(log, /vary,paint,caption,register,publish,notify/)
    console.log('PASS packaged Deno publisher · caption notes, original file, visibility and notice')
  }, 'publish')
  const cast = 'Milo 是戴红围巾的橘猫，Luna 是一只蓝眼白猫。'
  const serial = await store.save(createPlan(
    row,
    {
      ...originalPlan,
      name: '云鲸茶馆',
      theme: '两只猫和一头找不到回家路的云鲸，在月光下冒险。',
      serial: { cast },
      caption: 'off',
    },
    initial,
    Date.now() - 86400000,
  ))
  const prior = newRun(serial, localTime(serial.zone, Date.now() - 86400000).day, Date.now() - 86400000)
  await store.save({
    ...prior,
    state: 'done',
    step: 'done',
    work: r.work,
    fields: r.fields,
    delivery: 'sent',
    context: { number: 1, via: 'opening', cast, previous: '', direction: '' },
    episode: {
      number: 1,
      title: '云鲸的委托',
      body: '一头云鲸从茶杯里钻了出来。',
      cast,
      memory: '云鲸丢了星图',
      options: ['看看茶杯底', '深入蓝色月亮'],
    },
    ballot: { id: 'prev-' + prior.image.id, until: Date.now() },
  })
  let story
  await withWorker(endpoint, token, appSession, assertion, async (log) => {
    ;[story] = await store.runs(serial)
    assert.equal(story.state, 'done', story.error)
    assert.equal(story.episode.number, 2)
    assert.equal(story.episode.cast, cast)
    assert.equal(story.context.via, 'message')
    assert.equal(story.ballot.id, 'fixture')
    assert.match(log, /answer,vary,paint,input/)
    console.log('PASS packaged serial · message answer, chapter memory, OOD and next input')
  }, 'serial')
  await syncUI(endpoint, token, api.scope, null, appSession, async (device, origin) => {
    const b = await device(390)
    const a = await device(1180)
    await a.p.addInitScript((image) => {
      globalThis.agentRpc = async (service, method, params) => {
        if (service !== 'msg-center' || method !== 'notify.get' || params.notify_id !== 'fixture') {
          throw Error('unexpected query')
        }
        return {
          notify_id: 'fixture',
          kind: 'input',
          to_user: 'alice',
          status: 'answered',
          source: { link: '/app/flux.lurenpluto.bns.did?daily=' + image },
          result: { action: 'answer', values: { option: 'a' }, submitted_at: Date.now() },
        }
      }
    }, story.image.id)
    await b.p.addInitScript((image) => {
      globalThis.agentRpc = async (service, method, params) => {
        if (service !== 'msg-center' || params.notify_id !== 'fixture') throw Error('unexpected query')
        if (method === 'notify.cancel') {
          globalThis.closedChoice = params.notify_id
          return {}
        }
        if (method !== 'notify.get') throw Error('unexpected method')
        return {
          notify_id: 'fixture',
          kind: 'input',
          to_user: 'alice',
          status: 'open',
          source: { app_id: 'flux.lurenpluto.bns.did', link: '/app/flux.lurenpluto.bns.did?daily=' + image },
        }
      }
    }, story.image.id)
    await a.p.goto(origin + '/?daily=' + story.image.id)
    await a.status('已同步')
    await a.click('[data-do=refresh]')
    const remoteChapter = a.p.locator('#run-' + story.image.id + ' .dl-chapter')
    await remoteChapter.locator('[data-route=a][aria-pressed=true]').waitFor()
    assert.match(await remoteChapter.innerText(), /下一章已选 · 消息中心/)
    assert(await a.fit())
    await a.status('已同步')
    const feature = a.p.locator('#run-' + story.image.id)
    await feature.locator('[data-open] img').evaluate((image) => image.decode())
    assert((await feature.boundingBox()).width > 900)
    await feature.screenshot({ path: 'test-results/serial-desktop.png' })
    await feature.locator('[data-do=chapters]').click()
    await a.p.locator('.dl-reader').waitFor()
    await a.p.keyboard.press('Escape')
    await b.p.goto(origin + '/?daily=' + story.image.id)
    await b.status('已同步')
    await b.click('[data-do=refresh]')
    const chapter = b.p.locator('#run-' + story.image.id + ' .dl-chapter')
    await chapter.waitFor()
    assert.match(await chapter.innerText(), /第 2 章 · 月亮深处的茶馆/)
    assert(await b.fit())
    await chapter.locator('[data-route=b]').click()
    await chapter.locator('[data-route=b][aria-pressed=true]').waitFor()
    assert.equal((await store.runs(serial))[0].pick, 'b')
    await b.p.waitForFunction(() => globalThis.closedChoice === 'fixture')
    await a.click('[data-do=refresh]')
    await remoteChapter.locator('[data-route=b][aria-pressed=true]').waitFor()
    assert.match(await remoteChapter.innerText(), /下一章已选 · 画室/)
    await chapter.scrollIntoViewIfNeeded()
    await b.p.screenshot({ path: 'test-results/serial-mobile.png' })
    const plan = '.dl-plan[data-plan="' + serial.id + '"] '
    await b.click(plan + '[data-do=chapters]')
    await b.click('.dl-reader summary')
    assert((await b.p.locator('.dl-reader').innerText()).includes(cast))
    await b.p.screenshot({ path: 'test-results/serial-reader.png' })
    await b.click('.dl-reader [data-prev]')
    assert.match(await b.p.locator('.dl-reader').innerText(), /云鲸的委托/)
    await b.click('.dl-reader [data-next]')
    await b.p.keyboard.press('Escape')
    await b.click(plan + '[data-do=edit]')
    const form = '#daily-form '
    assert(await b.p.locator(form + '[value=serial]').isChecked())
    assert.equal(await b.p.locator(form + '[name=cast]').inputValue(), cast)
    await b.p.screenshot({ path: 'test-results/serial-edit.png' })
    await b.p.locator(form + '[name=cast]').fill('两只戴红围巾的小猫')
    await b.click(form + '[type=submit]')
    await b.p.locator('#daily-edit').waitFor({ state: 'hidden' })
    const edited = await store.plan(serial)
    assert.deepEqual(edited.serial, { id: serial.serial.id, cast: '两只戴红围巾的小猫' })
    assert(await b.fit())
    console.log('PASS desktop and mobile serial · read, choose, close poll, sync, previous/next, edit cast')
  })
  let scene, poetry
  await syncUI(endpoint, token, api.scope, null, appSession, async (device, origin) => {
    const a = await device(1180)
    await a.p.goto(origin + '/')
    await a.status('已同步')
    await a.p.evaluate(() => {
      globalThis.agentRpc = async () => ({ viewer: { user: 'alice', terms: { version: 1 } } })
    })
    await a.click('nav [data-tab=daily]')
    await a.click('[data-do=poetry]')
    await a.p.locator('#scene-name').fill('江南信笺')
    await a.p.locator('#rule-mood').selectOption('input')
    await a.click('#scene-confirm')
    const form = a.p.locator('#daily-form')
    await form.waitFor()
    const id = await form.locator('[name=source]').inputValue()
    scene = await api.remote.read(id, (await api.remote.heads()).get(id))
    assert.equal(scene.name, '江南信笺')
    await a.p.keyboard.press('Escape')
    await a.click('nav [data-tab=studio]')
    await a.click('#my-scenes')
    await a.click('[data-daily-poem]')
    assert.equal(await form.locator('[name=source]').inputValue(), scene.id)
    assert.equal(await form.locator('[name=audience]').inputValue(), 'manual')
    assert.equal(await form.locator('[data-policy]').count(), 2)
    await form.locator('[data-input=mood]').fill('山水静谧')
    await form.locator('[name=selection]').selectOption('search')
    assert.equal(await form.locator('[data-policy=search]').count(), 1)
    await a.click('.dl-policy summary')
    await a.click('[data-policy=search]')
    assert.deepEqual(await a.p.locator('#settings [data-phase]').evaluateAll((nodes) => nodes.map((n) => n.dataset.phase)),
      ['search', 'idea', 'render'])
    await a.p.keyboard.press('Escape')
    await form.locator('[name=selection]').selectOption('pick')
    await form.locator('[name=theme]').fill('宋词，江南水乡，柳永的望海潮')
    assert(await form.locator('[name=seasonal]').isChecked())
    const calendar = form.locator('.dl-seasons')
    const first = calendar.locator('button').first()
    assert.equal(await calendar.locator('button').count(), 3)
    await first.click()
    const sample = await first.locator('span').innerText()
    assert((await calendar.locator('article').innerText()).includes(sample))
    await calendar.screenshot({ path: 'test-results/seasonal-plan.png' })
    await form.locator('[name=imprint]').check()
    await form.locator('figcaption').filter({ hasText: sample }).waitFor()
    await form.locator('[name=seasonal]').uncheck()
    await form.locator('figcaption').filter({ hasText: '枫桥夜泊' }).waitFor()
    assert(await calendar.locator('article').isHidden())
    await form.locator('[name=signature]').fill('🌙')
    await a.click('#daily-form [type=submit]')
    await form.locator('.dl-error').filter({ hasText: /随包宋体缺少/ }).waitFor()
    await form.locator('[name=signature]').fill('听雨斋题')
    await form.locator('[name=audience]').selectOption('followers')
    await form.locator('canvas').scrollIntoViewIfNeeded()
    await a.p.waitForFunction(() => document.querySelector('.dl-proof canvas').height === 540)
    await a.p.locator('.dl-imprint').screenshot({ path: 'test-results/daily-proof.png' })
    assert(await a.fit())
    await a.click('#daily-form [type=submit]')
    await a.p.locator('#decision').waitFor()
    assert.match(await a.p.locator('#decision').innerText(), /诗卡.*全诗/)
    await a.click('#decision [value=accept]')
    await a.p.locator('#daily-edit').waitFor({ state: 'hidden' })
    poetry = (await store.plans()).find((x) => x.poetry)
    assert.equal(poetry.poetry.inputs.mood, '山水静谧')
    assert.equal(poetry.poetry.seasonal, false)
    assert.equal(poetry.poetry.card.signature, '听雨斋题')
    await a.click('.dl-plan[data-plan="' + poetry.id + '"] [data-do=now]')
    await a.click('#decision [value=accept]')
    await a.p.locator('.dl-plan[data-plan="' + poetry.id + '"] .dl-result').waitFor()
    assert.equal((await store.runs(poetry))[0].state, 'queued')
    console.log('PASS browser daily poetry · synced scene, preferences, seal preview, consent and queue')
  })
  const changedScene = structuredClone(scene)
  changedScene.template.rules.style.text = '另一种画风'
  await api.remote.write(changedScene, await api.remote.prepare(changedScene), scene.rev)
  const poem = poems.find((item) => item.title === '望海潮·东南形胜')
  let painted
  await withWorker(endpoint, token, appSession, assertion, async (log) => {
    const [run] = await store.runs(poetry)
    assert.equal(run.state, 'done', run.step + ' · ' + run.error)
    assert.equal(run.delivery, 'sent')
    assert.match(log, /pick,vary,paint,register,publish,notify/)
    assert.equal(run.caption, fullPoem(poem))
    assert.match(run.caption, /归去凤池夸。$/)
    assert(run.pickInstruction.includes(poem.id + ' 宋词'))
    assert(!run.pickInstruction.includes('归去凤池夸'))
    assert.equal(run.fields.mood.zh, '山水静谧')
    assert.equal(run.fields.story.zh, poem.text)
    assert.equal(run.fields.style.zh, scene.template.rules.style.text)
    assert.equal(run.publication.entry, 'sample-entry')
    assert.match(run.card.archive, /^Pictures\/.+\.png$/)
    const image = await store.entry(run.image.id)
    const card = await store.entry(run.card.id, true)
    assert.equal(image.parent, scene.rev.obj_id)
    assert.equal(card.parent, image.rev.obj_id)
    assert.equal(card.rev.obj_id, run.card.work)
    assert.equal(card.picture.height, 2160)
    assert.equal(card.card.signature, '听雨斋题')
    assert.equal(card.card.text, poem.text)
    assert.equal(card.base.obj_id, image.file.obj_id)
    assert.equal((await api.remote.original(card.file)).type, 'image/png')
    assert(log.includes('published card ' + card.id + ' ' + card.file.obj_id))
    painted = run
    console.log('PASS packaged Deno daily poem · real WASM, pinned scene, two OOD originals, publish card and full poem')
  }, 'poetry')
  await syncUI(endpoint, token, api.scope, null, appSession, async (device, origin) => {
    const b = await device(375)
    await b.p.goto(origin + '/?daily=' + painted.image.id)
    await b.status('已同步')
    await b.click('[data-do=refresh]')
    const panel = '#run-' + painted.image.id
    await b.p.locator(panel + ' [data-open="' + painted.card.id + '"]').waitFor()
    assert(await b.fit())
    await b.click(panel + ' [data-do=share]')
    assert.equal(await b.p.locator('#share-caption').inputValue(), fullPoem(poem))
    await b.p.keyboard.press('Escape')
    await b.click('.dl-plan[data-plan="' + poetry.id + '"] [data-do=edit]')
    const form = b.p.locator('#daily-form')
    assert.equal(await form.locator('[name=signature]').inputValue(), '听雨斋题')
    assert(!await form.locator('[name=seasonal]').isChecked())
    await form.locator('[name=seasonal]').check()
    await form.locator('.dl-almanac button').nth(1).click()
    await form.locator('.dl-seasons').screenshot({ path: 'test-results/seasonal-mobile.png' })
    await form.locator('[name=layout]').selectOption('album')
    await b.p.locator('.dl-imprint').screenshot({ path: 'test-results/daily-proof-mobile.png' })
    assert(await b.fit())
    await form.locator('[name=selection]').selectOption('rotate')
    await form.locator('[name=audience]').selectOption('manual')
    await b.click('#daily-form [type=submit]')
    await b.p.locator('#daily-edit').waitFor({ state: 'hidden' })
    assert.equal((await store.plan(poetry)).poetry.card.layout, 'album')
    assert.equal((await store.plan(poetry)).poetry.seasonal, true)
    assert.equal((await store.runs(poetry))[0].config.poetry.seasonal, false)
    assert.equal((await store.runs(poetry))[0].config.poetry.card.layout, 'moon')
    await b.click('[data-do=poetry]')
    assert.equal(await form.locator('[name=source]').inputValue(), scene.id)
    console.log('PASS mobile daily poetry · view, share card, edit with pinned scene and old run snapshot')
  })
  const search = await store.save(createPlan(scene, {
    ...originalPlan, name: '诗画寻踪', poetry: { selection: 'search', inputs: { mood: '安静' }, card: null },
  }, initial, Date.now() - 86400000))
  await withWorker(endpoint, token, appSession, assertion, async (log) => {
    const [run] = await store.runs(search)
    assert.equal(run.state, 'done', run.step + ' · ' + run.error)
    assert.match(log, /search,vary,paint,notify/)
    assert.equal(run.poem.url, 'https://example.org/fengqiao')
    assert.equal(run.caption, fullPoem(poems.find((item) => item.id === 'fengqiao')))
    assert(!run.card && !run.publication)
    console.log('PASS daily search · requires research route, stores source, sends original and poem without imprint')
  }, 'search')
}
