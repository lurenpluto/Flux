import { levels } from './catalog.js'
import { voices } from './caption.js'
import { keys, visible } from './recipe.js'
import { validateChoice } from './preferences.js'

const uuid = (s) => typeof s === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s)
const work = (s) => typeof s === 'string' && /^jobj:[0-9a-f]{64}$/.test(s)
const date = (s) =>
  typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s)
const states = ['queued', 'running', 'failed', 'done']
export const steps = {
  source: '读取配方',
  vary: '创意衍生',
  render: '生成图片',
  save: '保存到系列',
  caption: '撰写文案',
  notify: '发送通知',
  done: '已完成',
}
export const weekdays = ['日', '一', '二', '三', '四', '五', '六']

export function localTime(zone, now = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const { year, month, day, hour, minute } = Object.fromEntries(parts.map((p) => [p.type, p.value]))
  return { day: year + '-' + month + '-' + day, time: hour + ':' + minute }
}

export function planKey(p) {
  if (
    p?.schema !== 'flux.plan.v1' || !uuid(p.id) || !uuid(p.source) || !work(p.work) ||
    typeof p.name !== 'string' || !p.name.trim() || p.name.length > 48 ||
    typeof p.theme !== 'string' || p.theme.length > 240 ||
    !Number.isSafeInteger(p.since) || p.since <= 0 || !Number.isInteger(p.level) || !levels[p.level] ||
    !Array.isArray(p.locks) || p.locks.some((k) => !keys.includes(k)) ||
    !['active', 'paused', 'ended'].includes(p.status) || typeof p.notify !== 'boolean' ||
    !['prompt', 'image', 'both', 'off'].includes(p.caption) || typeof p.voice !== 'string' ||
    !Object.hasOwn(voices, p.voice) ||
    !Array.isArray(p.days) || !p.days.length || p.days.some((d) => !Number.isInteger(d) || !weekdays[d]) ||
    typeof p.time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(p.time) || typeof p.zone !== 'string' ||
    !p.zone ||
    (p.end !== '' && !date(p.end)) || !Number.isInteger(p.limit) || p.limit < 1 || p.limit > 31
  ) {
    throw Error('创作计划无效，请检查配方、时间和每月上限')
  }
  localTime(p.zone)
  for (const k of ['vary', 'paint', 'caption']) validateChoice(p.choices?.[k])
  return 'daily/plans/' + p.id
}

export function createPlan(row, values, preference, now = Date.now()) {
  if (row?.kind !== 'series' || row.deleted || row.pending || !row.rev || row.recipe.format !== 'image') {
    throw Error('请选择已同步到 OOD 的图片配方或作品')
  }
  const plan = {
    ...values,
    name: values.name.trim(),
    theme: values.theme.trim(),
    schema: 'flux.plan.v1',
    id: crypto.randomUUID(),
    status: 'active',
    since: now,
    source: row.id,
    work: row.rev.obj_id,
    choices: structuredClone({
      vary: preference('vary'),
      paint: preference(row.recipe.ref ? 'remix' : 'render'),
      caption: preference(['image', 'both'].includes(values.caption) ? 'captionVision' : 'caption'),
    }),
  }
  planKey(plan)
  if (plan.end && plan.end < localTime(plan.zone, now).day) throw Error('结束日期已过')
  if (visible(row.recipe).every((k) => plan.locks.includes(k))) throw Error('至少保留一个可变化的配方字段')
  return plan
}

export function runKey(r) {
  if (
    r?.schema !== 'flux.run.v1' || !uuid(r.plan) || !uuid(r.id) || !date(r.day) ||
    !states.includes(r.state) || typeof r.step !== 'string' || !Object.hasOwn(steps, r.step) ||
    !work(r.source) ||
    !uuid(r.image?.id) || !uuid(r.image.key) || !uuid(r.varyKey) || !uuid(r.captionKey) ||
    !r.calls || typeof r.calls !== 'object' || Array.isArray(r.calls) ||
    Object.entries(r.calls).some(([k, c]) =>
      !['vary', 'render', 'caption'].includes(k) || !c || typeof c !== 'object'
    ) ||
    typeof r.image.sent !== 'boolean' || (r.caption != null && typeof r.caption !== 'string') ||
    (r.work && !work(r.work)) || !Number.isSafeInteger(r.updated)
  ) throw Error('创作记录无法识别')
  return 'daily/runs/' + r.plan + '/' + r.day
}

export function newRun(p, day, now = Date.now()) {
  return {
    schema: 'flux.run.v1',
    id: crypto.randomUUID(),
    plan: p.id,
    source: p.work,
    day,
    state: 'queued',
    step: 'source',
    created: now,
    updated: now,
    calls: {},
    varyKey: crypto.randomUUID(),
    captionKey: crypto.randomUUID(),
    image: { id: crypto.randomUUID(), key: crypto.randomUUID(), sent: false },
  }
}

export function due(p, now = Date.now()) {
  const { day, time } = localTime(p.zone, now)
  const start = localTime(p.zone, p.since)
  if (
    p.status !== 'active' || now < p.since || p.end && day > p.end ||
    time < p.time || day === start.day && p.time < start.time ||
    !p.days.includes(new Date(day).getUTCDay())
  ) return
  return day
}

export function atLimit(p, runs, day) {
  return runs.filter((r) =>
    r.day.startsWith(day.slice(0, 7)) && (r.work || r.image.sent || r.state === 'queued')
  ).length >= p.limit
}

export function canRetry(p, r, day) {
  if (r.state !== 'failed' || p.status !== 'active') return false
  if (r.work || r.image.sent && !r.terminal) return true
  return r.day === day && (!p.end || day <= p.end)
}

export function retryRun(r, now = Date.now()) {
  const issue = { ...r, state: 'queued', updated: now, error: '' }
  if (r.terminal) {
    if (r.step === 'vary' || r.step === 'caption') issue[r.step + 'Key'] = crypto.randomUUID()
    if (r.step === 'render') issue.image = { id: r.image.id, key: crypto.randomUUID(), sent: false }
  }
  delete issue.terminal
  return issue
}

export function dailyStore({ known, call, encode, register, objects, read }) {
  const cache = new Map()
  const keyOf = (v) => v?.schema === 'flux.plan.v1' ? planKey(v) : runKey(v)
  async function get(key, rev) {
    const binding = rev || await known(objects, key)
    if (!binding) return null
    const { obj_id, version } = binding
    if (!work(obj_id) || !Number.isSafeInteger(version) || version < 1) throw Error('无法识别计划版本')
    let doc = cache.get(key)
    if (doc?.rev.obj_id !== obj_id || doc.rev.version !== version) {
      const response = await call('fetchObject', objects, key)
      const value = await response.json()
      if (encode(value).obj_id !== obj_id || keyOf(value) !== key) throw Error('创作记录已变化，请刷新')
      doc = { ...value, rev: { obj_id, version } }
      cache.set(key, doc)
    }
    return structuredClone(doc)
  }
  async function list(prefix) {
    const results = []
    let marker
    do {
      const page = await call('listObjects', objects, { prefix, limit: 100, start_after: marker })
      for (const item of page.items) results.push(await get(item.key, item))
      if (marker && page.next_start_after && page.next_start_after <= marker) throw Error('计划分页异常')
      marker = page.next_start_after
    } while (marker)
    return results
  }
  async function save({ rev, ...value }) {
    const key = keyOf(value)
    const payload = encode(value)
    await register(payload)
    const result = await call('put', objects, {
      key,
      obj_id: payload.obj_id,
      ...(rev ? { if_version: rev.version } : { if_none_match: '*' }),
    })
    return get(key, { version: result.version, obj_id: payload.obj_id })
  }
  return {
    save,
    plans: () => list('daily/plans/'),
    plan: (p) => get(planKey(p)),
    runs: async (p) => (await list('daily/runs/' + p.id + '/')).sort((a, b) => b.day.localeCompare(a.day)),
    source: (p) => read(p.source, { obj_id: p.work }, 'works/' + p.work),
    async entry(id) {
      const current = await known(objects, 'entries/' + id)
      return current ? read(id, current) : null
    },
  }
}
