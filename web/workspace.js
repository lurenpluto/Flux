import { timed } from './aicc.js'
import { project, directorOperations } from './director.js'
import { digest } from './objects.js'
import { shareRows } from './station.js'

export function workspacePage(info, zone) {
  const id = info.workspace_id
  if (!/^ws_[a-z0-9]+$/.test(id) || !/^[a-z0-9.-]+(?::\d+)?$/i.test(zone)) {
    throw Error('无法确认工作区地址，请在 AI Workspace 中打开')
  }
  if (!info.public_base) return null
  const origin = 'https://aiws-' + id.slice(3) + '.' + zone.toLowerCase().replace(/\.$/, '')
  if (typeof info.public_base !== 'string' || info.public_base.replace(/\/+$/, '') !== origin) {
    throw Error('工作区地址与当前 Zone 不一致，已停止跳转。请从 AI Workspace 打开')
  }
  return origin + '/workspace/surface?id=board'
}

function describe(label, error) {
  const reason = [error?.code, error?.subcode, error?.message, error?.data?.code, error?.detail, error].join(' ')
  let help = '请确认 AI Workspace 可用，再用相同分镜重试。'
  if (/unauth|session|auth_required|401|expired/i.test(reason)) help = '登录状态已失效，请重新登录 BuckyOS。'
  else if (/denied|forbidden|permission|403/i.test(reason)) help = '请检查当前账号的工作区和原图读取权限。'
  else if (/quota|limit|too.large/i.test(reason)) help = '请检查工作区容量，或减少镜头数量。'
  else if (/conflict|already.exist/i.test(reason)) help = '工作区已变更，请重新打开核对。'
  else if (/NOT_FOUND|unavailable|missing/i.test(reason)) help = '暂时读不到原图或工作区，请检查 OOD 同步后重试。'
  const code = /^[A-Z_]{3,48}$/.test(error?.code) ? '（' + error.code + '）' : ''
  return Error(label + '失败' + code + '。' + help)
}

export function workspace(os, remote, check) {
  return async (selected, library, edits, setting, includeStills, progress, signal) => {
    const rows = shareRows(selected, library)
    const draft = project(rows[0].name, rows, edits, setting, includeStills)
    const source = JSON.stringify([draft, rows.map((r) => [r.id, r.rev.obj_id])])
    const name = 'flux-' + (await digest(new TextEncoder().encode(source))).slice(0, 56)
    const client = os.getServiceRpcClient('aiworkspace')
    async function guard() {
      signal.throwIfAborted()
      await check()
      signal.throwIfAborted()
      shareRows(rows, library)
    }
    async function rpc(label, method, params) {
      await guard()
      progress(label)
      try {
        const reply = await timed(client.call(method, params), 30000)
        if (!reply || reply.ok === false || reply.error) throw reply?.error || reply
        return reply
      } catch (e) {
        throw describe(label, e)
      }
    }
    for (const [i, row] of rows.entries()) {
      await guard()
      const label = '核对 OOD 原图 · ' + (i + 1) + ' / ' + rows.length
      progress(label)
      try {
        await timed(remote.verifyPicture(row), 20000)
      } catch (e) {
        if (e.halt) throw e
        throw Error(label + ' 未通过。请同步后重新选图。')
      }
    }
    const ws = await rpc('准备个人工作区', 'ws.ensure', { name, title: draft.name + ' · 故事导演台' })
    if (!ws.workspace_id || ws.name !== name || !ws.epoch) throw Error('无法确认工作区，已停止传送。')
    const { workspace_id, epoch } = ws
    const scope = { workspace_id }
    const info = await rpc('确认工作区归属', 'ws.get_info', scope)
    if (info.workspace_id !== workspace_id || info.epoch !== epoch || !info.owner ||
        !info.owned_by_caller_user || info.principal !== remote.author.user) {
      throw Error('工作区不属于当前用户，已停止传送。请以本人身份登录 Flux。')
    }
    const href = workspacePage(info, remote.author.zone)
    const receipt = { workspace_id, epoch, idempotency_key: name }
    if (info.head_seq !== 0) {
      const prior = await rpc('核对已有导演台', 'doc.get_submission', receipt)
      if (prior.status !== 'accepted') throw Error('工作区已有其他内容，未写入。请在 AI Workspace 中核对。')
      await guard()
      return { href, created: false }
    }
    if (info.anonymous) throw Error('工作区已开放匿名访问，未传送素材。请先关闭匿名访问。')
    const seen = new Set()
    for (const [i, { file }] of rows.entries()) {
      if (seen.has(file.obj_id)) continue
      const asset = await rpc('授权工作区使用原图 · ' + (i + 1) + ' / ' + rows.length, 'asset.import_object', {
        workspace_id, obj_id: file.obj_id,
      })
      if (asset.object_id !== file.obj_id || asset.size !== file.size || asset.media_type !== file.mime) {
        throw Error('第 ' + (i + 1) + ' 镜原图信息不一致，未写入画布。')
      }
      seen.add(file.obj_id)
    }
    const result = await rpc('写入分镜墙、导演表和试映路径', 'doc.commit', {
      ...receipt, protocol_version: '1.3', session_id: 'flux-director', origin: 'human',
      message: '从 Flux 导入 ' + rows.length + ' 镜', operations: directorOperations(draft),
    })
    if (result.status !== 'accepted') throw describe('写入导演台', result)
    await guard()
    return { href, created: !result.replayed }
  }
}
