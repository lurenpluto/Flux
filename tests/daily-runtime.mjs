import { Buffer } from 'node:buffer'
import { bucket, buckyos } from '../.local/script/sdk/node.mjs'
import { start } from '../.local/script/web/recipe.js'

import { poems } from '../.local/script/web/poems.js'
import { fullPoem } from '../.local/script/web/daily-poem.js'

const { fetch } = globalThis
let cardSize
const endpoint = Deno.env.get('FLUX_TEST_ORIGIN')
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint)) throw Error('isolated fixture required')
const serve = Deno.serve
Deno.serve = (options, handler) => serve({ ...options, hostname: '127.0.0.1' }, handler)
const token = Deno.env.get('FLUX_TEST_SESSION')
const calls = []
const mode = Deno.env.get('FLUX_TEST_BEHAVIOR')
const poem = poems.find((p) => mode === 'poetry' ? p.title === '望海潮·东南形胜' : p.id === 'fengqiao')
globalThis.fetch = async (url, init) => {
  const { pathname, search } = new URL(url)
  if (/^\/(bucket|ndm|kapi\/nfs-server)\//.test(pathname + '/')) {
    const headers = new Headers(init.headers)
    let body = init.body
    const original = init.method === 'PUT' && decodeURIComponent(pathname).includes('/series/media/v1/renders/')
    if (original && mode === 'poetry' && headers.get('content-type')?.includes('image/png')) cardSize = body.size ?? body.byteLength
    if (!original && headers.has('authorization')) headers.set('authorization', 'Bearer ' + token)
    if (pathname.startsWith('/kapi/')) {
      const request = JSON.parse(body)
      request.sys[1] = token
      body = JSON.stringify(request)
    }
    return fetch(endpoint + pathname + search, { ...init, headers, body })
  }
  const req = JSON.parse(init.body)
  const { method, params } = req
  let result
  const base = { status: 'succeeded', usage: { total_tokens: 140 }, route_trace: { final_model: 'demo@local' } }
  if (
    method === 'login_by_jwt' && params.jwt === Deno.env.get('BUCKYOS_APP_TOKEN') &&
    params.target?.kind === 'app' &&
    params.target.app_instance_id === Deno.env.get('BUCKYOS_APP_INSTANCE_ID') && pathname === '/kapi/verify-hub'
  ) {
    console.log('app login OK')
    return Response.json({
      sys: [req.sys[0]],
      result: { session_token: Deno.env.get('FLUX_TEST_APP_SESSION'), refresh_token: 'test' },
    })
  }
  if (method === 'models.list') {
    result = { models: [{ exact_model: 'second@cloud', api_types: ['image.img2img'] }] }
  } else if (method === 'route.resolve') result = { selected_exact_model: 'demo@local',
    enabled_capabilities: mode === 'search' && params.requirements?.web_search ? ['web_search'] : [] }
  else if (method === 'helper.llm_chat') {
    const caption = params.messages[0].content.some((c) =>
      c.type === 'text' && c.text.includes('HomeStation 图片动态写 3 条')
    )
    const pick = mode === 'poetry' && params.messages[0].content[0].text.includes('诗画选编')
    const search = mode === 'search' && params.logical_model === 'llm.research' && params.requirements?.web_search
    if (pick && !params.messages[0].content[0].text.includes('宋词，江南水乡，柳永的望海潮')) throw Error('missing wish')
    calls.push(search ? 'search' : pick ? 'pick' : caption ? 'caption' : 'vary')
    const serial = mode === 'serial'
    if (
      serial &&
      !params.messages[0].content.some((part) =>
        part.text?.includes('深入蓝色月亮') && part.text.includes('云鲸丢了星图')
      )
    ) throw Error('missed choice')
    const output = search ? { ...poem, reason: '月夜', url: 'https://example.org/fengqiao' }
      : pick ? { picks: [{ id: poem.id, reason: '杭州水乡，桂子荷花' }] }
      : caption ? { captions: ['晚风从灯芯上走过。', '沿着小路散步。', '安静的夜晚。'] } : {
      fields: start().fields,
      insight: '星夜',
      ...(serial
        ? {
          episode: {
            title: '月亮深处的茶馆',
            body:
              '两只猫跟着云鲸，潜入蓝色月亮。失落的星图正安静地铺在茶几上，边缘还沾着温热的茶香。风铃忽然响了，门外却没有人。',
            cast: '猫',
            memory: '找到云鲸的星图，门外有位看不见的访客。',
            options: ['推开门，邀请访客一起喝茶', '收好星图，坐上返航的云鲸'],
          },
        }
        : {}),
    }
    result = {
      ...base,
      task_id: pick || search ? 't-daily-pick' : caption ? 't-daily-caption' : 't-daily-text',
      message: { content: [{ type: 'text', text: JSON.stringify(output) }] },
    }
  } else if (method === 'image.img2img' && params.images?.[0]?.data_base64 || method === 'helper.text_to_image' && ['poetry', 'search'].includes(mode)) {
    if (mode === 'recover' && params.exact_model !== 'second@cloud') throw Error('wrong model')
    calls.push(mode === 'recover' ? 'second' : 'paint')
    const data = await Deno.readFile(new URL('../.local/script/web/scenes/canal.webp', import.meta.url))
    let image = { kind: 'base64', mime: 'image/webp', data_base64: Buffer.from(data).toString('base64') }
    if (mode === 'recover') {
      const client = buckyos.getBucketClient()
      const target = bucket.userBucketId('aicc', 'alice', 'outputs')
      const app = Deno.env.get('BUCKYOS_APP_ID')
      const source = app + '/fixture/recover.webp'
      const { obj_id } = await client.putBytes(target, source, data, {
        contentType: 'image/webp',
        if_none_match: '*',
      })
      const key = app + '/' + obj_id.slice(7, 23) + '/image-0'
      await client.copy({ src_bucket_id: target, src_key: source, dst_bucket_id: target, dst_key: key })
      image = { kind: 'named_object', obj_id }
    }
    result = mode === 'timeout'
      ? {
        status: 'failed',
        task_id: 't-daily-timeout',
        route_trace: { final_model: 'demo@local' },
        error: {
          code: 'provider_error',
          message: 'provider local: HTTP request timed out after 600s https://private.invalid/secret?x=123',
          retriable: true,
          details: { request_id: 'aicc-1234', http_status: null, authorization: 'private' },
        },
      }
      : {
        ...base,
        route_trace: { final_model: params.exact_model },
        task_id: 't-daily-image',
        images: [image],
      }
  } else if (
    mode === 'serial' && method === 'notify.get' && pathname === '/kapi/msg-center' &&
    params.notify_id.startsWith('prev-')
  ) {
    calls.push('answer')
    result = {
      notify_id: params.notify_id,
      kind: 'input',
      to_user: 'alice',
      status: 'answered',
      source: { link: 'https://flux.test.example/?daily=' + params.notify_id.slice(5) },
      result: { action: 'answer', values: { option: 'b' }, submitted_at: Date.now() - 3600000 },
    }
  } else if (['poetry', 'publish'].includes(mode) && pathname === '/kapi/homestation') {
    if (method === 'portal.home') result = { viewer: { user: 'alice', terms: { version: 1 } } }
    else if (method === 'object.register') {
      const proof = await fetch(endpoint + '/ndm/v1/store/get_object', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + Deno.env.get('FLUX_TEST_APP_SESSION'),
        },
        body: JSON.stringify({ obj_id: params.objId }),
      })
      if (!proof.ok) throw Error('script object read ' + proof.status)
      await proof.body?.cancel()
      const size = (await Deno.stat(new URL('../.local/script/web/scenes/canal.webp', import.meta.url))).size
      result = { objId: params.objId, object: mode === 'poetry' ? { mime: 'image/png', size: cardSize } : { mime: 'image/webp', size } }
      calls.push('register')
    } else if (method === 'publish.create') {
      const { key, input } = params
      if (
        input.audience.kind !== 'followers' || input.zoneFeed !== false ||
        !input.attachments[0].object.startsWith('cyfile:') ||
        input.text !== (mode === 'poetry' ? fullPoem(poem) : '晚风从灯芯上走过。')
      ) throw Error('bad post')
      result = { key, stage: 'published', entry: 'sample-entry' }
      if (mode === 'poetry') console.log('published card', input.attachments[0].id, input.attachments[0].object)
      calls.push('publish')
    } else throw Error('unexpected station request')
  } else if (
    method === 'notify.send' && params.to_user === 'alice' && params.idempotency_key.startsWith('flux-')
  ) {
    const prefix = '/app/' + Deno.env.get('BUCKYOS_APP_ID') + '?daily='
    if (!params.source.link.startsWith(prefix) || !/^[0-9a-f-]{36}$/.test(params.source.link.slice(prefix.length))) {
      throw Error('wrong notification target')
    }
    if (mode === 'serial') {
      const control = params.prompt.controls?.[0]
      if (
        params.kind !== 'input' || !params.prompt.title.includes('第 2 章') ||
        !params.prompt.message.includes('星图') || control?.id !== 'option' || control.kind !== 'choice' ||
        control.options.map((o) => o.value).join(',') !== 'a,b,auto' || !(params.expires_at_ms > Date.now())
      ) throw Error('wrong interactive notice')
      calls.push('input')
    } else if (mode === 'timeout') {
      if (
        !params.idempotency_key.includes('-failure-') || !params.prompt.message.includes('生成图片失败') ||
        JSON.stringify(params).includes('600s')
      ) throw Error('wrong failure notice')
      calls.push('failure')
    } else {
      if (params.idempotency_key.includes('-failure-')) throw Error('wrong success notice')
      if (['poetry', 'search'].includes(mode) && !params.prompt.message.includes(fullPoem(poem))) throw Error('missing poem')
      calls.push('notify')
    }
    result = { notify_id: 'fixture', kind: params.kind }
  } else throw Error('unexpected method ' + method)
  console.log('fixture', calls.join(','))
  return Response.json({ sys: [req.sys[0]], result })
}
await import('../.local/script/main.ts')
