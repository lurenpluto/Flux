import { Buffer } from 'node:buffer'
import { bucket, buckyos } from '../.local/script/sdk/node.mjs'
import { start } from '../.local/script/web/recipe.js'

const { fetch } = globalThis
const endpoint = Deno.env.get('FLUX_TEST_ORIGIN')
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint)) throw Error('isolated fixture required')
const serve = Deno.serve
Deno.serve = (options, handler) => serve({ ...options, hostname: '127.0.0.1' }, handler)
const token = Deno.env.get('FLUX_TEST_SESSION')
const calls = []
const mode = Deno.env.get('FLUX_TEST_BEHAVIOR')
globalThis.fetch = async (url, init) => {
  const { pathname, search } = new URL(url)
  if (/^\/(bucket|ndm|kapi\/nfs-server)\//.test(pathname + '/')) {
    const headers = new Headers(init.headers)
    let body = init.body
    const original = init.method === 'PUT' && decodeURIComponent(pathname).includes('/series/media/v1/renders/')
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
  } else if (method === 'route.resolve') result = { selected_exact_model: 'demo@local' }
  else if (method === 'helper.llm_chat') {
    const caption = params.messages[0].content.some((c) =>
      c.type === 'text' && c.text.includes('HomeStation 图片动态写 3 条')
    )
    calls.push(caption ? 'caption' : 'vary')
    const output = caption
      ? { captions: ['晚风从灯芯上走过。', '沿着小路散步。', '安静的夜晚。'] }
      : { fields: start().fields, insight: '星夜' }
    result = {
      ...base,
      task_id: caption ? 't-daily-caption' : 't-daily-text',
      message: { content: [{ type: 'text', text: JSON.stringify(output) }] },
    }
  } else if (method === 'image.img2img' && params.images?.[0]?.data_base64) {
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
  } else if (mode === 'publish' && pathname === '/kapi/homestation') {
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
      result = { objId: params.objId, object: { mime: 'image/webp', size } }
      calls.push('register')
    } else if (method === 'publish.create') {
      const { key, input } = params
      if (
        input.audience.kind !== 'followers' || input.zoneFeed !== false ||
        !input.attachments[0].object.startsWith('cyfile:') ||
        input.text !== '晚风从灯芯上走过。'
      ) throw Error('bad post')
      result = { key, stage: 'published', entry: 'sample-entry' }
      calls.push('publish')
    } else throw Error('unexpected station request')
  } else if (
    method === 'notify.send' && params.to_user === 'alice' && params.idempotency_key.startsWith('flux-') &&
    params.source.link.startsWith('https://flux.test.example/?daily=')
  ) {
    if (mode === 'timeout') {
      if (
        !params.idempotency_key.includes('-failure-') || !params.prompt.message.includes('生成图片失败') ||
        JSON.stringify(params).includes('600s')
      ) throw Error('wrong failure notice')
      calls.push('failure')
    } else {
      if (params.idempotency_key.includes('-failure-')) throw Error('wrong success notice')
      calls.push('notify')
    }
    result = { notify_id: 'fixture' }
  } else throw Error('unexpected method ' + method)
  console.log('fixture', calls.join(','))
  return Response.json({ sys: [req.sys[0]], result })
}
await import('../.local/script/main.ts')
