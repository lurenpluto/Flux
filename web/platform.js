import { aspects, pair } from './catalog.js'
import { fromImage, handoff, restore, source } from './recipe.js'

const APP = 'flux.lurenpluto.bns.did'
export async function connect() {
  if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return {}
  const { buckyos, bucket } = await import('./sdk/browser.mjs')
  await buckyos.initBuckyOS(APP)
  const account = await buckyos.getAccountInfo()
  if (!account?.user_id) return { login: () => buckyos.login() }
  return services(buckyos, bucket, account.user_id)
}

export function services(os, bucket, user) {
  const zone = os.getZoneHostName()
  const id = bucket.userBucketId(APP, user, 'series')
  async function check() {
    if ((await os.getAccountInfo())?.user_id !== user || os.getZoneHostName() !== zone) {
      throw Error('BuckyOS 登录身份已变化，请刷新页面')
    }
  }
  const key = (record) => 'versions/' + record.id + '.json'
  return {
    user,
    scope: JSON.stringify([zone, user, APP]),
    async save(record) {
      await check()
      await os.getBucketClient().putBytes(id, key(record), JSON.stringify(record), {
        contentType: 'application/json',
        if_none_match: '*',
      })
    },
    async pull(known, receive) {
      const client = os.getBucketClient()
      let marker
      do {
        await check()
        const list = await client.listObjects(id, { prefix: 'versions/', limit: 80, start_after: marker })
        for (const item of list.items) {
          const uuid = /^versions\/([\da-f-]{36})\.json$/.exec(item.key)?.[1]
          if (!uuid || known.has(uuid)) continue
          await check()
          const r = await (await client.fetchObject(id, item.key)).json()
          if (
            r.id !== uuid || r.kind !== 'series' || !Number.isFinite(r.date) || typeof r.name !== 'string' ||
            !r.name.trim() || r.name.length > 48
          ) throw Error('云端系列版本无效')
          await receive({
            id: r.id,
            kind: 'series',
            name: r.name,
            date: r.date,
            recipe: restore(r.recipe),
            cloud: true,
          })
        }
        marker = list.next_start_after
      } while (marker)
    },
    async run(d, task) {
      const picture = task === 'analyze' && source(d)
      const content = [{ type: 'text', text: handoff(d, task) }]
      if (picture) {
        const data = await imageData(picture, 1024)
        content.push({
          type: 'image',
          source: { kind: 'base64', mime: 'image/jpeg', data_base64: data.split(',')[1] },
        })
      }
      await check()
      const r = await os.getAiccClient().helperLlmChat({
        logical_model: picture ? 'llm.vision' : 'llm.write',
        execution_mode: 'immediate',
        requirements: picture ? { vision: true } : {},
        disable: { web_search: true },
        max_output_tokens: 3600,
        messages: [{ role: 'user', content }],
      })
      if (r.status === 'running') {
        throw Error('模型转为后台任务 ' + r.task_id + '，请在任务中心查看结果并粘贴回填')
      }
      if (r.status !== 'succeeded') throw Error('AICC 未完成请求（' + (r.error?.code || r.status) + '）')
      const text = r.message?.content.filter((c) => c.type === 'text').map((c) => c.text).join('').trim()
      if (!text) throw Error('AICC 没有返回文本')
      return text
    },
  }
}

export async function database(scope = 'local') {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('flux:' + scope, 1)
    req.onupgradeneeded = () => req.result.createObjectStore('library', { keyPath: 'id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  const io = (action, arg) =>
    new Promise((resolve, reject) => {
      const tx = db.transaction('library', action === 'getAll' ? 'readonly' : 'readwrite')
      const request = tx.objectStore('library')[action](arg)
      tx.oncomplete = () => resolve(request.result)
      tx.onabort = () => reject(tx.error)
      if (action !== 'getAll') tx.commit?.()
    })
  return { put: (r) => io('put', r), remove: (id) => io('delete', id), all: () => io('getAll') }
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
  return raster(img, edge).toDataURL('image/jpeg', .89)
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

export async function upload(file) {
  if (file.size > 20 * 1024 * 1024 || !/^image\/(jpeg|webp|png|avif)$/i.test(file.type)) {
    throw Error('请选择 20 MB 以内的 JPG、PNG、WebP 或 AVIF 图片')
  }
  const img = await createImageBitmap(file)
  try {
    const delta = (s) => {
      const [w, h] = s.split(':')
      return Math.abs(Math.log(w / h) - Math.log(img.width / img.height))
    }
    const aspect = [...aspects].sort((a, b) => delta(a) - delta(b))[0]
    const photo = raster(img, 1440).toDataURL('image/jpeg', .89)
    const { colors, lighting } = palette(raster(img, 80))
    return fromImage(photo, colors, aspect, file.name.replace(/\.[^.]+$/, '').trim(), lighting)
  } finally {
    img.close()
  }
}
