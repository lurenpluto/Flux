const fields = [
  'input_tokens', 'output_tokens', 'total_tokens', 'image_input_tokens', 'image_output_tokens',
  'cache_read_input_tokens', 'reasoning_tokens', 'image_units', 'video_output_tokens', 'video_seconds', 'reference_images',
]
const count = (n) => Number.isSafeInteger(n) && n >= 0
const valid = (k, n) => k === 'video_seconds' ? Number.isFinite(n) && n >= 0 : count(n)
const format = (n) => n.toLocaleString('en-US')

export function tokens(raw) {
  const usage = {}
  for (const k of fields) if (valid(k, raw?.[k])) usage[k] = raw[k]
  const sum = usage.input_tokens + usage.output_tokens
  if (usage.total_tokens == null && count(sum)) usage.total_tokens = sum
  return usage
}

export function breakdown(usage) {
  return [
    ['input_tokens', '输入'], ['output_tokens', '输出'], ['image_input_tokens', '其中图片输入'],
    ['image_output_tokens', '图片输出'], ['cache_read_input_tokens', '缓存读取'], ['reasoning_tokens', '推理'],
    ['image_units', '图片计量', ' 张'], ['video_output_tokens', '其中视频输出'],
    ['video_seconds', '视频计量', ' 秒'], ['reference_images', '参考图', ' 张'],
  ].filter(([k]) => valid(k, usage?.[k])).map(([k, label, unit = ' tokens']) =>
    label + ' ' + format(usage[k]) + unit
  ).join(' · ')
}

export function usageLabel(entries) {
  const known = entries.filter((u) => count(u?.total_tokens))
  const missing = entries.length - known.length
  const total = known.reduce((n, u) => n + u.total_tokens, 0)
  if (!known.length || !count(total)) return 'token 用量未上报'
  return (missing ? '已知 ' : '') + format(total) + ' tokens' + (missing ? ' · ' + missing + ' 次未上报' : '')
}

function combine(events) {
  const result = {}
  for (const k of fields) {
    if (events.every((u) => valid(k, u[k]))) result[k] = events.reduce((sum, u) => sum + u[k], 0)
  }
  return tokens(result)
}

export function imageUsage(os, app, user, check, timed) {
  const cache = new Map()
  const id = (item) => item.taskId || item.id
  const read = (item) => cache.get(id(item))
  const remember = (item, usage) => {
    if (id(item) && usage) cache.set(id(item), { ...read(item), ...tokens(usage) })
  }
  function summary(items, other = []) {
    return usageLabel([...other, ...new Map(items.map((item) => [id(item), read(item)])).values()])
  }
  async function load(items, force = false) {
    const ids = [...new Set(items.map((item) => item.taskId).filter((key) => key && (force || !cache.has(key))))]
    if (!ids.length) return
    const client = os.getAiccClient()
    if (!client.queryUsage) throw Error('系统暂不支持查询历史用量')
    const time = { kind: 'explicit', start_time_ms: 0, end_time_ms: Date.now() + 86400000 }
    while (ids.length) {
      const keys = ids.splice(0, 50)
      const groups = new Map(keys.map((key) => [key, new Map()]))
      let cursor
      const seen = new Set()
      do {
        await check()
        const page = await timed(client.queryUsage({
          time_range: time,
          filters: { task_ids: keys, caller_app_ids: [app] },
          output_mode: 'page',
          limit: 100,
          ...(cursor ? { cursor } : {}),
        }), 8000)
        await check()
        for (const event of page.events ?? []) {
          const group = groups.get(event.task_id)
          if (!group || !event.event_id || event.user_id !== user || event.caller_app_id !== app) continue
          group.set(event.event_id, tokens({ ...event, ...event.usage_json }))
        }
        cursor = page.next_cursor
        if (cursor && seen.has(cursor)) throw Error('用量查询分页异常')
        seen.add(cursor)
      } while (cursor)
      for (const [key, group] of groups) {
        if (group.size) remember({ taskId: key }, combine([...group.values()]))
        else if (!cache.has(key)) cache.set(key, {})
      }
    }
  }
  return { remember, read, summary, load, clear: (item) => cache.delete(id(item)) }
}
