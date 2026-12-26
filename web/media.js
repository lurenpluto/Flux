export const extensions = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/avif': 'avif',
}
export const maxBytes = 32 * 1024 * 1024
export function checkSize(size) {
  if (!Number.isSafeInteger(size) || size <= 0 || size > maxBytes) throw Error('图片为空或超过 32 MiB')
}
export const videoTypes = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' }
export const videoLimit = 128 * 1024 * 1024
export function checkVideoSize(size) {
  if (!Number.isSafeInteger(size) || size <= 0 || size > videoLimit) throw Error('视频为空或超过 128 MiB')
}

export async function asVideo(blob) {
  checkVideoSize(blob.size)
  const head = String.fromCharCode(...new Uint8Array(await blob.slice(0, 128).arrayBuffer()))
  let type
  if (head.slice(4, 8) === 'ftyp' && !/avif|avis|heic|mif1/.test(head.slice(8, 12))) {
    type = head.slice(8, 12) === 'qt  ' ? 'video/quicktime' : 'video/mp4'
  } else if (head.startsWith('\x1a\x45\xdf\xa3') && head.includes('webm')) type = 'video/webm'
  if (!type) throw Error('视频文件格式无效，支持 MP4、WebM 和 MOV')
  return blob.slice(0, blob.size, type)
}

export async function asImage(blob) {
  checkSize(blob.size)
  const data = String.fromCharCode(...new Uint8Array(await blob.slice(0, 32).arrayBuffer()))
  const mime = data.startsWith('\x89PNG\r\n\x1a\n')
    ? 'image/png'
    : data.startsWith('\xff\xd8\xff')
    ? 'image/jpeg'
    : data.startsWith('RIFF') && data.slice(8, 12) === 'WEBP'
    ? 'image/webp'
    : data.slice(4, 8) === 'ftyp' && data.includes('avif')
    ? 'image/avif'
    : ''
  if (!mime) throw Error('输出不是支持的 PNG、JPEG、WebP 或 AVIF 图片')
  return blob.slice(0, blob.size, mime)
}
async function readBytes(response, video = false) {
  if (video && !response.ok) throw Error('无法读取视频（HTTP ' + response.status + '），请核实权限和产物有效期')
  if (video && Number(response.headers.get('content-length')) > videoLimit) throw Error('视频超过 128 MiB')
  const check = video ? checkVideoSize : checkSize
  if (!response.ok) throw Error('无法读取生成图片（HTTP ' + response.status + '）')
  const reader = response.body?.getReader()
  if (!reader) throw Error('没有可读取的内容')
  let size = 0
  const parts = []
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      check(size)
      parts.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  return (video ? asVideo : asImage)(new Blob(parts))
}
const fileId = (id) => typeof id === 'string' && /^cyfile:[a-f0-9]{64}$/.test(id)
export function receipts(doc) {
  if (
    doc?.schema !== 'flux.receipts.v1' || !Array.isArray(doc.images) || !doc.images.length ||
    doc.images.length > 12
  ) throw Error('请选择 Flux 图片回执文件')
  const seen = new Set()
  return doc.images.map((entry) => {
    const { taskId, objectId } = entry || {}
    if (
      typeof taskId !== 'string' || !/^t-[a-f0-9]{32}$/.test(taskId) || seen.has(taskId) || !fileId(objectId)
    ) throw Error('图片回执无效或重复')
    seen.add(taskId)
    return { taskId, objectId }
  })
}

async function openVideo(os, check, body) {
  const account = await check()
  const token = os.getServiceRpcClient('aicc').getSessionToken?.() || account.session_token
  if (!token) throw Error('BuckyOS 会话已失效，请重新登录')
  const response = await fetch(os.getZoneServiceURL('aicc').replace(/\/$/, '') + '/artifact/open', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(180000),
    headers: { 'content-type': 'application/json', 'X-Auth': token },
    body: JSON.stringify(body),
  })
  return readBytes(response, true)
}

export async function readOutput(os, bucket, app, user, check, { resource, ref }, video = false) {
  await check()
  if (resource.kind === 'base64') {
    const limit = video ? videoLimit : maxBytes
    const b64 = resource.data_base64
    if (typeof b64 !== 'string' || b64.length > Math.ceil(limit / 3) * 4) throw Error('媒体数据无效或过大')
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    return (video ? asVideo : asImage)(new Blob([bytes]))
  }
  if (resource.kind === 'url' && !resource.url?.startsWith('obj://bucket/')) {
    const url = new URL(resource.url)
    if (video) {
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error('视频产物地址无效')
      return openVideo(os, check, { url: resource.url })
    }
    if (url.protocol !== 'https:' || url.username || url.password) {
      throw Error('生成图片需使用 HTTPS 下载地址')
    }
    return readBytes(
      await fetch(url, {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        signal: AbortSignal.timeout(60000),
      }),
    )
  }
  const id = resource.kind === 'named_object' ? resource.obj_id : null
  const address = resource.kind === 'url' ? resource.url : ref
  const outputs = bucket.userBucketId('aicc', user, 'outputs')
  const base = 'obj://bucket/' + outputs + '/'
  if (resource.kind === 'named_object' && !fileId(id)) throw Error('未获得有效的 AICC 对象 ID')
  let keys
  if (address) {
    if (typeof address !== 'string' || !address.startsWith(base + app + '/')) {
      throw Error('媒体不在本账号的 Flux 输出目录内')
    }
    const key = address.slice(base.length)
    if (key.split('/').some((p) => !p || p === '.' || p === '..' || /[\\%?#\p{Cc}]/u.test(p))) {
      throw Error('无效的媒体位置')
    }
    keys = [key]
  } else {
    if (!id) throw Error('未获得可读取的 AICC 媒体对象')
    const prefix = app + '/' + id.split(':')[1].slice(0, 16) + '/'
    keys = (video ? ['video', 'video-1', 'video-0'] : ['image-0', 'image-1', 'image']).map((name) => prefix + name)
  }
  const client = os.getBucketClient()
  for (const key of keys) {
    await check()
    try {
      const binding = await client.get(outputs, key)
      if (id && id !== binding.obj_id) throw Error('AICC 媒体对象 ID 与桶记录不一致')
      if (video) checkVideoSize(binding.size)
      else checkSize(binding.size)
      await check()
      const blob = await readBytes(await client.fetchObject(outputs, key, { version: binding.version }), video)
      if (blob.size !== binding.size) throw Error('读取的媒体不完整')
      await check()
      return blob
    } catch (e) {
      if (e.code === 'no_such_key') continue
      if (e.code === 'permission_denied' || e.status === 403) {
        if (video && id) return openVideo(os, check, { obj_id: id })
        throw Error('AICC 输出目录未授权读取，请检查当前账号和 Flux 权限。无需重新生成。')
      }
      throw e
    }
  }
  if (video && id) return openVideo(os, check, { obj_id: id })
  if (video) throw Error('未找到视频，请确认系统产物仍在有效期内')
  throw Object.assign(Error('未找到 AICC 临时原图，请核对回执或检查图片是否已过期。'), {
    code: 'missing_output',
  })
}
