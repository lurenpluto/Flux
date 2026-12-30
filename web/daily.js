import { checkPoemRun, checkPoetry, dailyRecipe } from './daily-poem.js'
import { isScene, sceneFields } from './scenes.js'
import { poems } from './poems.js'
import { checkSerialRun, lastEpisode, routes } from './serial.js'
import { levels } from './catalog.js'
import { voices } from './caption.js'
import { keys, visible } from './recipe.js'
import { initial, validateChoice } from './preferences.js'

const uuid = (s) => typeof s === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s)

export function dailyTarget(search) {
  const ids = new URLSearchParams(search).getAll('daily')
  return ids.length === 1 && uuid(ids[0]) ? ids[0] : null
}

const work = (s) => typeof s === 'string' && /^jobj:[0-9a-f]{64}$/.test(s)
const date = (s) =>
  typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s)
const states = ['queued', 'running', 'failed', 'done']
export const steps = {
  source: '读取配方',
  pick: '选取诗词',
  interpret: '解诗入画',
  vary: '创意衍生',
  render: '生成图片',
  save: '保存到系列',
  typeset: '题字与钤印',
  caption: '撰写文案',
  publish: '发布到 HomeStation',
  notify: '发送通知',
  done: '已完成',
}
export const audiences = { manual: '手动分享', friends: '好友可见', followers: '关注者可见', public: '公开' }
const isPlan = (p) => ['flux.plan.v1', 'flux.plan.v2', 'flux.plan.v3', 'flux.plan.v4', 'flux.plan.v5'].includes(p?.schema)
const poetryPlan = (p) => p.schema === 'flux.plan.v4' || p.schema === 'flux.plan.v5'
const snapshotRun = (r) => ['flux.run.v3', 'flux.run.v4', 'flux.run.v5', 'flux.run.v6'].includes(r.schema)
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
    !isPlan(p) || !uuid(p.id) || !(poetryPlan(p) ? isScene(p.source) : uuid(p.source)) || !work(p.work) ||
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
  if (poetryPlan(p)) checkPoetry(p)
  else if (p.poetry) throw Error('计划版本与诗画设置不匹配')
  if (p.schema === 'flux.plan.v3') {
    if (
      !uuid(p.serial?.id) || typeof p.serial.cast !== 'string' || p.serial.cast.length > 600 ||
      !p.theme.trim() || p.locks.includes('story')
    ) throw Error('连载需要故事起点，且剧情不能锁定')
  } else if (p.serial) throw Error('计划版本与连载设定不匹配')
  if (p.schema !== 'flux.plan.v1') {
    if (
      typeof p.audience !== 'string' || typeof p.captionNotes !== 'string' || p.captionNotes.length > 240 ||
      !Object.hasOwn(audiences, p.audience) ||
      (p.audience === 'manual' ? p.grant !== undefined : !p.poetry && p.caption === 'off' || !uuid(p.grant))
    ) {
      throw Error('请检查文案要点和自动分享的可见范围')
    }
    if (
      p.legacy && (p.legacy.schema !== 'flux.plan.v1' || p.legacy.id !== p.id ||
        p.legacy.work !== p.work || p.legacy.source !== p.source)
    ) throw Error('原计划版本不一致')
    if (p.legacy) planKey(p.legacy)
  }
  localTime(p.zone)
  for (const k of ['vary', 'paint', 'caption']) validateChoice(p.choices?.[k])
  return (p.poetry ? 'daily/poetry/plans/' : 'daily/plans/') + p.id
}

function snapshot({ rev, legacy, ...plan }) {
  return structuredClone(plan)
}

export function resumeRun(p, r) {
  if (snapshotRun(r)) return
  r.timeline = timeline(r)
  r.schema = 'flux.run.v3'
  r.config = snapshot(p.legacy ?? p)
  if (r.config.serial) {
    delete r.config.serial
    r.config.schema = 'flux.plan.v2'
  }
  delete r.config.grant
  if (r.config.schema === 'flux.plan.v2') r.config.audience = 'manual'
}

export function runPlan(p, r) {
  const original = snapshotRun(r) ? r.config : p.legacy ?? p
  const { choices, locks, level, theme, caption, voice } = original
  return {
    ...p,
    choices,
    locks,
    level,
    theme,
    caption,
    voice,
    serial: original.serial,
    poetry: original.poetry,
    captionNotes: original.captionNotes ?? '',
  }
}

export function shareAudience(p, r) {
  const config = snapshotRun(r) && r.config
  if (
    p.schema !== 'flux.plan.v1' && config && config.schema !== 'flux.plan.v1' && p.grant &&
    p.grant === config.grant && p.audience === config.audience
  ) return p.audience
}

function samePoetry(a, b) {
  const sorted = (_, v) => v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v
  const settings = (v) => JSON.stringify({ seasonal: true, ...v }, sorted)
  return settings(a) === settings(b)
}

export function createPlan(row, values, preference, now = Date.now(), current) {
  const poetry = values.poetry
  if (poetry) {
    if (row?.kind !== 'scene' || row.deleted || row.pending || !row.rev) throw Error('请选择已同步到 OOD 的诗画场景')
  } else if (row?.kind !== 'series' || row.deleted || row.pending || !row.rev || row.recipe.format !== 'image') {
    throw Error('请选择已同步到 OOD 的图片配方或作品')
  }
  if (current) {
    planKey(current)
    if (
      current.status === 'ended' || current.source !== row.id || current.work !== row.rev.obj_id ||
      current.name !== values.name.trim()
    ) throw Error('无法修改已结束的计划、目标系列或原配方版本')
  }
  const audience = values.audience ?? 'manual'
  const plan = {
    ...values,
    audience,
    captionNotes: (values.captionNotes ?? '').trim(),
    name: values.name.trim(),
    theme: values.theme.trim(),
    schema: poetry ? 'flux.plan.v5' : values.serial ? 'flux.plan.v3' : 'flux.plan.v2',
    id: crypto.randomUUID(),
    status: 'active',
    since: now,
    source: row.id,
    work: row.rev.obj_id,
    choices: structuredClone({
      ...(poetry && poetry.selection !== 'rotate' ? { pick: preference(poetry.selection) } : {}),
      vary: preference(poetry ? 'idea' : 'vary'),
      paint: preference((poetry ? row.photo : row.recipe.ref) ? 'remix' : 'render'),
      caption: poetry ? initial() : preference(['image', 'both'].includes(values.caption) ? 'captionVision' : 'caption'),
    }),
  }
  if (poetry) {
    plan.poetry = { seasonal: true, ...poetry, scene: row.name, reference: !!row.photo }
    plan.level = row.template.level
    plan.locks = ['story', ...sceneFields.filter((k) => row.template.rules[k].mode !== 'free')]
    plan.voice = Object.keys(voices)[0]
    plan.caption = 'off'
    plan.captionNotes = ''
    dailyRecipe(row, plan, poems[0], plan.id)
  }
  if (values.serial) {
    plan.serial = { id: current?.serial?.id ?? crypto.randomUUID(), cast: values.serial.cast.trim() }
  } else delete plan.serial
  if (audience !== 'manual') {
    plan.grant = current?.audience === audience &&
        !!current.serial === !!plan.serial &&
        (!poetry || samePoetry(current.poetry, plan.poetry) && current.theme === plan.theme) &&
        current.grant || crypto.randomUUID()
  } else delete plan.grant
  if (current) {
    plan.id = current.id
    plan.rev = current.rev
    plan.status = current.status
    if (current.reason) plan.reason = current.reason
    if (current.schema === 'flux.plan.v1') plan.legacy = snapshot(current)
    else if (current.legacy) plan.legacy = current.legacy
    if (
      current.time === plan.time && current.zone === plan.zone && current.days.length === plan.days.length &&
      current.days.every((d) => plan.days.includes(d))
    ) plan.since = current.since
  }
  planKey(plan)
  if (plan.end && plan.end < localTime(plan.zone, now).day) throw Error('结束日期已过')
  if (!poetry && visible(row.recipe).every((k) => plan.locks.includes(k))) throw Error('至少保留一个可变化的配方字段')
  return plan
}

export function runKey(r) {
  if (
    !['flux.run.v1', 'flux.run.v2', 'flux.run.v3', 'flux.run.v4', 'flux.run.v5', 'flux.run.v6'].includes(r?.schema) || !uuid(r.plan) ||
    !uuid(r.id) ||
    !date(r.day) ||
    !states.includes(r.state) || typeof r.step !== 'string' || !Object.hasOwn(steps, r.step) ||
    !work(r.source) ||
    !uuid(r.image?.id) || !uuid(r.image.key) || !uuid(r.varyKey) || !uuid(r.captionKey) ||
    !r.calls || typeof r.calls !== 'object' || Array.isArray(r.calls) ||
    Object.entries(r.calls).some(([k, c]) =>
      !['vary', 'render', 'caption', 'interpret', 'pick'].includes(k) || !c || typeof c !== 'object'
    ) ||
    typeof r.image.sent !== 'boolean' || (r.caption != null && typeof r.caption !== 'string') ||
    (r.work && !work(r.work)) || !Number.isSafeInteger(r.updated)
  ) throw Error('创作记录无法识别')
  checkSerialRun(r)
  checkPoemRun(r, uuid, work)
  if (snapshotRun(r)) {
    planKey(r.config)
    if (
      (r.archive !== undefined && (typeof r.archive !== 'string' || !r.archive.startsWith('Pictures/'))) ||
      (r.archiveError !== undefined && typeof r.archiveError !== 'boolean') ||
      (r.publishSkipped !== undefined && typeof r.publishSkipped !== 'boolean')
    ) throw Error('无法识别创作结果')
    if (r.config.id !== r.plan || r.config.work !== r.source) throw Error('执行时的计划版本不一致')
    if (
      r.publication && (!shareAudience(r.config, r) || r.publication.key !== 'flux-' + r.id ||
        typeof r.publication.entry !== 'string' || !r.publication.entry)
    ) throw Error('无法识别发布回执')
  }
  if (!snapshotRun(r) && r.publication) throw Error('旧版记录不支持自动发布')
  if (r.schema !== 'flux.run.v1') {
    if (
      !Array.isArray(r.timeline) || r.timeline.some((item) =>
        !item || !Object.hasOwn(steps, item.step) ||
        !['running', 'done', 'failed', 'interrupted'].includes(item.state) ||
        (item.start != null && !Number.isSafeInteger(item.start)) ||
        (item.end != null && !Number.isSafeInteger(item.end))
      )
    ) throw Error('无法识别创作时间记录')
    if (r.image.override !== undefined) validateChoice({ mode: 'model', policy: {}, model: r.image.override })
    if (r.paintStage !== undefined && !['render', 'remix'].includes(r.paintStage)) {
      throw Error('无法识别生图方式')
    }
  }
  return (r.config?.poetry ? 'daily/poetry/runs/' : 'daily/runs/') + r.plan + '/' + r.day
}

export function newRun(p, day, now = Date.now()) {
  return {
    schema: p.poetry ? (p.schema === 'flux.plan.v5' ? 'flux.run.v6' : 'flux.run.v5') : p.serial ? 'flux.run.v4' : 'flux.run.v3',
    ...(p.poetry ? { pickKey: crypto.randomUUID(), ...(p.poetry.card ? { card: { id: crypto.randomUUID() } } : {}) } : {}),
    config: snapshot(p),
    timeline: [],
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

export function nextChapterTime(p, runs, day) {
  for (let offset = 1; offset <= 40; offset++) {
    const date = new Date(Date.parse(day) + offset * 86400000)
    const key = date.toISOString().slice(0, 10)
    if (p.end && key > p.end) break
    if (!p.days.includes(date.getUTCDay()) || atLimit(p, runs, key)) continue
    const wall = Date.parse(key + 'T' + p.time + ':00Z')
    for (const probe of [wall - 86400000, wall + 86400000]) {
      const local = localTime(p.zone, probe)
      const utc = probe + wall - Date.parse(local.day + 'T' + local.time + ':00Z')
      const actual = localTime(p.zone, utc)
      if (actual.day === key && actual.time === p.time) return utc
    }
    let low = date.getTime() / 60000 - 1440
    let high = low + 4320
    while (low < high) {
      const mid = Math.floor((low + high) / 2)
      const local = localTime(p.zone, mid * 60000)
      if (local.day + local.time < key + p.time) low = mid + 1
      else high = mid
    }
    return low * 60000
  }
}

export function canPick(p, r, runs, day) {
  return p.status === 'active' && (!p.end || p.end >= day) &&
    lastEpisode(p, runs)?.id === r.id && ['done', 'failed'].includes(r.state) &&
    !runs.some((later) =>
      later.day > r.day && later.config?.serial?.id === p.serial.id &&
      (later.context || later.state === 'queued' || later.state === 'running')
    ) &&
    !!nextChapterTime(p, runs, r.day)
}

export async function pickRoute(store, p, r, value, now = Date.now()) {
  const live = await store.plan(p)
  const runs = await store.runs(p)
  const head = runs.find((row) => row.id === r.id)
  if (
    live?.rev.obj_id !== p.rev.obj_id || head?.rev.obj_id !== r.rev.obj_id ||
    !routes.includes(value) || !canPick(live, head, runs, localTime(live.zone, now).day)
  ) {
    throw Error('这一章已更新或下一章已开始，请刷新查看')
  }
  return store.save({ ...head, pick: value, updated: now })
}

export function canRetry(p, r, day) {
  if (r.state !== 'failed' || p.status !== 'active') return false
  if (r.work || r.image.sent && !r.terminal) return true
  return r.day === day && (!p.end || day <= p.end)
}

export function timeline(r) {
  if (r.schema !== 'flux.run.v1') return r.timeline
  const log = Object.keys(steps).filter((step) => r.calls[step] || (step === r.step && r.state === 'failed'))
  return log.map((step) => {
    const item = { step, state: step === r.step ? r.state === 'failed' ? 'failed' : 'interrupted' : 'done' }
    if (r.calls[step]) item.call = r.calls[step]
    if (item.state === 'failed') item.error = r.error || '任务未完成'
    return item
  })
}

export function meteredCalls(r) {
  const calls = new Map()
  for (const event of timeline(r)) {
    const call = event.state === 'running' ? r.calls[event.step] : event.call
    if (call) calls.set(call.taskId || event, call)
  }
  return [...calls.values()]
}

export function canChangeModel(r) {
  return r.state === 'failed' && r.step === 'render' && !r.work && !r.image.output &&
    (!r.image.sent || r.terminal === true)
}

export function paintChoice(p, r) {
  const original = p.choices.paint
  if (!r.image.override) return original
  if (original.policy.local_only) throw Error('计划仅允许本地模型，不能直接指定其他模型')
  return validateChoice({
    mode: 'model',
    model: r.image.override,
    policy: {},
    ...(original.skill ? { skill: original.skill } : {}),
  })
}

export function retryRun(r, now = Date.now(), model = '') {
  if (r.state !== 'failed') throw Error('该记录已不需要重试')
  const issue = {
    ...r,
    schema: r.schema === 'flux.run.v1' ? 'flux.run.v2' : r.schema,
    timeline: timeline(r),
    calls: { ...r.calls },
    state: 'queued',
    updated: now,
    error: '',
  }
  if (model && !canChangeModel(r)) throw Error('已有生图请求尚未确认，不能切换模型')
  if (r.terminal && ['vary', 'caption', 'pick', 'interpret'].includes(r.step)) {
    issue[r.step === 'interpret' ? 'varyKey' : r.step + 'Key'] = crypto.randomUUID()
    delete issue.calls[r.step]
  }
  if (canChangeModel(r)) {
    const { id, positive, prompt } = r.image
    issue.image = {
      id,
      key: crypto.randomUUID(),
      sent: false,
      ...(model ? { override: model } : {}),
      ...(positive ? { positive } : {}),
      ...(prompt ? { prompt } : {}),
    }
    delete issue.calls.render
  }
  delete issue.terminal
  runKey(issue)
  return issue
}

export function dailyStore({ known, call, encode, register, objects, read }) {
  const cache = new Map()
  const keyOf = (v) => isPlan(v) ? planKey(v) : runKey(v)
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
  const maxReaders = 4
  const waiting = []
  let readers = 0
  async function listed(item) {
    if (readers < maxReaders) readers++
    else await new Promise((resolve) => waiting.push(resolve))
    try {
      return await get(item.key, item)
    } finally {
      if (waiting.length) waiting.shift()()
      else readers--
    }
  }
  async function list(prefix) {
    const results = []
    let marker
    do {
      const page = await call('listObjects', objects, { prefix, limit: 100, start_after: marker })
      for (let i = 0; i < page.items.length; i += maxReaders) {
        results.push(...await Promise.all(page.items.slice(i, i + maxReaders).map(listed)))
      }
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
    plans: async () => (await Promise.all([list('daily/plans/'), list('daily/poetry/plans/')])).flat(),
    plan: (p) => get(planKey(p)),
    run: (r) => get(runKey(r)),
    runs: async (p) => (await list((p.poetry ? 'daily/poetry/runs/' : 'daily/runs/') + p.id + '/')).sort((a, b) => b.day.localeCompare(a.day)),
    source: (p) => read(p.source, { obj_id: p.work }, (p.poetry ? 'scene-versions/' : 'works/') + p.work),
    async entry(id, card = false) {
      const current = await known(objects, (card ? 'cards/' : 'entries/') + id)
      return current ? read(id, { ...current, card }) : null
    },
  }
}
