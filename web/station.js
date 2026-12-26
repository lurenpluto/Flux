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

export function composerLink(zone, protocol, rows, caption) {
  if (!zone || !['http:', 'https:'].includes(protocol) || /[/\\?#@\s]/.test(zone)) throw Error('无法确认当前 Zone 地址')
  if (!rows.length || rows.length > imageCount || caption.length > textLimit) throw Error('请检查图片数量和文案长度')
  const attachments = rows.map((r, i) => {
    const { file, picture } = r
    if (!file || !picture || !Object.hasOwn(extensions, file.mime) || picture.mime !== file.mime ||
        !/^cyfile:[a-f0-9]{64}$/.test(file.obj_id)) throw Error('无法确认分享原图，请重新同步')
    const name = 'Flux-' + String(i + 1).padStart(2, '0') + '.' + extensions[file.mime]
    return { kind: 'image', name, object: file.obj_id, status: 'uploaded' }
  })
  const url = new URL(protocol + '//' + zone + '/homestation')
  url.searchParams.set('compose', JSON.stringify({ text: caption.trim(), attachments }))
  return url
}

export function station(os, remote, check) {
  return async (selected, library, caption, progress, signal) => {
    await check()
    const rows = shareRows(selected, library)
    const url = composerLink(remote.author.zone, location.protocol, rows, caption)
    const client = os.getServiceRpcClient('homestation')
    const registered = new Set()
    for (const [i, row] of rows.entries()) {
      signal.throwIfAborted()
      const file = row.file
      progress('正在核对原图 · ' + (i + 1) + ' / ' + rows.length)
      try {
        await remote.verifyPicture(row)
      } catch (e) {
        if (e.halt) throw e
        throw Error('第 ' + (i + 1) + ' 张作品或原图在 OOD 上无法核对，请同步后重新选图。')
      }
      if (registered.has(file.obj_id)) continue
      signal.throwIfAborted()
      await check()
      signal.throwIfAborted()
      progress('准备 HomeStation 附件 · ' + (i + 1) + ' / ' + rows.length)
      let answer
      try {
        answer = await timed(client.call('object.register', { objId: file.obj_id }), 20000)
      } catch (e) {
        const reason = [e?.code, e?.message, e?.data?.status, typeof e === 'string' ? e : ''].join(' ')
        const hint = /permission|denied|not readable|forbidden|403|401|session/i.test(reason)
          ? '请检查当前账号的 HomeStation 和原图读取权限。'
          : /upload_missing|not found/i.test(reason) ? '原图暂时不可用，请检查 OOD 同步。' : '请检查 HomeStation 服务后重试。'
        throw Error('第 ' + (i + 1) + ' 张图片未能登记。' + hint)
      }
      if (answer?.objId !== file.obj_id ||
          answer.object?.mime !== file.mime || answer.object?.size !== file.size) {
        throw Error('HomeStation 返回的原图信息不一致，已停止分享。')
      }
      registered.add(file.obj_id)
    }
    await check()
    signal.throwIfAborted()
    shareRows(rows, library)
    return url.href
  }
}
