import { dailyReview, errorTitle, noticeStatus, retryTitle } from './daily-review.js'
import { usageLabel } from './usage.js'
import { atLimit, canRetry, createPlan, localTime, meteredCalls, newRun, steps, weekdays } from './daily.js'
import { $, button, esc } from './view.js'
import { icon } from './icons.js'
import { dimensions, levels, variationDirections } from './catalog.js'
import { label, source, visible } from './recipe.js'
import { voices } from './caption.js'
import { describe, stages } from './preferences.js'

function nextDay(p, runs, now = Date.now()) {
  const { day, time } = localTime(p.zone, now)
  const first = localTime(p.zone, p.since)
  for (let i = 0; i < 41; i++) {
    const date = new Date(Date.parse(day) + i * 86400000)
    const key = date.toISOString().slice(0, 10)
    if (p.end && key > p.end) break
    if (!p.days.includes(date.getUTCDay()) || atLimit(p, runs, key)) continue
    if (i === 0 && (runs.some((r) => r.day === day) || day === first.day && p.time < first.time)) continue
    return (i === 0
      ? time >= p.time ? '等待后台执行' : '今天 ' + p.time
      : (i === 1 ? '明天' : key.slice(5)) + ' ' + p.time)
  }
  return ''
}

function editor({ rows, row, store, preference, created, settings }) {
  const dialog = $('#daily-edit')
  if (!rows.length) throw Error('请先把一份图片配方或图片作品同步到「我的系列」')
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai'
  const zones = [...new Set([zone, 'Asia/Shanghai', 'UTC', ...(Intl.supportedValuesOf?.('timeZone') ?? [])])]
  const options = (pairs) =>
    pairs.map(([key, name]) => `<option value="${esc(key)}">${esc(name)}</option>`).join('')
  dialog.innerHTML = `<form id="daily-form">
    <div class="line modal-head"><h2 id="daily-title">新建创作计划</h2>
      <button class="icon" type="button" aria-label="关闭">${icon('x')}</button></div>
    <div class="dl-source"><div id="dl-preview"></div><label>从我的系列选择
      <select name="source">${
    options(
      rows.map(
        (r) => [
          r.id,
          r.name + ' · ' + (r.picture ? '作品' : '配方') + ' · ' + label(r.recipe) + ' · ' +
          new Date(r.date).toLocaleString('zh-CN'),
        ],
      ),
    )
  }</select>
      <small id="dl-base"></small></label></div>
    <label>保存到系列<input name="title" required maxlength="48" placeholder="为新系列起个名字"></label>
    <fieldset><legend>创作方式</legend><div class="dl-pair">
      <label><input type="radio" name="mode" value="free" checked>自由衍生</label>
      <label><input type="radio" name="mode" value="theme">主题探索</label></div>
      <textarea hidden name="theme" maxlength="240" rows="2" placeholder="例如，让猫与云鲸每天探访一间不同的茶馆"></textarea>
    </fieldset>
    <div class="dl-lock"><span>保持不变</span><div id="dl-locks"></div></div>
    <label>变化程度<select name="level">${
    options(levels.map((v, i) => [i, v + ' · ' + variationDirections[i]]))
  }</select></label>
    <div class="dl-grid"><label>开始创作<input type="time" name="time" value="08:00" required></label>
    <label>时区<select name="zone">${options(zones.map((z) => [z, z]))}</select></label></div>
    <fieldset><legend>重复</legend><div class="dl-week">${
    [1, 2, 3, 4, 5, 6, 0].map((i) =>
      `<label><input type="checkbox" name="day" value="${i}" checked>${weekdays[i]}</label>`
    ).join('')
  }</div></fieldset>
    <div class="dl-grid"><label>结束日期（可选）<input name="end" type="date"></label>
      <label>每月最多生成（张）<input type="number" min="1" max="31" value="31" name="limit" required></label></div>
    <div class="dl-grid"><label>文案素材<select name="caption">
      <option value="prompt">生图提示词</option><option value="both">看图 + 提示词</option>
      <option value="image">只看图</option><option value="off">不生成文案</option></select></label>
      <label>文案风格<select name="voice">${
    options(Object.entries(voices).map(([k, [v]]) => [k, v]))
  }</select></label></div>
    <label class="dl-check"><input type="checkbox" name="notify" checked>创作成功或失败时，通过 BuckyOS 通知我</label>
    <details class="dl-policy"><summary>模型、策略和 Skill</summary>
      <p>创建时保存以下设置。点选步骤可修改对应的全局 AI 设置。</p><div></div></details>
    <div class="dl-foot"><p id="dl-summary"></p><p class="dl-error" role="alert"></p>
      <button class="btn primary" type="submit">${icon('check')}开启持续创作</button></div>
  </form>`
  const form = dialog.querySelector('form')
  const el = (name) => form.elements.namedItem(name)
  const selected = () => rows.find((r) => r.id === el('source').value)
  const explain = () => {
    const r = selected(), mode = el('caption').value
    const stagesUsed = ['vary', r.recipe.ref ? 'remix' : 'render']
    if (mode !== 'off') stagesUsed.push(mode === 'prompt' ? 'caption' : 'captionVision')
    el('voice').disabled = mode === 'off'
    const theme = el('mode').value === 'theme'
    el('theme').hidden = !theme
    el('theme').required = theme
    $('#dl-summary').textContent = '每个创作日最多 1 幅，预计 ' + stagesUsed.length +
      ' 次 AI 调用，可能计费。到点开始，仅自己可见。'
    const list = form.querySelector('.dl-policy div')
    list.innerHTML = stagesUsed.map((k) =>
      `<button type="button" data-policy="${k}">${stages[k].title}<span>${esc(describe(preference(k)))}</span>${
        icon('next')
      }</button>`
    ).join('')
    for (const b of list.children) b.onclick = () => settings(b.dataset.policy, explain)
  }
  function reset() {
    const r = selected(), d = r.recipe, src = r.cover || source(d)
    el('title').value = r.name
    el('level').value = d.level
    $('#dl-base').textContent = d.aspect + ' · ' + (d.ref ? '沿用配方参考图' : '文字生图') + ' · 固定此版本'
    $('#dl-preview').innerHTML = src ? `<img src="${esc(src)}" alt="">` : icon('type')
    $('#dl-locks').innerHTML = visible(d).map((k) =>
      `<label><input type="checkbox" name="lock" value="${k}" ${d.locks.includes(k) ? 'checked' : ''}>${
        dimensions[k]
      }</label>`
    ).join('')
    explain()
  }
  if (row) el('source').value = row.id
  reset()
  el('source').onchange = reset
  form.onchange = explain
  form.querySelector('.icon').onclick = () => dialog.close()
  const save = form.querySelector('[type=submit]')
  const error = form.querySelector('.dl-error')
  const attempt = crypto.randomUUID()
  dialog.oncancel = (e) => {
    if (save.disabled) e.preventDefault()
  }
  form.onsubmit = async (e) => {
    e.preventDefault()
    if (save.disabled) return
    save.disabled = form.querySelector('.icon').disabled = true
    error.textContent = ''
    try {
      const data = new FormData(form)
      const theme = el('mode').value === 'theme' ? el('theme').value.trim() : ''
      if (!theme && el('mode').value === 'theme') throw Error('请描述探索主题')
      const p = createPlan(selected(), {
        name: el('title').value,
        theme,
        level: Number(el('level').value),
        locks: data.getAll('lock'),
        time: el('time').value,
        zone: el('zone').value,
        days: data.getAll('day').map(Number),
        limit: Number(el('limit').value),
        end: el('end').value,
        notify: el('notify').checked,
        voice: el('voice').value,
        caption: el('caption').value,
      }, preference)
      p.id = attempt
      if (!nextDay(p, [])) throw Error('结束日期前没有可执行的创作日，请调整时间或星期')
      await store.save(p)
      dialog.close()
      created()
    } catch (e) {
      error.textContent = e.code === 'precondition_failed'
        ? '该计划已创建，请关闭后刷新'
        : e.message || '保存失败'
    } finally {
      save.disabled = form.querySelector('.icon').disabled = false
    }
  }
  dialog.onclose = () => dialog.replaceChildren()
  dialog.showModal()
  dialog.scrollTop = 0
}

export function dailyUI({ os, library, preference, settings, navigate, synchronize, toast, share, copy }) {
  const host = $('#daily')
  const store = os.remote?.daily
  const records = () =>
    library?.records.filter((r) =>
      r.kind === 'series' && r.recipe.format === 'image' && r.rev && !r.pending && !library.conflicts.has(r.id)
    ) ?? []
  const find = (id) => library?.rows.get(id)
  const deepLink = new URLSearchParams(location.search).get('daily')
  let cards = [], timer, revision = '', active = false, sequence = 0, working = false, focus = deepLink
  const today = (p) => localTime(p.zone).day
  const warn = (e) =>
    toast(e.code === 'precondition_failed' ? '计划已在另一台设备更新，请刷新后重试' : e.message || '操作失败')
  function action(id, label, iconName = '', style = '') {
    return `<button class="btn small ${style}" data-do="${id}">${
      iconName ? icon(iconName) : ''
    }${label}</button>`
  }
  function create(id) {
    if (!store) return toast('请登录 BuckyOS，使用 OOD 后台创作')
    const rows = records()
    const row = id ? rows.find((r) => r.id === id) : null
    if (id && !row) return toast('请先同步该配方并解决冲突')
    editor({
      rows,
      row,
      store,
      preference,
      settings,
      created: () => {
        toast('已开启持续创作')
        navigate('daily')
      },
    })
  }
  function runCard(r, p, featured = false) {
    const row = find(r.image.id)
    const canOpen = r.work && row?.picture && !row.deleted && row.rev?.obj_id === r.work
    const stats = meteredCalls(r)
    const hasOutput = r.instruction || r.fields || r.image.prompt || r.caption
    const title = r.state === 'failed'
      ? steps[r.step] + '失败'
      : r.state === 'queued'
      ? '等待执行'
      : steps[r.step]
    const retry = canRetry(p, r, today(p))
    return `<article class="dl-result${
      (featured ? ' paper dl-featured' : '') + (r.state === 'failed' ? ' dl-failed' : '')
    }" data-plan="${p.id}" data-run="${r.id}" id="run-${r.image.id}">${
      featured ? '<span class="dl-today-label">' + icon('spark') + ' 今日新作</span>' : ''
    }

      ${
      canOpen
        ? `<button class="dl-result-image" data-open="${row.id}" aria-label="查看 ${r.day} 作品"><img loading="lazy" src="${
          esc(row.cover)
        }" alt=""></button>`
        : `<div class="dl-result-image">${icon(r.work ? 'image' : 'spark')}</div>`
    }
      <div>${featured ? '<h2>' + esc(p.name) + '</h2>' : ''}<strong>${r.day}</strong> <span class="${
      r.error ? 'dl-error' : 'sub'
    }">${title}${noticeStatus(r) ? ' · ' + noticeStatus(r) : ''}</span>
      ${r.caption ? `<p class="dl-caption">${esc(r.caption)}</p>` : ''}
      ${r.error ? `<p class="dl-error">${esc(errorTitle(r))}</p>` : ''}
      ${r.work && !canOpen ? '<p class="sub">作品尚未同步或已移除</p>' : ''}
      <div class="dl-ops">${canOpen ? action('share', '分享', 'share') : ''}${
      r.caption ? action('copy', '复制文案', 'copy') : ''
    }
      ${hasOutput ? action('outputs', '中间结果', 'type') : ''}
      ${retry ? action('retry', retryTitle(r), 'roll', 'primary') : ''}</div>
      <button class="dl-detail-link" data-do="trace">${icon('history')}执行详情${
      stats.length ? ' · ' + usageLabel(stats.map((c) => c.usage)) : ''
    }${icon('next')}</button></div>
    </article>`
  }
  function card({ p, runs }) {
    const day = today(p)
    const current = runs.find((r) => r.day === day)
    const active = p.status === 'active'
    const ended = p.status === 'ended' || p.end && p.end < day
    const outstanding = runs.some((r) => ['queued', 'running'].includes(r.state))
    const next = active && !ended ? nextDay(p, runs) : ''
    const past = runs.filter((r) => r !== current || !r.work)
    const last = past[0] && past[0].state !== 'done' ? past.shift() : null
    const sourceRow = find(p.source)
    const cover = sourceRow?.rev?.obj_id === p.work ? sourceRow.cover || source(sourceRow.recipe) : ''
    const canRun = active && !ended && !current && !outstanding && !atLimit(p, runs, day)
    const amount = runs.filter((r) => r.work).length
    const cadence = p.days.length === 7 ? '每天' : '每周' + p.days.map((i) => weekdays[i]).join('、')
    return `<section class="paper dl-plan" data-plan="${p.id}">
      <div class="dl-header"><div class="dl-top">
        <div class="dl-thumb">${cover ? `<img alt="" src="${esc(cover)}">` : icon('loop')}</div>
        <div><h2>${esc(p.name)}</h2>
        <div class="sub">${cadence} ${p.time} · ${esc(p.zone)} <span>· 已出图 ${amount} 幅</span></div></div>
        <span class="dl-chip ${!ended && active ? 'on' : ''}">${
      ended ? '已结束' : !active ? '已暂停' : outstanding ? '创作中' : '已开启'
    }</span>
      </div>
      ${p.reason ? `<p class="dl-error">${esc(p.reason)}</p>` : ''}
      <div class="dl-ops">
        ${canRun ? action('now', '立即创作', 'spark', 'ink') : ''}
        ${!ended ? action('toggle', active ? '暂停' : '恢复') : ''}
        ${!ended ? action('end', '结束') : ''}
        ${
      amount ? `<button data-series="${esc(p.name)}" class="btn small">${icon('book')}我的系列</button>` : ''
    }
        ${next ? `<span class="sub">下次 · ${next}</span>` : ''}
      </div>
      </div><details data-log="${p.id}"><summary>${
      esc(p.theme ? '主题探索 · ' + p.theme : '自由衍生')
    } · 计划详情</summary>
        <p>${levels[p.level]} · ${
      p.locks.length ? '锁定' + p.locks.map((k) => dimensions[k]).join('、') : '无锁定项'
    } · 每月上限 ${p.limit} 张 · ${p.end ? '至 ' + p.end : '长期'} · ${
      p.notify ? '成功或失败时通知' : '静默保存'
    }</p>
        <p>衍生 · ${esc(describe(p.choices.vary))}</p><p>生图 · ${esc(describe(p.choices.paint))}</p>
        ${
      p.caption === 'off'
        ? '<p>不写文案</p>'
        : `<p>文案 · ${voices[p.voice][0]} · ${esc(describe(p.choices.caption))}</p>`
    }
        <p>来源版本 · ${esc(p.work)}</p>
      </details>
      ${last ? runCard(last, p) : ''}
      ${
      past.length
        ? `<details class="dl-history" data-log="history-${p.id}"><summary>往期创作 · ${past.length}</summary>${
          past.map((r) => runCard(r, p)).join('')
        }</details>`
        : ''
    }
    </section>`
  }
  function draw(runtime) {
    const open = new Set([...host.querySelectorAll('details[open]')].map((n) => n.dataset.log))
    const ready = records().length > 0
    const completed = cards.flatMap(({ p, runs }) =>
      runs.filter((r) => r.day === today(p) && r.work).map((r) => runCard(r, p, true))
    )
    const noService = !store || runtime === 'unavailable'
    host.innerHTML = `<div class="line lib-head"><h1>持续创作</h1><div class="group">
      ${store ? action('refresh', '刷新', 'roll') : ''}${
      ready && store && cards.length ? action('new', '新建计划', 'plus', 'primary') : ''
    }</div></div>
      ${noService && store ? '<p class="dl-error">暂时无法确认后台状态，请检查 OOD 应用服务。</p>' : ''}
      ${
      cards.length
        ? `${completed.length ? `<div class="dl-gallery">${completed.join('')}</div>` : ''}
        <div class="dl-count"><h2>我的计划</h2>${cards.length} 个计划 · 今天已生成 ${completed.length} 幅</div>
        <div class="dl-cards">${cards.map(card).join('')}</div>`
        : `<section class="dl-invite paper">
          <div><span class="dl-symbol">${icon('loop')}</span><h2>每天，等一幅新画</h2>
            <p>${
          store
            ? '选定一份配方，保留喜欢的画风和角色。Flux 会在 OOD 上按时创作，用一段文案记录今天的故事。'
            : '登录 BuckyOS 后，选择已同步的图片配方。即使关闭页面，OOD 也能按时创作并通知你。'
        }</p>
            ${
          ready && store
            ? action('new', '新建计划', 'plus', 'primary')
            : os.login
            ? button('account', '登录 BuckyOS', 'primary')
            : button('studio', '去创作台', 'primary')
        }
            ${!ready && store ? '<small>请先将图片或配方保存到「我的系列」并同步。</small>' : ''}</div>
          <div class="dl-samples" aria-hidden="true">${
          ['forest', 'canal', 'snow'].map((id) => `<img src="./scenes/${id}.webp" alt="">`).join('')
        }</div>
        </section>`
    }`
    for (const item of host.querySelectorAll('details')) item.open = open.has(item.dataset.log)
    if (focus) {
      const node = document.getElementById('run-' + focus)
      if (node) {
        if (node.closest('details')) node.closest('details').open = true
        node.scrollIntoView({ block: 'center' })
        node.classList.add('dl-focus')
        focus = null
      }
    }
  }
  async function refresh(force = false) {
    const seq = ++sequence
    if (!store) return draw()
    try {
      const plans = await store.plans()
      const data = await Promise.all(plans.map(async (p) => ({ p, runs: await store.runs(p) })))
      const runtime = await fetch('./runtime.json', { cache: 'no-store', signal: AbortSignal.timeout(4000) })
        .then((r) => r.json()).then((r) =>
          ['ready', 'checking', 'starting'].includes(r.scheduler) ? r.scheduler : 'unavailable'
        ).catch(() => 'unavailable')
      if (seq !== sequence || !active) return
      cards = data.sort((a, b) => b.p.since - a.p.since)
      const key = [
        runtime === 'unavailable',
        Math.floor(Date.now() / 60000),
        records().length,
        ...cards.flatMap((
          { p, runs },
        ) => [p.rev.obj_id, ...runs.flatMap((r) => [r.rev.obj_id, find(r.image.id)?.rev?.obj_id])]),
      ].join('/')
      if (force || key !== revision) draw(runtime)
      revision = key
    } catch (e) {
      if (seq !== sequence || !active) return
      host.innerHTML = `<section class="paper blank">暂时无法读取计划，请确认已登录且 OOD 在线。${
        action('refresh', '重试', 'roll')
      }</section>`
      revision = ''
      warn(e)
    }
  }
  async function change(b) {
    const name = b.dataset.do
    if (name === 'new') return create()
    if (name === 'refresh') {
      await synchronize()
      return refresh(true)
    }
    const { p, runs } = cards.find((c) => c.p.id === b.closest('[data-plan]').dataset.plan)
    const r = runs.find((item) => item.id === b.closest('[data-run]')?.dataset.run)
    if (name === 'share') return share(p.name, [r.image.id], r.caption)
    if (name === 'copy') {
      await copy(r.caption)
      return toast('已复制文案')
    }
    if (name === 'end') {
      if (
        !confirm('结束这个计划？已提交的 AI 任务可能继续计费。保留已保存的作品和记录，结束后无法恢复计划。')
      ) return
      await store.save({ ...p, status: 'ended', reason: '' })
    }
    if (name === 'toggle') {
      const pause = p.status === 'active'
      await store.save({
        ...p,
        status: pause ? 'paused' : 'active',
        reason: '',
        since: pause ? p.since : Date.now(),
      })
      toast(pause ? '已暂停。已提交的 AI 任务可能继续执行。' : '已恢复计划')
    }
    if (name === 'now') {
      const day = today(p)
      if (!confirm('立即生成今天的一幅作品？会调用 AI 并可能计费，占用今天的创作次数。')) return
      if (atLimit(p, runs, day) || p.end && p.end < day) throw Error('已达到计划上限或结束日期')
      await store.save(newRun(p, day))
    }
    if (['retry', 'trace', 'outputs'].includes(name)) {
      dailyReview({
        p,
        r,
        view: name,
        store,
        os,
        copy,
        onClose: async () => {
          await synchronize()
          if (active) await refresh(true)
        },
        onSave: () => {
          toast('已提交重试，等待 OOD 执行')
          void refresh(true)
        },
      })
      return
    }
    await refresh(true)
  }
  host.onclick = async (e) => {
    const b = e.target.closest('[data-do]')
    if (!b || working) return
    working = true
    b.disabled = true
    try {
      await change(b)
    } catch (e) {
      warn(e)
      await refresh(true)
    } finally {
      working = false
      b.disabled = false
    }
  }
  return {
    create,
    deepLink,
    enter(show) {
      active = show
      clearInterval(timer)
      if (!show) return
      if (!host.children.length) host.innerHTML = '<p role="status">正在读取创作计划…</p>'
      void refresh(true)
      if (store) {
        timer = setInterval(() => {
          if (!document.hidden && !working && !document.querySelector('dialog[open]')) void refresh()
        }, 8000)
      }
    },
  }
}
