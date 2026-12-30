import { cardSize, validateCard } from './card.js'
import { checkScene, isScene } from './scenes.js'
import { dailyStore } from './daily.js'
import { asImage, asVideo, checkSize, checkVideoSize, extensions, maxBytes, videoTypes } from './media.js'
import { validateVideoInput } from './video.js'
import { bundle, restore } from './recipe.js'
import { isPreference, validateChoice } from './preferences.js'

const uuid = (id) => typeof id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(id)
const jobj = (id) => typeof id === 'string' && /^jobj:[a-f0-9]{64}$/.test(id)
const prefix = 'entries/'
const cardPrefix = 'cards/'
const prefs = 'preferences/'
const sharePrefs = 'share-preferences/'
const scenePrefix = 'scenes/'
const pinnedKey = (row, id) => (row.kind === 'scene' ? 'scene-versions/' : 'works/') + id
const keyFor = (id, card = false) => {
  if (card) return cardPrefix + id
  if (isScene(id)) return scenePrefix + id
  const path = !isPreference(id) ? prefix : id.startsWith('ai-caption') ? sharePrefs : prefs
  return path + id
}
const photoPrefix = 'data:image/jpeg;base64,'

const text = (value, max) => typeof value === 'string' && value.length <= max
function validateFile(file) {
  if ((!Object.hasOwn(extensions, file?.mime) && !Object.hasOwn(videoTypes, file?.mime)) || !/^[a-f0-9]{64}$/.test(file?.sha256) || !/^cyfile:[a-f0-9]{64}$/.test(file?.obj_id)) {
    throw Error('无效的媒体文件引用')
  }
  if (Object.hasOwn(videoTypes, file.mime)) checkVideoSize(file.size)
  else checkSize(file.size)
  return file
}
function validateFilm(row) {
  const v = row.video
  validateVideoInput(v)
  validateChoice(v.route)
  if (row.kind !== 'series' || row.picture || row.recipe?.format !== 'video' ||
    (v.shots.length ? row.parent !== v.shots[0].work : row.recipe.ref !== (v.mode === 'single')) ||
    !Object.hasOwn(videoTypes, v.mime) || !Number.isFinite(v.duration) || v.duration <= 0 ||
    ![v.width, v.height].every((n) => Number.isSafeInteger(n) && n > 0) ||
    ![v.actual, v.selected, v.taskId, v.skill].every((s) => s === null || text(s, 512)) ||
    !text(row.cover, 4000000) || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(row.cover) ||
    v.cost && (!Number.isFinite(v.cost.amount) || !text(v.cost.currency, 32))) throw Error('视频作品记录无效')
  if (row.original instanceof Blob) {
    checkVideoSize(row.original.size)
    if (row.original.type !== v.mime) throw Error('视频格式与作品不一致')
  } else if (validateFile(row.file).mime !== v.mime) throw Error('视频与作品不符')
}

function validatePicture(row) {
  const p = row.picture
  if (
    row.kind !== 'series' || row.recipe?.format !== 'image' || !uuid(p?.batch) ||
    !Number.isInteger(p.index) || !Number.isInteger(p.total) || p.index < 1 || p.index > p.total ||
    p.total > 4 ||
    ![p.width, p.height].every((v) => Number.isSafeInteger(v) && v > 0) ||
    !Object.hasOwn(extensions, p.mime) || !text(p.prompt, 40000) || !p.prompt.trim() ||
    !text(p.negative, 2000) ||
    ![p.actual, p.selected, p.taskId, p.skill].every((v) => v === null || text(v, 512)) ||
    !text(row.cover, 4000000) || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(row.cover)
  ) throw Error('无效的生图作品记录')
  if (row.original instanceof Blob) {
    checkSize(row.original.size)
    if (row.original.type !== p.mime) throw Error('原图类型无效')
  } else if (validateFile(row.file).mime !== p.mime) throw Error('原图与作品不符')
}

export function validate(row) {
  if (row.kind === 'scene' || isScene(row.id)) return checkScene(row)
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
  if (row.card !== undefined) {
    const [width, height] = cardSize(validateCard(row.card))
    const p = row.picture
    if (p?.mime !== 'image/png' || p.width !== width || p.height !== height || p.total !== 1 ||
      p.actual !== null || p.selected !== null || p.taskId !== null || p.skill !== null) throw Error('诗卡成品信息无效')
    if (row.base !== null) {
      const file = row.base instanceof Blob ? row.base : validateFile(row.base)
      if (!Object.hasOwn(extensions, file.mime ?? file.type)) throw Error('诗卡底图类型无效')
      checkSize(file.size)
    }
  }
  if (row.picture !== undefined) validatePicture(row)
  if (row.video !== undefined) validateFilm(row)
  return { ...row, recipe: restore(row.recipe) }
}

function revision(binding, card = false) {
  const { version, obj_id } = binding
  if (!Number.isSafeInteger(version) || version < 1 || !jobj(obj_id)) throw Error('OOD 对象版本无效')
  return card ? { version, obj_id, card: true } : { version, obj_id }
}

export async function digest(bytes) {
  const sum = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(sum)].map((n) => n.toString(16).padStart(2, '0')).join('')
}

function asPhoto(bytes) {
  let data = ''
  for (let i = 0; i < bytes.length; i += 32768) data += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return photoPrefix + btoa(data)
}

export function objectStore(os, bucket, ndn, author, check, ndm) {
  const { app, user } = author
  const objects = bucket.userBucketId(app, user, 'objects')
  const assets = bucket.userBucketId(app, user, 'assets')
  const series = bucket.userBucketId(app, user, 'series')
  const client = os.getBucketClient()
  const images = new Map()
  const downloading = new Map()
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
  const hiddenKey = (key) => 'media/v1/' + key
  const reserveKey = (key) => 'Resources/' + key
  async function locate(bucketId, key) {
    const binding = await known(bucketId, key)
    return binding && { bucketId, key, binding }
  }
  async function documentMedia(key) {
    return await locate(assets, key) ?? await locate(assets, reserveKey(key))
  }
  async function findMedia(key) {
    return await locate(series, hiddenKey(key)) ?? await documentMedia(key)
  }
  async function putMedia(key, body, mime) {
    const write = (bucketId, target) => body.size > maxBytes ? uploadLarge(bucketId, target, body) :
      call('putBytes', bucketId, target, body, { contentType: mime, if_none_match: '*' })
    try {
      return await write(series, hiddenKey(key))
    } catch (e) {
      if (e.code !== 'quota_exceeded' && e.errorCode !== 'quota_exceeded') throw e
      return write(assets, reserveKey(key))
    }
  }
  async function bytesAt(location) {
    const { bucketId, key, binding } = location
    const response = await call('fetchObject', bucketId, key, { version: binding.version })
    return new Uint8Array(await response.arrayBuffer())
  }
  async function upload(photo) {
    const bytes = Uint8Array.from(atob(photo.slice(photoPrefix.length)), (c) => c.charCodeAt(0))
    const hash = await digest(bytes)
    const key = 'images/' + hash + '.jpg'
    const cached = images.get(hash)
    if (cached) return cached.asset
    let existing = await findMedia(key)
    if (!existing) {
      try {
        const binding = await putMedia(key, bytes, 'image/jpeg')
        if (!binding?.obj_id) throw Error('缺少参考图对象 ID')
        const asset = { obj_id: binding.obj_id, sha256: hash, size: bytes.length }
        images.set(hash, { photo, asset })
        return asset
      } catch (e) {
        if (e.code !== 'precondition_failed') throw e
        existing = await findMedia(key)
      }
    }
    if (!existing) throw Error('无法核对参考图')
    const asset = { obj_id: existing.binding.obj_id, sha256: hash, size: bytes.length }
    await download(asset, existing)
    return asset
  }
  async function download(asset, existing) {
    if (
      !/^[\da-f]{64}$/.test(asset?.sha256) || !Number.isSafeInteger(asset.size) || asset.size < 1 ||
      asset.size > 3000000 || !asset.obj_id
    ) throw Error('无效的参考图引用')
    const key = 'images/' + asset.sha256 + '.jpg'
    const cached = images.get(asset.sha256)
    if (cached?.asset.obj_id === asset.obj_id && cached.asset.size === asset.size) return cached.photo
    const pending = downloading.get(asset.sha256)
    if (pending?.asset.obj_id === asset.obj_id && pending.asset.size === asset.size) return pending.request
    const request = readImage(asset, existing, key)
    downloading.set(asset.sha256, { asset, request })
    try {
      return await request
    } finally {
      if (downloading.get(asset.sha256)?.request === request) downloading.delete(asset.sha256)
    }
  }
  async function readImage(asset, existing, key) {
    const location = existing ?? await findMedia(key) ?? await locate(series, hiddenKey(key))
    if (location?.binding.obj_id !== asset.obj_id) throw Error('参考图对象 ID 不匹配')
    const bytes = await bytesAt(location)
    if (bytes.length !== asset.size || await digest(bytes) !== asset.sha256) throw Error('参考图内容校验失败')
    const photo = asPhoto(bytes)
    images.set(asset.sha256, { photo, asset })
    return photo
  }
  const fileKey = (file) => Object.hasOwn(videoTypes, file.mime)
    ? 'videos/' + file.sha256 + '.' + videoTypes[file.mime]
    : 'renders/' + file.sha256 + '.' + extensions[file.mime]
  async function uploadLarge(bucketId, key, blob) {
    const options = { endpoint: endpoint || location.origin, sessionToken: (await check()).session_token }
    const file = new File([blob], key.split('/').pop(), { type: blob.type })
    const snapshot = await ndm.importFiles([file], { ...options, mode: 'single_file', autoStartUpload: false })
    try {
      await check()
      const result = await ndm.ensureUploaded(snapshot.sessionId, {
        ...options, bind: { bucketId, key, contentType: blob.type, ifNoneMatch: '*' },
      })
      if (!result.binding || result.binding.key !== key || result.binding.bucket_id !== bucketId) {
        throw Error('视频分块上传未完成，原件仍在本机')
      }
      return result.binding
    } finally {
      ndm.releaseImportSession(snapshot.sessionId)
    }
  }
  async function verifyPicture(row) {
    const record = await known(objects, keyFor(row.id, row.card))
    if (record?.obj_id !== row.rev.obj_id) throw Error('作品版本已变化')
    await verifyBinding(row.file)
  }
  async function archiveMedia(row, day) {
    if (!(row?.picture || row?.video) || row.deleted || !uuid(row.id) || !/^\d{4}-\d\d-\d\d$/.test(day)) {
      throw Error('无法识别要归档的作品')
    }
    await verifyPicture(row)
    const { file } = row
    const folder = row.name.normalize('NFC').replace(/[^\p{L}\p{N}\p{M} _-]+/gu, '_').trim() || 'Flux'
    const name = day + '_' + row.id + '.' + (row.video ? videoTypes : extensions)[file.mime]
    const key = (row.video ? 'Videos/' : 'Pictures/') + folder + '/' + day.slice(0, 7) + '/' + name
    let binding = await known(assets, key)
    if (!binding) {
      try {
        await call('put', assets, { key, obj_id: file.obj_id, content_type: file.mime, if_none_match: '*' })
      } catch (e) {
        if (e.code !== 'precondition_failed') throw e
      }
      binding = await call('get', assets, key)
    }
    if (binding.obj_id !== file.obj_id || binding.size !== file.size) throw Error('作品目录已有不同的同名文件')
    return key
  }
  async function moveLegacy(key, file, archive) {
    const legacy = await documentMedia(key)
    if (!legacy) return 0
    const source = legacy.binding
    const matches = (item) => item?.obj_id === file.obj_id && item.size === file.size
    if (!matches(source)) throw Error('旧素材绑定与作品不一致')
    const target = hiddenKey(key)
    let binding = await known(series, target)
    if (!binding) {
      try {
        await call('copy', {
          src_bucket_id: assets, src_key: legacy.key, src_version: source.version,
          dst_bucket_id: series, dst_key: target, if_none_match: '*',
        })
      } catch (e) {
        if (e.code !== 'precondition_failed') throw e
      }
      binding = await known(series, target)
    }
    if (!matches(binding)) throw Error('内部素材与原件不一致')
    const bytes = await bytesAt({ bucketId: series, key: target, binding })
    if (bytes.length !== file.size || await digest(bytes) !== file.sha256) throw Error('素材内容校验失败')
    if (archive && !matches(await known(assets, archive))) throw Error('作品目录已变化')
    if (!matches(await known(series, target))) throw Error('应用中的素材已变化')
    await call('delete', assets, legacy.key, { ifMatch: source.obj_id })
    return 1
  }
  async function organize(row, day) {
    const doc = await readDoc(row.id, row.rev)
    let moved = 0
    if (row.picture || row.video) {
      if (doc.file?.obj_id !== row.file.obj_id || doc.file.sha256 !== row.file.sha256) {
        throw Error('原件与已同步记录不符')
      }
      const archive = await archiveMedia(row, day)
      moved += await moveLegacy(fileKey(row.file), row.file, archive)
    }
    for (const ref of [doc.asset, doc.cover]) {
      if (!ref) continue
      await download(ref)
      moved += await moveLegacy('images/' + ref.sha256 + '.jpg', ref)
    }
    return moved
  }
  async function* filesUnder(prefix) {
    let marker
    do {
      const page = await call('listObjects', assets, { prefix, limit: 100, start_after: marker })
      for (const item of page.items) yield item
      if (marker && page.next_start_after && page.next_start_after <= marker) throw Error('作品目录分页异常')
      marker = page.next_start_after
    } while (marker)
  }
  async function findArchive(file) {
    for await (const item of filesUnder(Object.hasOwn(videoTypes, file.mime) ? 'Videos/' : 'Pictures/')) {
      if (item.obj_id === file.obj_id) return { bucketId: assets, key: item.key, binding: item }
    }
  }
  async function verifyBinding(file) {
    validateFile(file)
    const key = fileKey(file)
    const location = await findMedia(key) ?? await findArchive(file)
    if (location?.binding.obj_id !== file.obj_id || location.binding.size !== file.size) throw Error('原件绑定与作品不一致')
    return location
  }
  async function original(file) {
    const bytes = await bytesAt(await verifyBinding(file))
    if (bytes.byteLength !== file.size || await digest(bytes) !== file.sha256) throw Error('原件校验失败')
    const blob = await (Object.hasOwn(videoTypes, file.mime) ? asVideo : asImage)(new Blob([bytes]))
    if (blob.type !== file.mime) throw Error('原件类型校验失败')
    await check()
    return blob
  }
  async function storeOriginal(row) {
    if (!row.original) {
      await original(row.file)
      return row.file
    }
    const blob = await (row.video ? asVideo : asImage)(row.original)
    if (blob.type !== (row.video ?? row.picture).mime) throw Error('媒体格式与作品记录不一致')
    const info = { mime: blob.type, size: blob.size, sha256: await digest(await blob.arrayBuffer()) }
    const key = fileKey(info)
    let location = await findMedia(key)
    if (!location) {
      try {
        const put = await putMedia(key, blob, info.mime)
        return validateFile({ ...info, obj_id: put.obj_id })
      } catch (e) {
        if (e.code !== 'precondition_failed') throw e
        location = await findMedia(key)
      }
    }
    if (!location) throw Error('原件未能保存，请重试')
    const file = { ...info, obj_id: location.binding.obj_id }
    await original(file)
    return file
  }
  async function prepare(row) {
    const { id, kind, recipe, date, name, snapshot, star, parent, deleted } = validate(row)
    if (kind === 'ai') return encode({ schema: 'flux.ai.v1', id, kind, choice: row.choice })
    if (deleted) return encode({ schema: 'flux.deleted.v1', id, kind })
    if (kind === 'scene') {
      const asset = row.photo ? await upload(row.photo) : null
      return encode({ schema: 'flux.scene.v1', id, kind, author, name, date, template: row.template, asset })
    }
    const { photo, ...content } = recipe
    const asset = photo ? await upload(photo) : null
    const data = { id, kind, recipe: content, asset, parent: parent ?? null }
    if (kind === 'series') {
      if (row.picture || row.video) {
        const file = await storeOriginal(row)
        const cover = await upload(row.cover)
        const base = row.card && row.base ? await storeOriginal(row.base instanceof Blob
          ? { picture: { mime: row.base.type }, original: row.base } : { file: row.base }) : null
        return {
          ...encode({
            schema: row.video ? 'flux.video.v1' : row.card ? 'flux.card.v1' : 'flux.picture.v1',
            ...(row.card ? { card: row.card, base } : {}),
            ...data,
            author,
            date,
            name,
            prompts: bundle(recipe).prompts,
            ...(row.video ? { video: row.video } : { picture: row.picture }),
            file,
            cover,
          }),
          file,
          ...(row.card ? { base } : {}),
        }
      }
      return encode({ schema: 'flux.work.v1', ...data, author, date, name, prompts: bundle(recipe).prompts })
    }
    return encode({ schema: 'flux.state.v1', ...data, ...(kind === 'draft' ? { snapshot } : { date, star }) })
  }
  async function readDoc(id, rev, key = keyFor(id, rev.card)) {
    const response = await call('fetchObject', objects, key)
    const doc = await response.json()
    if (encode(doc).obj_id !== rev.obj_id || doc.id !== id) {
      throw Error('记录已变化或内容校验失败，请重试同步')
    }
    return doc
  }
  async function read(id, rev, key) {
    if (!key && !rev.version && uuid(id) && await known(objects, cardPrefix + id)) rev = { ...rev, card: true }
    const doc = await readDoc(id, rev, key)
    const { schema, kind, recipe, asset, date, name, snapshot, star, parent } = doc
    if (isPreference(id) || kind === 'ai') {
      if (kind !== 'ai' || schema !== 'flux.ai.v1') throw Error('不能读取此 AI 设置版本，请更新 Flux')
      return validate({ id, kind, choice: doc.choice, rev })
    }
    if (schema === 'flux.deleted.v1') return validate({ id, kind, rev, deleted: true })
    if (isScene(id) || kind === 'scene') {
      if (kind !== 'scene' || schema !== 'flux.scene.v1' || doc.author?.app !== app ||
        doc.author.user !== user || doc.author.zone !== author.zone || asset === undefined) {
        throw Error('场景版本或来源无效，请检查 OOD')
      }
      const photo = asset === null ? '' : await download(asset)
      return checkScene({ id, kind, rev, date, name, author: doc.author, template: doc.template, photo })
    }
    if (!key && !!rev.card !== (schema === 'flux.card.v1')) throw Error('诗卡与索引类型不匹配')
    const rendered = kind === 'series' && ['flux.picture.v1', 'flux.video.v1', 'flux.card.v1'].includes(schema)
    if (!rendered && schema !== (kind === 'series' ? 'flux.work.v1' : 'flux.state.v1')) {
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
    if (rendered) {
      const media = schema === 'flux.video.v1' ? 'video' : 'picture'
      if (!doc[media] || !doc.cover) throw Error('作品缺少媒体信息')
      if (schema === 'flux.card.v1') {
        meta.card = validateCard(doc.card)
        meta.base = doc.base === null ? null : validateFile(doc.base)
      }
      meta[media] = doc[media]
      meta.file = validateFile(doc.file)
      meta.cover = await download(doc.cover)
    }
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
          const card = path === cardPrefix
          if (entries.has(id) || keyFor(id, card) !== item.key || card && !uuid(id) ||
            path === prefix && id !== 'draft' && !uuid(id)) {
            throw Error('OOD 索引包含无效标识')
          }
          entries.set(id, revision(item, card))
        }
        if (marker && list.next_start_after && list.next_start_after <= marker) {
          throw Error('OOD 分页游标无效')
        }
        marker = list.next_start_after
      } while (marker)
    }
    await Promise.all([scan(prefix), scan(prefs), scan(sharePrefs), scan(scenePrefix), scan(cardPrefix)])
    return entries
  }
  async function write(row, payload, base) {
    await register({ obj_id: payload.obj_id, obj_data: payload.obj_data })
    const { obj_id } = payload
    const card = !!(row.card || base?.card)
    const op = {
      op: 'put',
      key: keyFor(row.id, card),
      obj_id,
      ...(base ? { if_version: base.version } : { if_none_match: '*' }),
    }
    const ops = [op]
    if (['series', 'scene'].includes(row.kind) && !row.deleted) {
      const key = pinnedKey(row, obj_id)
      const binding = await known(objects, key)
      if (binding && binding.obj_id !== obj_id) throw Error('不可变对象引用不匹配')
      if (!binding) ops.push({ op: 'put', key, obj_id, if_none_match: '*' })
    }
    const [result] = await call('batch', objects, ops)
    return revision({ version: result?.version, obj_id }, card)
  }
  async function audit(report = () => true) {
    const entries = await heads()
    const counts = { series: 0, history: 0, draft: 0, deleted: 0, ai: 0, scene: 0 }
    for (const [id, rev] of entries) {
      if (!report(id, entries.size)) return
      const row = await read(id, rev)
      if (['series', 'scene'].includes(row.kind) && !row.deleted) {
        if (row.picture || row.video) await original(row.file)
        if (row.card && row.base) await original(row.base)
        const pinned = await known(objects, pinnedKey(row, rev.obj_id))
        if (pinned?.obj_id !== rev.obj_id) throw Error('缺少作品或场景的独立绑定')
      }
      counts[row.deleted ? 'deleted' : row.kind]++
    }
    return counts
  }
  const daily = dailyStore({ known, call, encode, register, objects, read })
  return { heads, read, prepare, write, audit, author, original, verifyPicture, archiveMedia, organize, daily }
}
