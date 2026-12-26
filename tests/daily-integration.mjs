import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { start } from '../web/recipe.js'
import { createPlan, localTime } from '../web/daily.js'
import { initial } from '../web/preferences.js'

async function withWorker(endpoint, token, appSession, assertion, run) {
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
    for (let i = 0; i < 130 && child.exitCode == null; i++) {
      const info = await fetch(addr + '/runtime.json').then((res) => res.json()).catch(() => null)
      if (info?.scheduler === 'unavailable') throw Error('scheduler unavailable')
      if (info?.scheduler === 'ready') {
        assert.equal(info.version, '0.4.0')
        for (const path of ['/', '/app.js', '/sdk/browser.mjs', '/daily-ui.js', '/daily.css']) {
          assert.equal((await fetch(addr + path)).status, 200, path)
        }
        for (const path of ['/main.ts', '/service/runner.js', '/sdk/node.mjs', '/runtime.json/../deno.json']) {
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
    console.log('PASS 0.3.2 static Web wrote the source, 0.4.0 verified its identity and recipe')
  } else row.rev = await api.remote.write(row, await api.remote.prepare(row))
  const store = api.remote.daily
  const p = await store.save(createPlan(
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
  ))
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
    b.p.once('dialog', (d) => d.accept())
    await b.click('[data-do=now]')
    await b.p.locator('#daily .dl-result').filter({ hasText: '等待执行' }).first().waitFor()
    const other = (await store.plans()).find((plan) => plan.id !== p.id)
    assert.equal((await store.runs(other)).length, 1)
    assert(await b.fit())
    console.log('PASS daily plan · create, pause, cross-device refresh, caption handoff')
  })
}
