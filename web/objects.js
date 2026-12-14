import { bundle, restore } from './recipe.js'
import { isPreference, validateChoice } from './preferences.js'

const uuid = (id) => typeof id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(id)
const jobj = (id) => typeof id === 'string' && /^jobj:[a-f0-9]{64}$/.test(id)
const prefix = 'entries/'
const prefs = 'preferences/'
const keyFor = (id) => (isPreference(id) ? prefs : prefix) + id
const photoPrefix = 'data:image/jpeg;base64,'

export function validate(row) {
  if (row.kind === 'ai') {
    if (!isPreference(row.id) || row.deleted) throw Error('无效的 AI 设置标识')
    validateChoice(row.choice)
    return row
  }
  const draft = row.kind === 'draft'
  if (
    !['series', 'history', 'draft'].includes(row.kind) || (draft ? row.id !== 'draft' : !uuid(row.id)) ||
    (row.parent != null && !jobj(row.parent)) || (row.deleted && draft)
  ) throw Error('无效的 Flux 记录标识')
  if (row.deleted) return row
  if (
    (!draft && (!Number.isSafeInteger(row.date) || row.date < 0)) ||
    (draft && row.snapshot !== '' && !uuid(row.snapshot)) ||
    (row.kind === 'history' && typeof row.star !== 'boolean') ||
    (row.kind === 'series' && (typeof row.name !== 'string' || !row.name.trim() || row.name.length > 48))
  ) throw Error('无效的 Flux 记录内容')
  return { ...row, recipe: restore(row.recipe) }
}

function revision(binding) {
  const { version, obj_id } = binding
  if (!Number.isSafeInteger(version) || version < 1 || !jobj(obj_id)) throw Error('OOD 对象版本无效')
  return { version, obj_id }
}

async function digest(bytes) {
  const sum = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(sum)].map((n) => n.toString(16).padStart(2, '0')).join('')
}

function asPhoto(bytes) {
  let data = ''
  for (let i = 0; i < bytes.length; i += 32768) data += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return photoPrefix + btoa(data)
}

export function objectStore(os, bucket, ndn, author, check) {
  const { app, user } = author
  const objects = bucket.userBucketId(app, user, 'objects')
  const assets = bucket.userBucketId(app, user, 'assets')
  const client = os.getBucketClient()
  const images = new Map()
  const endpoint = bucket.bucketDataPlaneBase(os.getZoneServiceURL('nfs-server'))
  const encode = (doc) => {
    const [id, text] = ndn.buildNamedObjectByJson('jobj', doc)
    return { obj_id: String(id), obj_data: text }
  }
  async function call(method, ...args) {
    await check()
    return client[method](...args)
  }
  async function known(bucketId, key) {
    try {
      return await call('get', bucketId, key)
    } catch (e) {
      if (e.code === 'no_such_key') return null
      throw e
    }
  }
  async function register(payload) {
    const account = await check()
    if (!account?.session_token) throw Object.assign(Error('BuckyOS 会话已失效，请重新登录'), { halt: true })
    const response = await fetch(endpoint + '/ndm/v1/store/put_object', {
      method: 'POST',
      credentials: 'include',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + account.session_token },
      body: JSON.stringify(payload),
    })
    if (!response.ok) {
      throw Object.assign(Error('OOD 对象登记失败（HTTP ' + response.status + '）'), { halt: true })
    }
  }
  async function upload(photo) {
    const bytes = Uint8Array.from(atob(photo.slice(photoPrefix.length)), (c) => c.charCodeAt(0))
    const hash = await digest(bytes)
    const key = 'images/' + hash + '.jpg'
    const cached = images.get(hash)
    if (cached) return cached.asset
    let binding = await known(assets, key)
    if (binding) {
      const asset = { obj_id: binding.obj_id, sha256: hash, size: bytes.length }
      await download(asset, binding)
      return asset
    } else {
      try {
        binding = await call('putBytes', assets, key, bytes, {
          contentType: 'image/jpeg',
          if_none_match: '*',
        })
      } catch (e) {
        if (e.code !== 'precondition_failed') throw e
        binding = await known(assets, key)
      }
    }
    if (!binding?.obj_id) throw Error('缺少参考图对象 ID')
    const asset = { obj_id: binding.obj_id, sha256: hash, size: bytes.length }
    images.set(hash, { photo, asset })
    return asset
  }
  async function download(asset, knownBinding) {
    if (
      !/^[\da-f]{64}$/.test(asset?.sha256) || !Number.isSafeInteger(asset.size) || asset.size < 1 ||
      asset.size > 3000000 || !asset.obj_id
    ) throw Error('无效的参考图引用')
    const key = 'images/' + asset.sha256 + '.jpg'
    const cached = images.get(asset.sha256)
    if (cached?.asset.obj_id === asset.obj_id && cached.asset.size === asset.size) return cached.photo
    const binding = knownBinding ?? await known(assets, key)
    if (binding?.obj_id !== asset.obj_id) throw Error('参考图对象 ID 不匹配')
    const bytes = new Uint8Array(await (await call('fetchObject', assets, key)).arrayBuffer())
    if (bytes.length !== asset.size || await digest(bytes) !== asset.sha256) throw Error('参考图内容校验失败')
    const photo = asPhoto(bytes)
    images.set(asset.sha256, { photo, asset })
    return photo
  }
  async function prepare(row) {
    const { id, kind, recipe, date, name, snapshot, star, parent, deleted } = validate(row)
    if (kind === 'ai') return encode({ schema: 'flux.ai.v1', id, kind, choice: row.choice })
    if (deleted) return encode({ schema: 'flux.deleted.v1', id, kind })
    const { photo, ...content } = recipe
    const asset = photo ? await upload(photo) : null
    const data = { id, kind, recipe: content, asset, parent: parent ?? null }
    if (kind === 'series') {
      return encode({ schema: 'flux.work.v1', ...data, author, date, name, prompts: bundle(recipe).prompts })
    }
    return encode({ schema: 'flux.state.v1', ...data, ...(kind === 'draft' ? { snapshot } : { date, star }) })
  }
  async function read(id, rev) {
    const response = await call('fetchObject', objects, keyFor(id))
    const doc = await response.json()
    if (encode(doc).obj_id !== rev.obj_id || doc.id !== id) {
      throw Error('记录已变化或内容校验失败，请重试同步')
    }
    const { schema, kind, recipe, asset, date, name, snapshot, star, parent } = doc
    if (isPreference(id) || kind === 'ai') {
      if (kind !== 'ai' || schema !== 'flux.ai.v1') throw Error('不能读取此 AI 设置版本，请更新 Flux')
      return validate({ id, kind, choice: doc.choice, rev })
    }
    if (schema === 'flux.deleted.v1') return validate({ id, kind, rev, deleted: true })
    if (schema !== (kind === 'series' ? 'flux.work.v1' : 'flux.state.v1')) {
      throw Error('不能读取此对象版本，请更新 Flux')
    }
    if (
      kind === 'series' && (!doc.author?.zone || !doc.author?.user || doc.author?.app !== app || !doc.prompts)
    ) {
      throw Error('作品来源不完整')
    }
    if (!recipe || (recipe.kind === 'image') !== !!asset) throw Error('参考图与配方不匹配')
    const photo = asset ? await download(asset) : ''
    const meta = kind === 'draft'
      ? { snapshot }
      : kind === 'series'
      ? { date, name, author: doc.author }
      : { date, star }
    return validate({ id, kind, rev, parent, recipe: { ...recipe, photo }, ...meta })
  }
  async function heads() {
    images.clear()
    const entries = new Map()
    async function scan(path) {
      let marker
      do {
        const list = await call('listObjects', objects, { prefix: path, limit: 100, start_after: marker })
        for (const item of list.items) {
          const id = item.key.slice(path.length)
          if (path === prefs ? !isPreference(id) : id !== 'draft' && !uuid(id)) {
            throw Error('OOD 索引包含无效标识')
          }
          entries.set(id, revision(item))
        }
        if (marker && list.next_start_after && list.next_start_after <= marker) {
          throw Error('OOD 分页游标无效')
        }
        marker = list.next_start_after
      } while (marker)
    }
    await Promise.all([scan(prefix), scan(prefs)])
    return entries
  }
  async function write(row, payload, base) {
    await register(payload)
    const { obj_id } = payload
    const op = {
      op: 'put',
      key: keyFor(row.id),
      obj_id,
      ...(base ? { if_version: base.version } : { if_none_match: '*' }),
    }
    const ops = [op]
    if (row.kind === 'series' && !row.deleted) {
      const key = 'works/' + obj_id
      const binding = await known(objects, key)
      if (binding && binding.obj_id !== obj_id) throw Error('不可变作品引用不匹配')
      if (!binding) ops.push({ op: 'put', key, obj_id, if_none_match: '*' })
    }
    const [result] = await call('batch', objects, ops)
    return revision({ version: result?.version, obj_id })
  }
  async function audit(report = () => true) {
    const entries = await heads()
    const counts = { series: 0, history: 0, draft: 0, deleted: 0, ai: 0 }
    for (const [id, rev] of entries) {
      if (!report(id, entries.size)) return
      const row = await read(id, rev)
      if (row.kind === 'series' && !row.deleted) {
        const pinned = await known(objects, 'works/' + rev.obj_id)
        if (pinned?.obj_id !== rev.obj_id) throw Error('缺少作品的独立绑定')
      }
      counts[row.deleted ? 'deleted' : row.kind]++
    }
    return counts
  }
  return { heads, read, prepare, write, audit, author }
}
