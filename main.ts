import { bucket, buckyos, namelib, ndm, ndn, RuntimeType } from './sdk/node.mjs'
import { APP, services } from './web/platform.js'
import { imaging } from './service/imaging.js'
import { worker } from './service/runner.js'
import { website } from './service/site.js'

function required(name: string) {
  const value = Deno.env.get(name)
  if (!value) throw Error('缺少 ' + name)
  return value
}

const owner = required('BUCKYOS_OWNER_USER_ID')
const instance = required('BUCKYOS_APP_INSTANCE_ID')
if (required('BUCKYOS_APP_ID') !== APP || instance !== APP + '@' + owner) throw Error('应用实例不匹配')
const zone = Deno.env.get('BUCKYOS_ZONE_HOST') ||
  namelib.parseDidDoc(JSON.parse(required('BUCKYOS_ZONE_CONFIG')).zone_document).doc.hostname
if (!zone || !/^[a-z0-9.-]+$/i.test(zone)) throw Error('无效的 Zone 域名')
const options = {
  appId: APP,
  ownerUserId: owner,
  runtimeType: RuntimeType.AppService,
  zoneHost: zone,
  defaultProtocol: 'https://',
}
const init = buckyos.initBuckyOS as (id: string, config: typeof options | null) => Promise<unknown>
await init(APP, options)
await buckyos.login()
if ((await buckyos.getAccountInfo())?.user_id !== owner) throw Error('应用会话不匹配')
const api = services(buckyos, bucket, owner, ndn, ndm, imaging)
let status = 'starting'
const service = Deno.serve(
  { hostname: '0.0.0.0', port: Number(required('BUCKYOS_SERVICE_PORT')) },
  website(() => status),
)
function unavailable() {
  status = 'unavailable'
  console.error('Flux daily scan failed')
}
const tick = worker(api, async (p: { name: string }, r: { day: string; id: string; image: { id: string } }) => {
  await buckyos.getServiceRpcClient('msg-center').call('notify.send', {
    to_user: owner,
    kind: 'notice',
    level: 'normal',
    prompt: { title: 'Flux · 今日新作', message: '《' + p.name + '》的 ' + r.day + ' 作品已保存到我的系列。' },
    source: { operation: '持续创作', link: 'https://flux.' + zone + '/?daily=' + r.image.id },
    idempotency_key: 'flux-' + r.id,
  })
}, { error: unavailable })

async function scan() {
  try {
    status = 'checking'
    await tick()
    if (status === 'checking') status = 'ready'
  } catch {
    unavailable()
  }
  setTimeout(scan, 20000)
}
void scan()
await service.finished
