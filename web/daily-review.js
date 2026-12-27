import { decisionText } from './serial.js'
import { $, esc } from './view.js'
import { diagnosticText, modelTimeout, timed } from './aicc.js'
import { icon } from './icons.js'
import { dimensions } from './catalog.js'
import { generate } from './recipe.js'
import { describe, stages, withSkill } from './preferences.js'
import { breakdown, usageLabel } from './usage.js'
import {
  audiences,
  canChangeModel,
  canRetry,
  localTime,
  meteredCalls,
  retryRun,
  runPlan,
  shareAudience,
  steps,
  timeline,
} from './daily.js'

const noticeLabel = {
  pending: '失败通知待发送',
  sent: '已发送失败通知',
  disabled: '通知已关闭',
  failed: '失败通知未送达',
}
export const noticeStatus = (r) =>
  r.state === 'failed'
    ? noticeLabel[r.timeline?.at(-1)?.notice] || ''
    : r.delivery === 'sent'
    ? r.ballot ? '已发出剧情选择' : '已通知'
    : r.delivery === 'expired'
    ? '本章互动已结束'
    : r.delivery === 'disabled'
    ? '通知已关闭'
    : ''
export const retryTitle = (r) =>
  r.step === 'notify'
    ? '重试通知'
    : r.step === 'render' && !canChangeModel(r)
    ? '取回图片'
    : '重试' + steps[r.step]

function elapsed(ms) {
  const sec = Math.max(0, ms) / 1000
  if (sec < 1) return Math.round(sec * 1000) + ' 毫秒'
  if (sec < 60) return Number(sec.toFixed(1)) + ' 秒'
  return Math.floor(sec / 60) + ' 分 ' + Math.floor(sec % 60) + ' 秒'
}

export function errorTitle(r) {
  const d = r.timeline?.at(-1)?.diagnostic
  if (modelTimeout(d)) return '模型服务请求超时'
  return r.error || ''
}

export function outputs(p, r, recipe) {
  p = runPlan(p, r)
  const list = []
  const add = (label, text) => {
    if (typeof text === 'string' && text.trim()) list.push({ label, text })
  }
  if (r.episode) {
    const e = r.episode
    add('连载正文', '第 ' + e.number + ' 章 · ' + e.title + '\n' + e.body)
    add('剧情走向', decisionText(r.context))
    add('角色设定', e.cast)
    add('剧情记忆', e.memory)
    add('下一章备选', e.options.join('\n'))
  }
  if (r.pickInstruction) add('选诗指令', withSkill(r.pickInstruction, p.choices.pick?.skill))
  if (r.poem) {
    add('全诗', r.caption)
    add('选诗理由', r.poem.reason)
    add('出处 · AI 提供，未经核验', r.poem.url)
  }
  add('生图提示词', r.image.prompt || r.image.positive)
  if (r.image.prompt && r.image.positive !== r.image.prompt) add('不含 Skill 的提示词', r.image.positive)
  if (r.image.prompt) add('负面提示词', r.negative || (recipe && generate(recipe, 'negative')))
  if (r.fields) {
    add(
      '衍生配方',
      [
        r.insight,
        ...Object.keys(dimensions).filter((k) => k !== 'motion').map((k) => {
          const field = r.fields[k]
          const text = field?.zh || field?.en
          return text ? dimensions[k] + (p.locks.includes(k) ? '（锁定）' : '') + '\n' + text : ''
        }),
      ].filter(Boolean).join('\n\n'),
    )
    add('配方 JSON', JSON.stringify({ fields: r.fields, insight: r.insight || '' }, null, 2))
  }
  if (r.instruction) add(p.poetry ? '解诗指令' : '衍生指令', withSkill(r.instruction, p.choices.vary.skill))
  if (r.archive) add('我的文件 · 原图路径', 'Apps/Flux/assets/' + r.archive)
  if (r.card?.archive) add('我的文件 · 诗卡路径', 'Apps/Flux/assets/' + r.card.archive)
  if (p.poetry) return list
  add('文案指令', r.captionInstruction)
  for (const [i, line] of (r.captions ?? (r.caption ? [r.caption] : [])).entries()) {
    add(i === 0 ? '作品文案' : '候选文案 ' + (i + 1), line)
  }
  return list
}

function trace(p, r, events) {
  const clock = new Intl.DateTimeFormat('zh-CN', {
    timeZone: r.config?.zone ?? p.zone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  const stateText = { done: '完成', failed: '失败', running: '执行中', interrupted: '未记录结束时间' }
  const times = (a, b) =>
    a == null
      ? '旧记录未保存分步时间'
      : clock.format(a) + (b == null ? '' : ' – ' + clock.format(b) + ' · ' + elapsed(b - a))
  const records = events.map((e) => {
    const call = e.state === 'running' ? r.calls[e.step] : e.call
    const currentImage = e.step === 'render' &&
      (e.state === 'running' || (call?.taskId && call.taskId === r.image.taskId))
    const selected = call?.selected || (currentImage && r.image.selected)
    const model = call?.actual ? '实际模型 · ' + call.actual : selected ? '预选模型 · ' + selected : ''
    const item = [
      [times(e.start, e.end), model].filter(Boolean).join('\n'),
      call ? [usageLabel([call.usage]), breakdown(call.usage)].filter(Boolean).join(' · ') : '',
      e.step === 'publish' && e.state === 'done' && r.publication
        ? audiences[r.config.audience] + ' · 动态 ' + r.publication.entry
        : '',
      call?.taskId ? '任务 ID ' + call.taskId : '',
      e.error,
      diagnosticText(e.diagnostic),
      e.notice ? noticeLabel[e.notice] + (e.noticeStart ? ' · ' + times(e.noticeStart, e.noticeEnd) : '') : '',
    ].filter(Boolean)
    const title = steps[e.step] + ' · ' + stateText[e.state]
    return { title, item, state: e.state }
  })
  const usages = meteredCalls(r).map((c) => c.usage)
  const summary = [
    r.config?.zone ?? p.zone,
    r.day,
    '创建于 ' + clock.format(r.created),
    '最后更新 ' + clock.format(r.updated),
    usages.length ? usageLabel(usages) : '',
  ].filter(Boolean).join(' · ')
  const timeout = events.some((e) => /timed out after/i.test(e.diagnostic?.message || ''))
  const note = timeout
    ? '服务报错中的超时值可能是配置上限。步骤耗时由 Flux 记录，旧记录缺失的时间无法补算。'
    : ''
  return {
    summary,
    records,
    note,
    text: [summary, ...records.map(({ title, item }) => [title, ...item].join('\n')), note].filter(Boolean)
      .join('\n\n'),
  }
}

export function dailyReview({ p, r, view, store, os, copy, onSave, onClose }) {
  const dialog = $('#daily-edit')
  const pending = () =>
    r.state === 'queued' || r.state === 'running' || r.timeline?.at(-1)?.notice === 'pending'
  const watch = pending()
  let events, error, switchable, pane = view, timer, refreshing = false
  let saving = false, recipe, stage = r.paintStage, chosen = '', fetching = false
  const body = document.createElement('div')
  body.className = 'dl-review'
  dialog.replaceChildren(body)
  const get = (s) => body.querySelector(s)
  body.innerHTML = `<div class="line modal-head">
    <div><h2 id="daily-title">${esc(p.name)}</h2><div class="sub">${r.day} · ${
    esc(r.config?.zone ?? p.zone)
  }</div></div>
    <button class="icon" aria-label="关闭">${icon('x')}</button></div>
    <div data-banner></div>
    <div class="dl-watch" hidden><span role="status"></span>
      <button class="btn small" data-check>${icon('roll')}刷新</button></div>
    <div class="dl-panes"></div>
    <div class="dl-view"></div><p class="dl-feedback" role="status"></p>`
  const panel = get('.dl-view')
  const feedback = get('.dl-feedback')
  const close = get('.icon')
  const live = () => body.isConnected && dialog.open
  close.onclick = () => dialog.close()
  dialog.oncancel = (e) => {
    if (saving) e.preventDefault()
  }
  const listeners = new AbortController()
  dialog.addEventListener('close', () => {
    clearTimeout(timer)
    listeners.abort()
    body.remove()
    if (watch) onClose()
  }, { once: true })
  dialog.showModal()
  dialog.scrollTop = 0
  async function put(text, button) {
    feedback.classList.remove('ok')
    feedback.textContent = ''
    try {
      await copy(text, dialog)
      if (!button.isConnected) return
      feedback.classList.add('ok')
      feedback.textContent = '已复制到剪贴板'
    } catch (e) {
      if (button.isConnected) feedback.textContent = e.message
    }
  }
  function renderOutputs() {
    const parts = outputs(p, r, recipe)
    const ref = stage === 'remix'
    if (!get('[data-part]')) {
      panel.innerHTML =
        `<div class="dl-field-row"><label class="stack"><select data-part aria-label="选择中间结果"></select></label>
        <button class="btn small" data-copy-part>${icon('copy')}复制</button></div>
        <textarea class="dl-text" readonly rows="8" aria-label="中间结果内容" spellcheck="false"></textarea>
        <p class="sub" data-help></p>`
    }
    const select = get('[data-part]')
    const selected = select.value
    select.replaceChildren(...parts.map(({ label }) => new Option(label, label, false, label === selected)))
    const area = get('textarea')
    const fill = () => {
      const part = parts[select.selectedIndex]
      if (area.value !== part.text) {
        area.value = part.text
        area.scrollTop = 0
      }
      feedback.textContent = ''
      get('[data-help]').textContent = [
        r.aspect || recipe?.aspect,
        ref ? '交给外部模型时，请同时附上原配方的参考图。' : '',
        /指令|生图提示词/.test(part.label) ? '复制前请确认内容，指令中可能包含 Skill 正文。' : '',
      ].filter(Boolean).join(' · ')
    }
    select.onchange = fill
    fill()
    const button = get('[data-copy-part]')
    button.onclick = () => put(area.value, button)
  }
  function renderTrace() {
    const prior = get('.dl-trace')
    const keep = prior && prior.scrollTop + prior.clientHeight < prior.scrollHeight - 12
    const t = trace(p, r, events)
    panel.innerHTML = `<div class="dl-field-row"><span class="sub">${esc(t.summary)}</span>
      <button class="btn small" data-copy-trace>${icon('copy')}复制详情</button></div>
      <ol class="dl-trace">${
      t.records.map(({ title, item, state }) =>
        `<li class="${state}">
      <strong>${esc(title)}</strong>${item.map((line) => `<p>${esc(line)}</p>`).join('')}</li>`
      ).join('') || '<li>等待后台开始执行</li>'
    }</ol>
      ${t.note ? '<p class="sub">' + esc(t.note) + '</p>' : ''}`
    const log = get('.dl-trace')
    if (keep) log.scrollTop = prior.scrollTop
    else if (error || watch) log.scrollTop = log.scrollHeight
    const button = get('[data-copy-trace]')
    button.onclick = () => put(t.text, button)
    const failure = events.findLast((e) => e.state === 'failed' && e.call?.taskId && !e.diagnostic)
    if (!fetching && failure && os.failureDetails) {
      fetching = true
      os.failureDetails(failure.call.taskId).then((info) => {
        if (!info || !live() || !events.includes(failure)) return
        failure.diagnostic = info
        if (error && failure === events.at(-1)) {
          get('[data-error]').textContent = errorTitle({ ...r, timeline: events })
        }
        if (pane === 'trace') renderTrace()
      }).catch(() => {})
    }
  }
  async function renderRetry() {
    const model = canChangeModel(r)
    const previous = r.calls.render?.actual || r.calls.render?.selected || r.image.override
    const note = model
      ? '保留已完成的衍生结果，重新提交一张图片。仅影响本次重试，不修改计划或全局设置。'
      : r.step === 'publish'
      ? shareAudience(p, r)
        ? '原图与文案已保存，沿用发布编号重试，不再调用 AI。'
        : '自动发布已关闭或可见范围已变化。此操作仅完成记录，不再提交发布。'
      : r.step === 'notify'
      ? '只重发作品通知，不调用 AI。'
      : r.step === 'typeset'
      ? '已有原画和全诗，继续排版诗卡，不再调用 AI。'
      : r.step === 'caption'
      ? '原图已保存，只补写文案，完成后按计划通知。'
      : r.image.sent
      ? '先取回已有图片，不会重新提交生图请求。'
      : '从未完成的步骤继续，保留已完成的结果。'
    const audience = shareAudience(p, r)
    const publish = audience && !r.publication && r.step !== 'publish'
      ? ' 完成后将自动发布到 HomeStation（' + audiences[audience] + '）。'
      : ''
    panel.innerHTML = `<p class="dl-retry-note">${note}${publish}</p>
      ${
      model
        ? `<div class="dl-original">
        ${previous ? '<p>上次模型 · ' + esc(previous) + '</p>' : ''}
        <p>计划设置 · ${esc(describe(runPlan(p, r).choices.paint))}</p></div>`
        : ''
    }
      ${
      switchable
        ? `<label class="stack"><span data-stage>本次生图模型</span>
          <select aria-label="本次生图模型" data-model><option value="">沿用计划设置</option></select></label>
          <div class="dl-model-hint"><span role="status"></span><button class="icon" aria-label="刷新可用模型">${
          icon('roll')
        }</button></div>`
        : model
        ? '<p class="sub">计划仅允许本地模型，将继续使用原策略。</p>'
        : ''
    }
      ${!['notify', 'typeset', 'publish'].includes(r.step) ? '<p class="sub">后续 AI 调用可能计费。确认前请核对模型和任务状态。</p>' : ''}
      <button class="btn primary" data-confirm-retry>${icon('roll')}确认${retryTitle(r)}</button>`
    const submit = get('[data-confirm-retry]')
    const picker = get('[data-model]')
    const reload = get('.dl-model-hint button')
    submit.onclick = async () => {
      if (saving) return
      saving = close.disabled = submit.disabled = true
      if (reload) reload.disabled = picker.disabled = true
      const tabs = body.querySelectorAll('[data-pane]')
      for (const b of tabs) b.disabled = true
      feedback.textContent = '正在提交到 OOD…'
      try {
        const current = await store.plan(p)
        if (!current || current.rev.obj_id !== p.rev.obj_id || !canRetry(current, r, localTime(p.zone).day)) {
          throw Error('计划状态已变化或创作日已结束，请关闭后刷新')
        }
        const next = retryRun(r, Date.now(), picker?.value || '')
        await store.save({ ...next, timeline: events })
        dialog.close()
        onSave()
      } catch (e) {
        feedback.textContent = e.code === 'precondition_failed'
          ? '另一台设备已更新此记录，请关闭后刷新。'
          : e.message || '提交失败，请稍后重试'
      } finally {
        saving = close.disabled = submit.disabled = false
        if (reload) reload.disabled = picker.disabled = false
        for (const b of tabs) b.disabled = false
      }
    }
    if (!picker) return
    const hint = get('.dl-model-hint span')
    const load = async () => {
      submit.disabled = reload.disabled = picker.disabled = true
      hint.textContent = '正在读取 AI 中心的可用模型…'
      picker.options.length = 1
      try {
        if (!stage) {
          const row = await store.source(p)
          recipe = row.recipe
          stage = row.photo || recipe?.ref ? 'remix' : 'render'
        }
        if (!picker.isConnected) return
        get('[data-stage]').textContent = '本次模型 · ' + stages[stage].title
        const families = await os.catalog(stage, 'model')
        if (!live() || !picker.isConnected) return
        for (const f of families) for (const v of f.variants) picker.add(new Option(v.id, v.id))
        if ([...picker.options].some((o) => o.value === chosen)) picker.value = chosen
        picker.onchange = () => {
          chosen = picker.value
          hint.textContent = chosen
            ? '仅本次使用指定模型，替代计划路由并保留 Skill。'
            : '只列出此步骤可用的模型。'
        }
        picker.onchange()
        if (picker.options.length === 1) hint.textContent = '没有其他可用模型，可沿用计划或刷新列表。'
      } catch {
        hint.textContent = '读取模型失败。可沿用计划设置，或刷新列表。'
      } finally {
        if (!saving) submit.disabled = reload.disabled = picker.disabled = false
      }
    }
    reload.onclick = load
    await load()
  }
  function renderRecord() {
    events = structuredClone(timeline(r))
    error = r.state === 'failed'
    stage = r.paintStage || stage
    switchable = canChangeModel(r) && !runPlan(p, r).choices.paint.policy.local_only
    get('[data-banner]').innerHTML = error
      ? `<div class="dl-problem"><strong>${steps[r.step]}失败</strong><span data-error>${
        esc(errorTitle(r))
      }</span>
        <small>${r.work ? '原图已保存。' : r.fields ? '衍生配方已保留。' : ''}${noticeStatus(r)}</small></div>`
      : ''
    const panes = { trace: '执行详情' }
    if (outputs(p, r).length) panes.outputs = '中间结果'
    if (canRetry(p, r, localTime(p.zone).day)) panes.retry = retryTitle(r)
    if (!Object.hasOwn(panes, pane)) pane = 'trace'
    get('.dl-panes').innerHTML = Object.entries(panes).map(([id, label]) =>
      `<button data-pane="${id}">${label}</button>`
    ).join('')
    show()
  }
  function show() {
    feedback.classList.remove('ok')
    feedback.textContent = ''
    for (const b of body.querySelectorAll('[data-pane]')) {
      b.setAttribute('aria-pressed', String(pane === b.dataset.pane))
      b.onclick = () => {
        if (!saving) {
          pane = b.dataset.pane
          show()
        }
      }
    }
    if (pane === 'outputs') renderOutputs()
    else if (pane === 'trace') renderTrace()
    else void renderRetry()
    dialog.scrollTop = 0
  }
  const status = get('.dl-watch')
  const check = get('[data-check]')
  const note = get('.dl-watch span')
  function progress(stale = false) {
    status.hidden = !watch || (error && !pending())
    status.classList.toggle('stale', stale)
    status.classList.toggle('complete', r.state === 'done')
    check.hidden = !pending()
    const current = events.at(-1)
    const label = r.state === 'queued' ? '等待后台执行' : error ? '正在投递失败通知' : steps[r.step]
    const duration = current?.state === 'running' && current.start
      ? ' · 已用 ' + elapsed(Date.now() - current.start)
      : ''
    note.textContent = stale
      ? '暂时无法连接 OOD，显示上次状态。正在自动重连。'
      : r.state === 'done'
      ? '已保存到我的系列' + (noticeStatus(r) ? ' · ' + noticeStatus(r) : '')
      : label + duration + ' · 自动更新中'
  }
  async function update() {
    if (!live() || refreshing || saving || document.hidden || !pending()) return
    clearTimeout(timer)
    refreshing = check.disabled = true
    try {
      const latest = await timed(store.run(r), 12000)
      if (!latest || latest.id !== r.id) throw Error('执行记录不可用')
      if (latest.rev.version > r.rev.version) {
        const plan = await timed(store.plan(p), 12000)
        if (!live() || saving) return
        if (!plan) throw Error('计划不可用')
        p = plan
        r = latest
        renderRecord()
      }
      progress()
    } catch {
      if (live()) progress(true)
    } finally {
      refreshing = check.disabled = false
      if (live() && !document.hidden && pending()) timer = setTimeout(update, 5000)
    }
  }
  renderRecord()
  if (watch) {
    progress()
    check.onclick = update
    for (const event of ['focus', 'online']) {
      window.addEventListener(event, update, { signal: listeners.signal })
    }
    document.addEventListener('visibilitychange', update, { signal: listeners.signal })
    void update()
  }
  if (!stage && pane !== 'retry') {
    store.source(p).then((row) => {
      if (!live() || !row?.recipe) return
      recipe = row.recipe
      stage = recipe.ref ? 'remix' : 'render'
      if (pane === 'outputs') renderOutputs()
    }).catch(() => {})
  }
}
