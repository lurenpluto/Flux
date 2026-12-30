import assert from 'node:assert/strict'
import { start } from '../web/recipe.js'

function fixture(fields) {
  globalThis.events = []
  globalThis.agentRpc = (app, method, params) => {
    if (app === 'control-panel' && method === 'agent.list') {
      return {
        agents: [
          { owner_user_id: 'other', agent_id: 'private.zone', install: { state: 'ready' } },
          {
            owner_user_id: 'alice',
            agent_id: 'jarvis.flux.test',
            display_name: '创作助手',
            install: { state: 'ready' },
          },
        ],
      }
    }
    if (app === 'jarvis.flux.test' && method === 'skills.list' && params.kind === 'work') {
      return [
        { name: 'landscape', description: '观察场景构图', enabled: true, kind: 'work' },
        { name: 'disabled', enabled: false, kind: 'work' },
      ]
    }
    if (app === 'jarvis.flux.test' && method === 'behaviors.cmd_skill' && params.name === 'landscape') {
      return '---\nname: landscape\n---\n保留前景的雪松与远处的群山。'
    }
    throw Error('unexpected Agent method')
  }
  globalThis.modelRpc = (method, request) => {
    globalThis.events.push({ method, request })
    const vision = { api_types: ['llm'], capabilities: { vision: true, json_schema: true } }
    if (method === 'models.list' && request.view === 'use') {
      return {
        models: [
          { exact_model: 'lumen-vision:reasoning-high@studio', ...vision },
          { exact_model: 'lumen-vision:reasoning-medium@studio', ...vision },
          { exact_model: 'writer@studio', api_types: ['llm'] },
          { exact_model: 'free-image@studio', api_types: ['image.txt2img'] },
          { exact_model: 'paid@studio', ...vision, usable: false },
        ],
      }
    }
    if (method === 'routing.groups.list') {
      return {
        groups: [{
          name: '长篇创作',
          version: globalThis.groupVersion || 3,
          group_id: 'studio-writing',
          usecases: { 'llm.write': { model: { value: 'writer@studio' } } },
        }],
      }
    }
    if (method === 'route.resolve') {
      return {
        selected_exact_model: request.logical_model === 'image.txt2img'
          ? 'free-image@studio'
          : 'writer@studio',
      }
    }
    if (method === 'inference.lookup') {
      return { state: 'succeeded', task_id: 'write-task', usage_status: 'reported', usage: { total_tokens: 324 } }
    }
    if (method === 'helper.llm_chat' || method === 'chat.completions.create') {
      return {
        status: 'succeeded',
        route_trace: { final_model: request.exact_model || 'writer@studio' },
        message: { content: [{ type: 'text', text: JSON.stringify({ insight: '新设置下的识图', fields }) }] },
      }
    }
    throw Error('unexpected model method ' + method)
  }
}

export async function settingsUI(a, b) {
  const { p, act, click } = a
  await p.setViewportSize({ width: 1280, height: 1010 })
  await p.evaluate(fixture, start().fields)
  const el = (s) => p.locator(s)
  const select = (s, v) => el(s).selectOption(v)
  const high = 'lumen-vision:reasoning-high@studio'
  const logs = () => p.evaluate(() => globalThis.events)
  await act('settings')
  await click('[data-mode=model]')
  await select('#pick-route', '0')
  assert.equal(await el('#pick-route option').count(), 2)
  assert.equal(await el('#pick-level').inputValue(), 'lumen-vision:reasoning-medium@studio')
  await select('#pick-level', high)
  await click('[data-mode=system]')
  await click('[data-mode=model]')
  await el('#pick-level option').first().waitFor({ state: 'attached' })
  assert.equal(await el('#pick-level').inputValue(), high)
  await click('#from-agent')
  await select('#my-agent', 'jarvis.flux.test')
  await click('#read-skill')
  assert.equal(await el('#my-agent option').count(), 2)
  assert.equal(await el('#agent-skill option').count(), 1)
  assert.equal(await el('#skill-text').inputValue(), '保留前景的雪松与远处的群山。')
  await click('[data-phase=idea]')
  await click('.route-policy summary')
  await el('#local_only').check()
  await select('#profile', 'fast')
  await click('[data-phase=render]')
  await click('[data-mode=model]')
  await select('#pick-route', '0')
  assert.equal(await el('#pick-route option').count(), 2)
  await click('#preview-route')
  await el('#route-result').filter({ hasText: 'free-image@studio' }).waitFor()
  await click('[data-phase=vary]')
  await click('[data-mode=group]')
  await select('#pick-route', '0')
  await click('.route-policy summary')
  await select('#profile', 'quality')
  await el('#no_fallback').check()
  await click('#preview-route')
  await el('#route-result').filter({ hasText: 'writer@studio' }).waitFor()
  await select('#skill', '1')
  await click('.route-policy summary')
  await el('.pref-page').evaluate((el) => el.scrollTop = 0)
  await p.screenshot({ path: 'test-results/ai-settings.png' })
  assert(await a.fit())
  await click('#pref-save')
  await a.status('已同步')
  assert(!(await logs()).some((r) => r.request.messages))
  await act('ai')
  await click('[data-step=analyze]')
  assert.match(await el('.ai-plan').innerText(), /landscape/)
  await click('[data-config]')
  assert.equal(await el('#phase').inputValue(), 'vision')
  await el('#pick-level option').first().waitFor({ state: 'attached' })
  await p.screenshot({ path: 'test-results/vision-settings.png' })
  await click('#settings [data-dismiss]')
  await act('run')
  await el('.ai-output').waitFor()
  const lookup = (await logs()).at(-1)
  let event = (await logs()).at(-2)
  assert.equal(lookup.method, 'inference.lookup')
  assert.deepEqual(lookup.request, { method: event.method, idempotency_key: event.request.idempotency_key })
  assert.match(await el('.ai-meta').innerText(), /324 tokens/)
  assert.equal(event.method, 'chat.completions.create')
  assert.equal(event.request.exact_model, high)
  assert.equal(event.request.response_format.json_schema.name, 'flux_recipe')
  assert.equal(event.request.response_format.json_schema.strict, true)
  assert.equal(event.request.web_search, false)
  assert(!event.request.logical_model && !event.request.route_group)
  assert.equal(event.request.messages[0].content[1].type, 'image')
  assert.match(event.request.messages[0].content[0].text, /保留前景的雪松/)
  await act('discard')
  await act('ai')
  await click('[data-step=vary]')
  await act('run')
  await el('.ai-output').waitFor()
  event = (await logs()).at(-2)
  assert.equal(event.method, 'helper.llm_chat')
  assert.equal(event.request.route_group, 'studio-writing')
  assert.equal(event.request.logical_model, 'llm.write')
  assert.deepEqual(event.request.policy, { profile: 'quality', no_fallback: true })
  assert.equal(event.request.messages[0].content.length, 1)
  assert.match(event.request.messages[0].content[0].text, /同一本绘本/)
  await act('discard')
  await p.evaluate(() => globalThis.groupVersion = 4)
  await act('ai')
  await click('[data-step=vary]')
  await act('run')
  await el('.ai-error').filter({ hasText: '策略组已变更' }).waitFor()
  assert.equal((await logs()).filter((r) => r.request.messages).length, 2)
  await act('discard')
  assert(await el('#popup').isHidden())
  console.log('PASS 真实 SDK 目录、策略预检、Agent 手册、指定模型推理级别、文生图设置与策略组变化阻断')
  await b.p.reload()
  await b.status('已同步')
  await b.act('settings')
  assert.equal(await b.p.locator('#skill-text').inputValue(), '保留前景的雪松与远处的群山。')
  await b.p.locator('#phase').selectOption('vary')
  assert.equal(await b.p.locator('#profile').inputValue(), 'quality')
  assert(await b.fit())
  assert.match(await b.p.locator('.route-hint').innerText(), /长篇创作/)
  await b.p.evaluate(fixture, start().fields)
  await b.click('#reload-route')
  await b.p.locator('.route-hint').filter({ hasText: 'writer@studio' }).waitFor()
  await b.p.screenshot({ path: 'test-results/mobile-settings.png' })
  await b.click('#settings [data-dismiss]')
  await a.status('已同步')
  b.state.offline = true
  await b.act('settings')
  await b.p.locator('#skill-name').fill('设备乙的构图')
  await b.click('#pref-save')
  await b.status('同步异常')
  await act('settings')
  await el('#skill-name').fill('设备甲的构图')
  const onSave = await el('#pref-save').evaluate((button) => {
    button.click()
    return document.querySelector('#account').textContent
  })
  assert.match(onSave, /待同步|同步中/)
  await a.status('已同步')
  b.state.offline = false
  await b.wake()
  await b.status('冲突')
  await b.act('account')
  const text = await b.p.locator('#body').innerText()
  assert.match(text, /设备乙的构图/)
  assert.match(text, /设备甲的构图/)
  assert.equal(await b.p.locator('[data-act=both]').count(), 0)
  await b.act('remote')
  await b.status('已同步')
  await b.act('settings')
  assert.equal(await b.p.locator('#skill-name').inputValue(), '设备甲的构图')
  await b.click('#settings [data-dismiss]')
  console.log('PASS 同一步骤的设置并发冲突提示和选择 OOD 版本')
  console.log('PASS 浏览器重载后从 OOD 取回分步设置，模型目录离线仍可读已存 Skill')
}
