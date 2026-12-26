import { Buffer } from 'node:buffer'
import { start } from '../.local/script/web/recipe.js'

const { fetch } = globalThis
const endpoint = Deno.env.get('FLUX_TEST_ORIGIN')
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint)) throw Error('isolated fixture required')
const serve = Deno.serve
Deno.serve = (options, handler) => serve({ ...options, hostname: '127.0.0.1' }, handler)
const token = Deno.env.get('FLUX_TEST_SESSION')
const calls = []
globalThis.fetch = async (url, init) => {
  const { pathname, search } = new URL(url)
  if (/^\/(bucket|ndm|kapi\/nfs-server)\//.test(pathname + '/')) {
    const headers = new Headers(init.headers)
    let body = init.body
    if (headers.has('authorization')) headers.set('authorization', 'Bearer ' + token)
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
  if (method === 'route.resolve') result = { selected_exact_model: 'demo@local' }
  else if (method === 'helper.llm_chat') {
    const caption = params.messages[0].content.some((c) => c.type === 'image')
    calls.push(caption ? 'caption' : 'vary')
    const output = caption
      ? { captions: ['晚风从灯芯上走过。', '沿着小路散步。', '安静的夜晚。'] }
      : { fields: start().fields, insight: '星夜' }
    result = {
      ...base,
      task_id: 't-daily-text',
      message: { content: [{ type: 'text', text: JSON.stringify(output) }] },
    }
  } else if (method === 'image.img2img' && params.images?.[0]?.data_base64) {
    calls.push('paint')
    const data = await Deno.readFile(new URL('../.local/script/web/scenes/canal.webp', import.meta.url))
    result = {
      ...base,
      task_id: 't-daily-image',
      images: [{ kind: 'base64', mime: 'image/webp', data_base64: Buffer.from(data).toString('base64') }],
    }
  } else if (
    method === 'notify.send' && params.to_user === 'alice' && params.idempotency_key.startsWith('flux-') &&
    params.source.link.startsWith('https://flux.test.example/?daily=')
  ) {
    calls.push('notify')
    result = { notify_id: 'fixture' }
  } else throw Error('unexpected method ' + method)
  console.log('fixture', calls.join(','))
  return Response.json({ sys: [req.sys[0]], result })
}
await import('../.local/script/main.ts')
