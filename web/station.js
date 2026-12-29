import { timed } from './aicc.js'
import { extensions } from './media.js'

export const imageCount = 9
export const textLimit = 2000

export function seriesImages(records, name) {
  const batches = new Map()
  for (const r of records) {
    if (r.kind !== 'series' || r.name !== name || r.deleted || !r.picture) continue
    const group = batches.get(r.picture.batch) ?? []
    group.push(r)
    batches.set(r.picture.batch, group)
  }
  return [...batches.values()].flatMap((batch) => batch.sort((a, b) => a.picture.index - b.picture.index))
}

export function shareRows(selected, library, requireSync = true) {
  if (!selected.length || selected.length > imageCount || new Set(selected.map((r) => r.id)).size !== selected.length) {
    throw Error('请选 1 至 9 张不同的图片')
  }
  return selected.map((before) => {
    const r = library.rows.get(before.id)
    if (!r?.picture || r.kind !== 'series' || r.deleted || r.name !== before.name || library.conflicts.has(r.id) ||
        r.picture.batch !== before.picture.batch || r.picture.index !== before.picture.index ||
        (before.rev && r.rev?.obj_id !== before.rev.obj_id) ||
        (before.file && r.file?.obj_id !== before.file.obj_id) ||
        (before.original && before.cover !== r.cover)) {
      throw Error('所选作品已变更、移除或有同步冲突，请核对系列后重新选图。')
    }
    if (requireSync && (r.pending || !r.rev || !r.file)) throw Error('请等待所选原图同步到 OOD 后重试。')
    return r
  })
}

function attachment(r, i) {
  const { file, picture } = r
  if (!file || !picture || !Object.hasOwn(extensions, file.mime) || picture.mime !== file.mime ||
      !/^cyfile:[a-f0-9]{64}$/.test(file.obj_id)) throw Error('无法确认分享原图，请重新同步')
  const name = 'Flux-' + String(i + 1).padStart(2, '0') + '.' + extensions[file.mime]
  return { kind: 'image', name, object: file.obj_id, status: 'uploaded' }
}

async function register(client, file, index) {
  let answer
  try {
    answer = await timed(client.call('object.register', { objId: file.obj_id }), 20000)
  } catch (e) {
    const reason = [e?.code, e?.message, e?.data?.status, typeof e === 'string' ? e : ''].join(' ')
    const hint = /permission|denied|not readable|forbidden|403|401|session/i.test(reason)
      ? '请检查当前账号的 HomeStation 和原图读取权限。'
      : /upload_missing|not found/i.test(reason) ? '原图暂时不可用，请检查 OOD 同步。' : '请检查 HomeStation 服务后重试。'
    throw Error('第 ' + index + ' 张图片未能登记。' + hint)
  }
  if (answer?.objId !== file.obj_id ||
      answer.object?.mime !== file.mime || answer.object?.size !== file.size) {
    throw Error('HomeStation 返回的原图信息不一致，已停止分享。')
  }
}

function words(caption) {
  if (typeof caption !== 'string' || caption.length > textLimit || caption.includes('\0')) throw Error('请检查文案内容，最多 2000 字')
  return caption.trim()
}

export function imageRequest(rows, caption) {
  if (!Array.isArray(rows) || rows.length !== 1) throw Error('系统分享一次只支持一张图片，请另选单张或保存整组草稿。')
  const image = attachment(rows[0], 0)
  return { source: { kind: 'object-id', objectId: image.object }, title: image.name, caption: words(caption), preferred: 'homestation' }
}

export function draftLink(zone, id) {
  if (!zone || !/^[a-z0-9.-]+(?::\d+)?$/i.test(zone) || typeof id !== 'string' || !/^[\w.-]{1,200}$/.test(id)) {
    throw Error('请在 HomeStation 的草稿箱中查看。')
  }
  const url = new URL('https://' + zone + '/homestation')
  url.searchParams.set('draft', id)
  return url.href
}

const unknown = (draft) => Object.assign(Error(draft
  ? '草稿保存结果未确认，请先检查 HomeStation 草稿箱，避免重复保存。'
  : '分享结果未确认，请先检查「我的内容」或目标应用，避免重复操作。'), { uncertain: true })

export function station(os, remote, check, prepareFrame) {
  return () => {
    const session = check().then((a) => a.session_token).catch(() => null)
    let busy = false
    return async (action, selected, library, caption, sync, progress, signal) => {
      const draft = action === 'draft'
      if (busy) throw Error('正在准备分享')
      if (draft ? selected.length < 2 : action !== 'share' || selected.length !== 1) {
        throw Error('系统分享一次只支持一张图片。多图可保存到 HomeStation 草稿。')
      }
      const text = words(caption)
      let rows = shareRows(selected, library, false)
      async function guard(requireSync = true) {
        signal.throwIfAborted()
        const token = await session
        if (!token || (await check()).session_token !== token) throw Error('登录状态已变化，请刷新后重新选图。')
        signal.throwIfAborted()
        rows = shareRows(rows, library, requireSync)
      }
      busy = true
      try {
        await guard(false)
        let open
        if (!draft) {
          if (!prepareFrame) throw Error('系统分享不可用，请刷新 BuckyOS 桌面后重试。')
          progress('正在检查系统分享窗口…')
          open = await prepareFrame(signal)
          await guard(false)
        }
        if (rows.some((r) => r.pending)) {
          progress('正在同步原图…')
          await sync()
        }
        await guard()
        const images = rows.map(attachment)
        for (const [i, row] of rows.entries()) {
          progress('核对 OOD 原图 · ' + (i + 1) + ' / ' + rows.length)
          try {
            await remote.verifyPicture(row)
          } catch (e) {
            if (e.halt) throw e
            throw Error('第 ' + (i + 1) + ' 张原图暂时无法核对，请检查同步状态和读取权限。')
          }
          await guard()
        }
        if (!draft) {
          progress('请在系统窗口中选择分享方式。')
          const params = imageRequest(rows, text)
          let result
          try {
            result = await open(params)
            await guard()
          } catch (e) {
            if (e?.code === 'unsupported') throw Error('请升级 BuckyOS 后再使用系统分享。')
            if (e?.code === 'invalid_params') throw Error('系统未接受这张图片，请核对原图或文案。')
            if (e?.code === 'busy') throw Error('请先处理已打开的系统窗口。')
            throw unknown(false)
          }
          if (result?.action === 'cancelled') return { action: 'cancelled' }
          if (['link', 'handed_off'].includes(result?.action) && typeof result.shareId === 'string' &&
              /^[\w.:-]{1,256}$/.test(result.shareId)) return { action: result.action }
          throw unknown(false)
        }
        const client = os.getServiceRpcClient('homestation')
        const registered = new Set()
        for (const [i, row] of rows.entries()) {
          if (registered.has(row.file.obj_id)) continue
          progress('准备草稿附件 · ' + (i + 1) + ' / ' + rows.length)
          await register(client, row.file, i + 1)
          await guard()
          registered.add(row.file.obj_id)
        }
        progress('正在保存 HomeStation 草稿…')
        const attachments = images.map((image) => ({ ...image, id: crypto.randomUUID() }))
        const input = { text, attachments, link: null, tags: [], userStatus: null, audience: { kind: 'friends' }, zoneFeed: false }
        try {
          const saved = await timed(client.call('drafts.save', { draft: { mode: 'post', input } }), 20000)
          await guard()
          const href = draftLink(remote.author.zone, saved?.id)
          const read = await timed(client.call('drafts.get', { id: saved.id }), 15000)
          await guard()
          if (read?.id !== saved.id || read.state !== 'draft' || read.scheduleAt != null ||
              (read.input?.text ?? '') !== text || read.input?.attachments?.length !== images.length ||
              !images.every((img, i) => {
                const saved = read.input.attachments[i]
                return saved?.kind === 'image' && saved.status === 'uploaded' && saved.object === img.object
              })) throw unknown(true)
          return { action: 'draft', href }
        } catch {
          throw unknown(true)
        }
      } finally {
        busy = false
      }
    }
  }
}

export function publisher(os, remote, check) {
  async function stationReady() {
    await check()
    const client = os.getServiceRpcClient('homestation')
    let home
    try {
      home = await timed(client.call('portal.home', {}), 15000)
    } catch {
      throw Error('暂时无法连接 HomeStation，请检查服务和账号权限。')
    }
    if (home?.viewer?.user !== remote.author.user) throw Error('无法确认当前账号的 HomeStation 身份。')
    const version = home.viewer.terms?.version
    if (!Number.isInteger(version) || version < 1) {
      throw Error('请先在 HomeStation 阅读并同意发布协议，再开启自动发布。')
    }
    return client
  }
  async function publish(row, r, audience, active) {
    const text = r.caption?.trim()
    if (!text || text.length > textLimit || !['friends', 'followers', 'public'].includes(audience)) {
      throw Error('缺少有效的文案或可见范围，已停止发布。')
    }
    const key = 'flux-' + r.id
    const client = await stationReady()
    const receipt = (task) => {
      if (task?.key !== key || task.stage !== 'published' || typeof task.entry !== 'string' || !task.entry) {
        if (task?.stage === 'failed') throw Error('HomeStation 发布失败，请检查站点和附件权限后重试。')
        throw Error('发布结果待确认，请先查看 HomeStation。重试会沿用同一发布编号。')
      }
      return { key, entry: task.entry }
    }
    const lookup = () => timed(client.call('publish.task', { key }), 15000)
    if (r.timeline.filter((e) => e.step === 'publish').length > 1) {
      let previous
      try {
        previous = await lookup()
      } catch {
        throw Error('无法确认上次发布结果，请检查 HomeStation 和应用权限。')
      }
      if (previous && previous.stage !== 'failed') return receipt(previous)
    }
    const image = { ...attachment(row, 0), id: row.id }
    await remote.verifyPicture(row)
    await register(client, row.file, 1)
    const input = { text, attachments: [image], audience: { kind: audience }, zoneFeed: false }
    await check()
    if (!await active()) return null
    let task
    try {
      task = await timed(client.call('publish.create', { key, input }), 30000)
    } catch (e) {
      task = await lookup().catch(() => null)
      if (!task && /permission|denied|forbidden|403|401|session/i.test([e?.message, e?.code, e?.data?.code].join(' '))) {
        throw Error('HomeStation 未允许当前应用发布。请检查账号和应用权限，或改为手动分享。')
      }
    }
    return receipt(task)
  }
  return { stationReady, publish }
}
