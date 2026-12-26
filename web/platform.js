import { readOutput } from './media.js'
import { aicc, timed } from './aicc.js'
import { storyBrief } from './story.js'
import { initial, parseSkill, stageFor, withSkill } from './preferences.js'
import { aspects, pair } from './catalog.js'
import { fromImage, handoff, source } from './recipe.js'
import { objectStore, validate } from './objects.js'

const APP = 'flux.lurenpluto.bns.did'
export async function connect() {
  if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return {}
  const { buckyos, bucket, ndn } = await import('./sdk/browser.mjs')
  await buckyos.initBuckyOS(APP)
  const account = await buckyos.getAccountInfo()
  if (!account?.user_id) return { login: () => buckyos.login() }
  return services(buckyos, bucket, account.user_id, ndn)
}

export function services(os, bucket, user, ndn) {
  const zone = os.getZoneHostName()
  const id = bucket.userBucketId(APP, user, 'series')
  async function check() {
    const current = await os.getAccountInfo()
    if (!zone || current?.user_id !== user || os.getZoneHostName() !== zone) {
      throw Object.assign(Error('BuckyOS 登录身份已变化，请刷新页面'), { halt: true })
    }
    return current
  }
  const ai = aicc(os, APP, user, check)
  return {
    user,
    resume: ai.resume,
    usage: ai.usage,
    catalog: ai.catalog,
    preview: ai.preview,
    pickup: (objectId) =>
      readOutput(os, bucket, APP, user, check, { resource: { kind: 'named_object', obj_id: objectId } }),
    async paint(batch, item, report, save) {
      const d = batch.recipe
      let ref
      if (d.ref && !item.sent) {
        report({ phase: '准备参考图' })
        const image = await imageData(source(d), 1440)
        report({ image: image.width + ' × ' + image.height + ' · ' + Math.ceil(image.data.length * 0.75 / 1024) + ' KB' })
        ref = { kind: 'base64', mime: 'image/jpeg', data_base64: image.data }
      }
      const result = await ai.picture(
        item,
        item.choice ?? batch.choice,
        { ref, remix: d.ref, aspect: d.aspect, negative: batch.negative },
        report,
        async (patch) => {
          Object.assign(item, patch)
          await save()
        },
      )
      if (item.taskId && ai.usage.read(item)?.total_tokens == null) {
        await ai.usage.load([item]).catch((e) => {
          if (e.halt) throw e
          report({ usageUnavailable: true })
        })
      }
      report({ phase: '读取生成原图', usage: ai.usage.read(item) })
      const load = () => readOutput(os, bucket, APP, user, check, result)
      const blob = await load().catch(async (e) => {
        if (
          e.code !== 'missing_output' || result.ref || !item.taskId || result.resource.kind !== 'named_object'
        ) throw e
        const ref = await ai.pictureAddress(item.taskId, result.resource.obj_id).catch((err) => {
          if (err.halt) throw err
          throw e
        })
        if (!ref) throw e
        result.ref = ref
        item.output = result
        await save()
        return load()
      })
      await check()
      report({ phase: '校验原图并生成缩略图' })
      const bitmap = await createImageBitmap(blob).catch(() => {
        throw Error('无法解码模型生成的图片')
      })
      try {
        const cover = raster(bitmap, 512).toDataURL('image/jpeg', .86)
        await check()
        return { original: blob, cover, width: bitmap.width, height: bitmap.height }
      } finally {
        bitmap.close()
      }
    },
    async agents() {
      await check()
      const data = await timed(os.getServiceRpcClient('control-panel').call('agent.list', {}), 8000)
      await check()
      return data.agents.filter((a) =>
        a?.owner_user_id === user && a.install?.state === 'ready' &&
        typeof a.agent_id === 'string' && /^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/.test(a.agent_id)
      )
        .map((a) => ({ id: a.agent_id, name: a.display_name || a.agent_id }))
    },
    async manuals(agent) {
      const call = async (method, params) => {
        await check()
        const result = await timed(os.getServiceRpcClient(agent).call(method, params), 8000)
        await check()
        return result
      }
      const rows = await call('skills.list', { kind: 'work' })
      return rows.filter((r) => r?.enabled === true && r.kind === 'work' && typeof r.name === 'string')
        .map(({ name, description }) => ({
          name,
          description,
          read: async () => parseSkill(await call('behaviors.cmd_skill', { name }), name),
        }))
    },
    scope: JSON.stringify([zone, user, APP]),
    remote: ndn && objectStore(os, bucket, ndn, { app: APP, user, zone }, check),
    async pull(known, receive) {
      const client = os.getBucketClient()
      let marker, failure
      do {
        await check()
        const list = await client.listObjects(id, { prefix: 'versions/', limit: 80, start_after: marker })
        for (const item of list.items) {
          const uuid = /^versions\/([\da-f-]{36})\.json$/.exec(item.key)?.[1]
          if (!uuid || known.has(uuid)) continue
          await check()
          const response = await client.fetchObject(id, item.key)
          await check()
          let row
          try {
            const r = await response.json()
            if (r.id !== uuid || r.kind !== 'series') throw Error('系列标识不符')
            row = validate({
              id: r.id,
              kind: r.kind,
              name: r.name,
              date: r.date,
              recipe: r.recipe,
              legacy: true,
            })
          } catch {
            failure ??= Error('旧版系列数据无效，请检查 ' + item.key)
            continue
          }
          await receive(row)
        }
        if (marker && list.next_start_after && list.next_start_after <= marker) {
          throw Error('旧系列分页游标无效')
        }
        marker = list.next_start_after
      } while (marker)
      return failure
    },
    async run(d, task, report = () => {}, choice = initial(), story) {
      const picture = task === 'analyze' && source(d)
      report({ phase: story ? '规划 ' + story.count + ' 镜故事' : picture ? '处理参考图' : '整理配方' })
      const instruction = story ? storyBrief(d, story) : handoff(d, task)
      const content = [{ type: 'text', text: withSkill(instruction, choice.skill) }]
      if (picture) {
        const { data, width, height } = await imageData(picture, 1024)
        report({ image: width + ' × ' + height + ' · ' + Math.ceil(data.length * 0.75 / 1024) + ' KB' })
        content.push({
          type: 'image',
          source: { kind: 'base64', mime: 'image/jpeg', data_base64: data },
        })
      }
      return ai.invoke(content, report, stageFor(task, picture), choice)
    },
  }
}

export async function database(scope = 'local') {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('flux:' + scope, 3)
    req.onupgradeneeded = (e) => {
      if (!e.oldVersion) req.result.createObjectStore('library', { keyPath: 'id' })
      if (e.oldVersion < 2) {
        const guard = req.result.createObjectStore('revisions', { keyPath: 'stamp' })
        guard.createIndex('uniqueRow', 'id', { unique: true })
      }
      req.result.createObjectStore('render')
    }
    req.onblocked = () => reject(Error('请关闭旧版 Flux 页面后刷新'))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  db.onversionchange = () => db.close()
  let revision
  return {
    pendingRender: () =>
      new Promise((resolve, reject) => {
        const req = db.transaction('render').objectStore('render').get('current')
        req.onsuccess = () => {
          revision = req.result?.revision
          resolve(req.result?.batch)
        }
        req.onerror = () => reject(req.error)
      }),
    keepRender: (batch) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction('render', 'readwrite')
        const store = tx.objectStore('render')
        const before = revision
        const next = batch ? crypto.randomUUID() : undefined
        const request = store.get('current')
        request.onsuccess = () => {
          if (request.result?.revision !== before) {
            tx.abort()
            return
          }
          if (batch) store.put({ batch, revision: next }, 'current')
          else store.delete('current')
        }
        tx.oncomplete = () => {
          revision = next
          resolve()
        }
        tx.onabort = () =>
          reject(
            Error(tx.error ? '无法保存生图进度，请检查存储空间' : '另一标签页已更新生图任务，请刷新页面'),
          )
      }),
    all: () =>
      new Promise((resolve, reject) => {
        const req = db.transaction('library').objectStore('library').getAll()
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      }),
    replace: (before, after) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(['library', 'revisions'], 'readwrite')
        const store = tx.objectStore('library')
        const guard = tx.objectStore('revisions')
        if (before?.stamp) guard.delete(before.stamp)
        guard.add({ id: after.id, stamp: after.stamp })
        store.put(after)
        tx.oncomplete = () => resolve()
        tx.onabort = () =>
          reject(
            tx.error?.name === 'ConstraintError'
              ? Error('另一标签页已更新。请导出当前配方后刷新页面')
              : Error('本机存储不可用，请导出当前配方'),
          )
        tx.commit?.()
      }),
  }
}

function raster(img, edge) {
  const scale = Math.min(1, edge / Math.max(img.width, img.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(img.width * scale))
  canvas.height = Math.max(1, Math.round(img.height * scale))
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas
}
async function imageData(url, edge) {
  const img = new Image()
  img.src = url
  await img.decode()
  const canvas = raster(img, edge)
  return {
    width: canvas.width,
    height: canvas.height,
    data: canvas.toDataURL('image/jpeg', .89).split(',')[1],
  }
}

function palette(canvas) {
  const bytes = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
  const bins = new Map()
  const thirds = [0, 0, 0]
  for (let i = 0; i < bytes.length; i += 4) {
    const [r, g, b] = bytes.subarray(i, i + 3)
    thirds[Math.floor(i * 3 / bytes.length)] += (r * .2126 + g * .7152 + b * .0722) * 12 / bytes.length
    const id = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5)
    const bin = bins.get(id) || [0, 0, 0, 0]
    bin[0] += r
    bin[1] += g
    bin[2] += b
    bin[3]++
    bins.set(id, bin)
  }
  const all = [...bins.values()].map(([r, g, b, n]) => ({
    rgb: [r, g, b].map((v) => Math.round(v / n)),
    n,
  })).sort((a, b) => b.n - a.n)
  const picks = [all[0].rgb]
  while (picks.length < 5) {
    let candidate, score = 0
    for (const { rgb, n } of all) {
      const distance = Math.min(...picks.map((p) => Math.hypot(...rgb.map((v, i) => v - p[i]))))
      const weight = distance * Math.log2(n + 1)
      if (distance >= 52 && weight > score) {
        candidate = rgb
        score = weight
      }
    }
    if (!candidate) break
    picks.push(candidate)
  }
  const light = thirds.indexOf(Math.max(...thirds))
  const delta = Math.max(...thirds) - Math.min(...thirds)
  const lighting = delta < 20 ? pair('纵向明暗分布均衡', 'Even tonal balance from top to bottom') : pair(
    '较亮区域集中在画面' + ['上部', '中部', '下部'][light] + '，保留暗处细节',
    'Concentrate the light in the ' + ['upper', 'middle', 'lower'][light] +
      ' third, retaining detail in shadow',
  )
  const colors = picks.map((c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join(''))
  return { colors, lighting }
}

const supportedImage = (type) => /^image\/(jpeg|webp|png|avif)$/i.test(type)
export function pastedImage(data) {
  const files = [...(data?.files ?? [])]
  for (const item of data?.items ?? []) {
    if (item.kind === 'file' && supportedImage(item.type)) {
      const file = item.getAsFile()
      if (file) return file
    }
  }
  return files.find((file) => supportedImage(file.type))
}
export async function clipboardImage(shortcut) {
  const hint = '请在创作台按 ' + shortcut + ' 粘贴图片'
  if (!navigator.clipboard?.read) throw Error(hint)
  let items
  try {
    items = await navigator.clipboard.read()
  } catch {
    throw Error('浏览器未允许读取剪贴板，' + hint)
  }
  for (const item of items) {
    const type = item.types.find(supportedImage)
    if (type) {
      try {
        return await item.getType(type)
      } catch {
        throw Error('无法读取剪贴板图片，' + hint)
      }
    }
  }
  throw Error('剪贴板里没有可用图片。请在网页上选择「复制图片」，再粘贴。')
}

export async function upload(file) {
  if (file.size > 20 * 1024 * 1024 || !supportedImage(file.type)) {
    throw Error('请选择 20 MB 以内的 JPG、PNG、WebP 或 AVIF 图片')
  }
  const img = await createImageBitmap(file).catch(() => {
    throw Error('无法解码图片，请换一张 JPG、PNG、WebP 或 AVIF 图片')
  })
  try {
    const delta = (s) => {
      const [w, h] = s.split(':')
      return Math.abs(Math.log(w / h) - Math.log(img.width / img.height))
    }
    const aspect = [...aspects].sort((a, b) => delta(a) - delta(b))[0]
    const photo = raster(img, 1440).toDataURL('image/jpeg', .89)
    const { colors, lighting } = palette(raster(img, 80))
    return fromImage(
      photo,
      colors,
      aspect,
      file.name?.replace(/\.[^.]+$/, '').trim() || '剪贴板图片',
      lighting,
    )
  } finally {
    img.close()
  }
}
