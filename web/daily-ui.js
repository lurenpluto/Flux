import { dailyLink } from './links.js'
import { dailyReview, errorTitle, noticeStatus, retryTitle } from './daily-review.js'
import { ask, modal } from './dialogs.js'
import { decisionText, lastEpisode, routeOptions } from './serial.js'
import { openSettings } from './settings.js'
import { usageLabel } from './usage.js'
import {
  atLimit,
  audiences,
  canPick,
  canRetry,
  createPlan,
  dailyTarget,
  localTime,
  meteredCalls,
  newRun,
  pickRoute,
  steps,
  weekdays,
} from './daily.js'
import { $, button, esc } from './view.js'
import { icon } from './icons.js'
import { dimensions, levels, variationDirections } from './catalog.js'
import { label, source, visible } from './recipe.js'
import { voices } from './caption.js'
import { describe, planStages as stages } from './preferences.js'
import { bindPoetry, poetryFields } from './poetry-plan-ui.js'
import { checkLettering, selections } from './daily-poem.js'
import { layouts } from './card.js'
import { occasions } from './poetry-calendar.js'

function nextDay(p, runs, now = Date.now()) {
  const { day, time } = localTime(p.zone, now)
  const first = localTime(p.zone, p.since)
  for (let i = 0; i < 41; i++) {
    const date = new Date(Date.parse(day) + i * 86400000)
    const key = date.toISOString().slice(0, 10)
    if (p.end && key > p.end) break
    if (!p.days.includes(date.getUTCDay()) || atLimit(p, runs, key)) continue
    if (i === 0 && (runs.some((r) => r.day === day) || day === first.day && p.time < first.time)) continue
    const labels = p.poetry && p.poetry.seasonal !== false ? occasions(key) : []
    return (i === 0
      ? time >= p.time ? '等待后台执行' : '今天 ' + p.time
      : (i === 1 ? '明天' : key.slice(5)) + ' ' + p.time) + (labels.length ? ' · ' + labels.join(' · ') : '')
  }
  return ''
}

function editor({ rows, row, store, preference, created, os, current }) {
  const dialog = $('#daily-edit')
  if (!rows.length) throw Error('请先把一份图片配方或图片作品同步到「我的系列」')
  const poetry = rows[0].kind === 'scene'
  const zone = current?.zone ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai')
  const zones = [...new Set([zone, 'Asia/Shanghai', 'UTC', ...(Intl.supportedValuesOf?.('timeZone') ?? [])])]
  const options = (pairs) =>
    pairs.map(([key, name]) => `<option value="${esc(key)}">${esc(name)}</option>`).join('')
  dialog.innerHTML = `<form id="daily-form">
    <div class="line modal-head"><h2 id="daily-title">${poetry ? (current ? '编辑每日诗画' : '新建每日诗画') : current ? '编辑创作计划' : '新建创作计划'}</h2>
      <button class="icon" type="button" aria-label="关闭">${icon('x')}</button></div>
    <div class="dl-source"><div id="dl-preview"></div><label>${poetry ? '我的场景' : current ? '原配方 · 固定版本' : '从我的系列选择'}
      <select name="source" ${current ? 'disabled' : ''}>${
    options(
      rows.map(
        (r) => [
          r.id,
          poetry ? r.name : r.name + ' · ' + (r.picture ? '作品' : '配方') + ' · ' + label(r.recipe) + ' · ' +
          new Date(r.date).toLocaleString('zh-CN'),
        ],
      ),
    )
  }</select>
      <small id="dl-base"></small></label></div>
    <label>保存到系列<input name="title" ${
    current ? 'readonly' : ''
  } required maxlength="48" placeholder="为新系列起个名字"></label>
    ${poetry ? poetryFields(options) : `<fieldset><legend>创作方式</legend><div class="dl-pair">
      <label><input type="radio" name="mode" value="free" checked>自由衍生</label>
      <label><input type="radio" name="mode" value="theme">主题探索</label>
      <label><input type="radio" name="mode" value="serial">故事连载</label></div>
      <textarea hidden name="theme" maxlength="240" rows="2" placeholder="例如，让猫与云鲸每天探访一间不同的茶馆"></textarea>
      <div class="dl-serial-setup" hidden>
        <label>角色设定（可选）<textarea name="cast" rows="2" maxlength="600" placeholder="Milo 是戴红围巾的橘猫，Luna 是一只蓝眼白猫。留空由 AI 在开篇设定。"></textarea></label>
        <small>每次一章一幅画，保留角色和剧情记忆。在画室或消息中心决定下一章，没选就由 AI 自由续写。选方向不会提前生图。</small>
      </div>
    </fieldset>
    <div class="dl-lock"><span>保持不变</span><div id="dl-locks"></div></div>
    <label>变化程度<select name="level">${
    options(levels.map((v, i) => [i, v + ' · ' + variationDirections[i]]))
  }</select></label>`}
    <div class="dl-grid"><label>开始创作<input type="time" name="time" value="08:00" required></label>
    <label>时区<select name="zone">${options(zones.map((z) => [z, z]))}</select></label></div>
    <fieldset><legend>重复</legend><div class="dl-week">${
    [1, 2, 3, 4, 5, 6, 0].map((i) =>
      `<label><input type="checkbox" name="day" value="${i}" checked>${weekdays[i]}</label>`
    ).join('')
  }</div></fieldset>
    <div class="dl-grid"><label>结束日期（可选）<input name="end" type="date"></label>
      <label>每月最多生成（张）<input type="number" min="1" max="31" value="31" name="limit" required></label></div>
    ${poetry ? '' : `<div class="dl-grid"><label>文案素材<select name="caption">
      <option value="prompt">生图提示词</option><option value="both">看图 + 提示词</option>
      <option value="image">只看图</option><option value="off">不生成文案</option></select></label>
      <label>文案风格<select name="voice">${
    options(Object.entries(voices).map(([k, [v]]) => [k, v]))
  }</select></label></div>
    <label class="dl-notes">文案要点（可选）<textarea name="captionNotes" maxlength="240" rows="2" placeholder="例如，用小猫的口吻写一段 60 字的旅行日记，结尾留一个问题"></textarea></label>`}
    <div class="dl-publish">
      <label>分享到 HomeStation<select name="audience">${
    options(Object.entries(audiences).map(([k, v]) => [k, k === 'manual' ? v : '自动发布 · ' + v]))
  }</select></label>
      <small id="dl-publish-hint"></small>
    </div>
    <label class="dl-check"><input type="checkbox" name="notify" checked><span id="dl-notify"></span></label>
    <details class="dl-policy"><summary>模型、策略和 Skill</summary>
      <p>点选步骤调整此计划的模型、策略和 Skill。全局设置和其他计划保持不变。</p><div></div></details>
    <div class="dl-foot"><p id="dl-summary"></p><p class="dl-error" role="alert"></p>
      <button class="btn primary" type="submit">${icon('check')}${
    current ? '保存修改' : '开启持续创作'
  }</button></div>
  </form>`
  const form = dialog.querySelector('form')
  const el = (name) => form.elements.namedItem(name)
  const selected = () => rows.find((r) => r.id === el('source').value)
  const poem = poetry && bindPoetry(form, current)
  const choices = Object.fromEntries(Object.keys(stages).map((k) => [k, structuredClone(preference(k))]))
  const choice = (k) => choices[k]
  if (current) {
    choices[poetry ? 'idea' : 'vary'] = current.choices.vary
    choices[(poetry ? row.photo : row.recipe.ref) ? 'remix' : 'render'] = current.choices.paint
    if (current.choices.pick) choices[current.poetry.selection] = current.choices.pick
    choices[['image', 'both'].includes(current.caption) ? 'captionVision' : 'caption'] = current.choices.caption
  }
  function ordinary(r) {
    const mode = el('caption').value
    const stagesUsed = ['vary', r.recipe.ref ? 'remix' : 'render']
    if (mode !== 'off') stagesUsed.push(mode === 'prompt' ? 'caption' : 'captionVision')
    const off = mode === 'off'
    el('voice').disabled = el('audience').disabled = off
    form.querySelector('.dl-notes').hidden = off
    if (off) el('audience').value = 'manual'
    const serial = el('mode').value === 'serial'
    const theme = el('mode').value !== 'free'
    el('theme').hidden = !theme
    el('theme').required = theme
    el('theme').setAttribute('aria-label', serial ? '故事起点与世界设定' : '探索主题')
    el('theme').placeholder = serial
      ? '故事起点与世界设定，例如，两只猫在茶杯里发现一头会吞下星光的云鲸……'
      : '例如，让猫与云鲸每天探访一间不同的茶馆'
    form.querySelector('.dl-serial-setup').hidden = !serial
    const storyLock = form.querySelector('[name=lock][value=story]')
    if (serial) storyLock.checked = false
    storyLock.disabled = serial
    storyLock.parentElement.title = serial ? '连载需要让剧情继续发展' : ''
    $('#dl-notify').textContent = serial
      ? '通过 BuckyOS 通知我，并在消息中心选择下一章走向'
      : '创作成功或失败时，通过 BuckyOS 通知我'
    return stagesUsed
  }
  const explain = () => {
    const stagesUsed = poetry ? poem.explain(selected()) : ordinary(selected())
    const audience = el('audience').value
    const auto = audience !== 'manual'
    if (poetry) $('#dl-notify').textContent = '通过 BuckyOS 接收每日全诗与作品通知，失败时也通知我'
    $('#dl-publish-hint').textContent = !poetry && el('caption').value === 'off'
      ? '开启文案后可自动发布图文。'
      : auto
      ? poetry
        ? '请先在 HomeStation 同意发布协议。作品与全诗会直接发布，未经人工审核。'
        : '请先在 HomeStation 同意发布协议。完成后直接发布原图和第一条 AI 文案，未经人工审核。不会发布到 Zone 动态。'
      : '作品只保存到自己的 OOD，可在创作记录中手动分享。'
    form.querySelector('.dl-publish').classList.toggle('enabled', auto)
    $('#dl-summary').textContent = '每个创作日最多 1 幅，预计 ' + stagesUsed.length +
      ' 次 AI 调用，可能计费。' + (auto ? '自动发布 · ' + audiences[audience] + '。' : '') +
      (current
        ? '修改从下一幅新作生效，已创建的任务沿用原创作设置。' +
          (current.status === 'paused' ? '保存后仍为暂停状态。' : '')
        : '')
    const list = form.querySelector('.dl-policy div')
    list.innerHTML = stagesUsed.map((k) =>
      `<button type="button" data-policy="${k}">${k === 'idea' ? '解诗' : stages[k].title}<span>${esc(describe(choice(k)))}</span>${
        icon('next')
      }</button>`
    ).join('')
    for (const b of list.children) {
      b.onclick = () =>
        openSettings(
          os,
          b.dataset.policy,
          choice,
          (k, v) => {
            choices[k] = v
          },
          explain,
          stagesUsed,
          poetry ? '诗画计划' : '计划',
        )
    }
  }
  function reset() {
    const r = selected()
    if (poetry) {
      if (!current) {
        for (const k of ['idea', 'render', 'remix']) choices[k] = structuredClone(r.template.ai?.[k] ?? preference(k))
      }
      poem.reset(r)
      return explain()
    }
    const d = r.recipe, src = r.cover || source(d)
    el('title').value = current?.name ?? r.name
    el('level').value = current?.level ?? d.level
    $('#dl-base').textContent = d.aspect + ' · ' + (d.ref ? '沿用配方参考图' : '文字生图') + ' · 固定此版本'
    $('#dl-preview').innerHTML = src ? `<img src="${esc(src)}" alt="">` : icon('type')
    $('#dl-locks').innerHTML = visible(d).map((k) =>
      `<label><input type="checkbox" name="lock" value="${k}" ${
        (current?.locks ?? d.locks).includes(k) ? 'checked' : ''
      }>${dimensions[k]}</label>`
    ).join('')
    explain()
  }
  if (row) el('source').value = row.id
  if (current) {
    for (const key of ['time', 'zone', 'end', 'limit', 'theme']) {
      el(key).value = current[key]
    }
    el('audience').value = current.audience ?? 'manual'
    if (!poetry) {
      el('voice').value = current.voice
      el('caption').value = current.caption
      el('captionNotes').value = current.captionNotes ?? ''
      el('mode').value = current.serial ? 'serial' : current.theme ? 'theme' : 'free'
      el('cast').value = current.serial?.cast ?? ''
    }
    el('notify').checked = current.notify
    for (const day of el('day')) day.checked = current.days.includes(Number(day.value))
  }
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
      const mode = poetry ? 'free' : el('mode').value
      const theme = mode === 'free' ? '' : el('theme').value.trim()
      if (!theme && mode !== 'free') throw Error(mode === 'serial' ? '请写下故事的起点' : '请描述探索主题')
      const p = createPlan(
        selected(),
        {
          name: el('title').value,
          ...(poetry ? poem.read() : {
            theme,
            ...(mode === 'serial' ? { serial: { cast: el('cast').value } } : {}),
            level: Number(el('level').value),
            locks: data.getAll('lock'),
            voice: el('voice').value,
            caption: el('caption').value,
            captionNotes: el('captionNotes').value,
          }),
          time: el('time').value,
          zone: el('zone').value,
          days: data.getAll('day').map(Number),
          limit: Number(el('limit').value),
          end: el('end').value,
          notify: el('notify').checked,
          audience: el('audience').value,
        },
        choice,
        Date.now(),
        current,
      )
      if (p.poetry?.card) {
        const response = await fetch('./flux-song.bin', { signal: AbortSignal.timeout(10000) })
        if (!response.ok) throw Error('暂时无法读取随包宋体字表，请刷新后再保存')
        checkLettering(new Uint8Array(await response.arrayBuffer()), p.poetry.card)
      }
      if (!current) p.id = attempt
      if (
        current?.serial && !p.serial && !await ask(
          '停止故事连载？',
          '切换方式',
          '已有章节会保留。再次开启连载时会从第一章开始。',
          { glyph: 'story' },
        )
      ) return
      if (!current && !nextDay(p, [])) throw Error('结束日期前没有可执行的创作日，请调整时间或星期')
      if (p.audience !== 'manual' && current?.grant !== p.grant) {
        if (
          !await ask(
            '开启自动发布？',
            '开启并保存',
            poetry
              ? '每次创作完成后，' + (p.poetry.card ? '题字诗卡（含落款与印章）' : '原画') +
                '和全诗会直接发布到 HomeStation，包括立即创作和重试生成的作品。' +
                (p.poetry.selection === 'search' ? '联网选诗的出处与原文未经人工核对。' : '')
              : '每次创作完成后，原图和第一条 AI 文案会直接发布到 HomeStation，包括立即创作和重试生成的作品。',
            {
              glyph: 'share',
              detail: '可见范围 · ' + audiences[p.audience],
              note: '已发出的动态需要在 HomeStation 中管理。',
            },
          )
        ) return
        await os.stationReady()
      }
      await store.save(p)
      dialog.close()
      created(p)
    } catch (e) {
      error.textContent = e.code === 'precondition_failed'
        ? current ? '另一台设备已修改计划，请关闭后刷新再编辑。' : '该计划已创建，请关闭后刷新'
        : e.message || '保存失败'
    } finally {
      save.disabled = form.querySelector('.icon').disabled = false
    }
  }
  dialog.onclose = () => dialog.replaceChildren()
  dialog.showModal()
  dialog.scrollTop = 0
}

export function dailyUI({ os, library, preference, navigate, synchronize, prioritize, toast, share, copy, newScene }) {
  const host = $('#daily')
  const store = os.remote?.daily
  const records = () =>
    library?.records.filter((r) =>
      r.kind === 'series' && r.recipe.format === 'image' && r.rev && !r.pending && !library.conflicts.has(r.id)
    ) ?? []
  const find = (id) => library?.rows.get(id)
  const deepLink = dailyTarget(location.search)
  let cards = [], timer, revision = '', active = false, sequence = 0, working = false, focus = deepLink
  let refreshing = false
  const artId = (r) => r.card?.work ? r.card.id : r.image.id
  const today = (p) => localTime(p.zone).day
  const warn = (e) =>
    toast(e.code === 'precondition_failed' ? '计划已在另一台设备更新，请刷新后重试' : e.message || '操作失败')
  function action(id, label, iconName = '', style = '') {
    return `<button class="btn small ${style}" data-do="${id}">${
      iconName ? icon(iconName) : ''
    }${label}</button>`
  }
  function create(id, poetry = false) {
    if (!store) return toast('请登录 BuckyOS，使用 OOD 后台创作')
    if (!library) return toast('本机存档不可用，请刷新后重试')
    const rows = poetry
      ? library.scenes.filter((r) => r.rev && !r.pending && !library.conflicts.has(r.id))
      : records()
    if (poetry && !rows.length) {
      if (library.scenes.length) return toast('请先同步「我的场景」并解决冲突')
      return newScene(async (sceneId) => {
        toast('正在同步场景…')
        await synchronize()
        if (!active || document.querySelector('dialog[open]')) return
        if (!library.rows.get(sceneId)?.rev) return toast('场景已保存在本机，同步后可从「我的场景」继续')
        create(sceneId, true)
      })
    }
    const row = id ? rows.find((r) => r.id === id) : null
    if (id && !row) return toast('请先同步该' + (poetry ? '场景' : '配方') + '并解决冲突')
    editor({
      rows,
      row,
      store,
      preference,
      os,
      created: () => {
        toast('已开启持续创作')
        navigate('daily')
      },
    })
  }
  const replies = new Map()
  function closePoll(r, reason) {
    if (r?.ballot && !r.pick) void os.readVote(r, reason).catch(() => {})
  }
  async function showAnswer({ p, runs }, seq) {
    const r = lastEpisode(p, runs)
    if (!r?.ballot || r.pick || replies.has(r.id) || !canPick(p, r, runs, today(p))) return
    const reply = await os.readVote(r).catch(() => null)
    if (!reply || seq !== sequence || !active) return
    replies.set(r.id, reply)
    const section = host.querySelector('#run-' + r.image.id + ' .dl-chapter')
    if (section) section.outerHTML = chapter(r, p)
  }
  function chapter(r, p) {
    if (!r.work || !r.episode) return ''
    const e = r.episode
    const runs = cards.find((c) => c.p.id === p.id).runs
    const selected = r.pick || replies.get(r.id)
    const choose = canPick(p, r, runs, today(p))
    const deadline = choose && !selected && r.ballot && localTime(p.zone, r.ballot.until)
    const tip = r.pick
      ? '下次创作前可改选，以画室的选择为准。'
      : selected
      ? '可在画室改选，以下次创作开始时的选择为准。'
      : deadline && r.ballot.until > Date.now()
      ? '消息中心可选至 ' + deadline.day.slice(5) + ' ' + deadline.time + '（' + p.zone +
        '）。未选时 AI 将自由续写。'
      : '下次创作前未选，AI 将自由续写。'
    return `<section class="dl-chapter">
      <h3>第 ${e.number} 章 · ${esc(e.title)}</h3>
      ${e.number > 1 ? '<small>' + esc(decisionText(r.context)) + '</small>' : ''}
      <p>${esc(e.body)}</p>
      ${
      choose
        ? `<div class="dl-routes">
        <strong>${
          selected ? '下一章已选 · ' + (r.pick ? '画室' : '消息中心') : '下一章，故事往哪里走？'
        }</strong>
        ${
          routeOptions(e).map(({ value, label }, i) =>
            `<button data-do="pick" data-route="${value}" aria-pressed="${value === selected}"><span>${
              ['A', 'B', icon('spark')][i]
            }</span>${esc(label)}${value === selected ? icon('check') : ''}</button>`
          ).join('')
        }
        <small>${esc(tip)}</small>
      </div>`
        : ''
    }
    </section>`
  }
  function readChapters(p, runs) {
    const chapters = runs.filter((r) => r.episode && r.work).reverse()
    let index = chapters.length - 1
    function page() {
      const r = chapters[index], e = r.episode
      const row = find(r.image.id)
      modal(
        p.name,
        `<div class="dl-reader">
        ${
          row?.cover && !row.deleted && row.rev?.obj_id === r.work
            ? '<img src="' + esc(row.cover) + '" alt="本章插画">'
            : ''
        }
        <div class="line"><span>${r.day}</span><span>${index + 1} / ${chapters.length}</span></div>
        <h3>第 ${e.number} 章 · ${esc(e.title)}</h3>
        <p>${esc(e.body)}</p>
        <small>${esc(decisionText(r.context))}</small>
        <details><summary>角色与剧情记忆</summary>
        <strong>固定角色</strong><p>${esc(e.cast)}</p><strong>故事进展</strong><p>${esc(e.memory)}</p></details>
        <div class="line">
          <button class="btn small" data-prev ${index ? '' : 'disabled'}>上一章</button>
          <button class="btn small" data-next ${index === chapters.length - 1 ? 'disabled' : ''}>下一章</button>
        </div>
      </div>`,
      )
      $('#body [data-prev]').onclick = () => {
        index--
        page()
      }
      $('#body [data-next]').onclick = () => {
        index++
        page()
      }
    }
    page()
  }
  function runCard(r, p, featured = false) {
    const row = find(artId(r))
    const canOpen = r.work && row?.picture && !row.deleted && row.rev?.obj_id === (r.card?.work || r.work)
    const stats = meteredCalls(r)
    const hasOutput = r.pickInstruction || r.instruction || r.fields || r.image.prompt || r.caption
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
      ${
      r.publication ? `<span class="dl-shared">已发至 HomeStation · ${audiences[r.config.audience]}</span>` : ''
    }
      ${r.publishSkipped ? '<span class="sub">发布授权已更改，未继续发布</span>' : ''}
      ${r.poem ? '<p class="dl-poem-meta">' + (r.card?.work ? '诗卡 · ' : r.work ? '原画 · ' : '') +
        esc(r.poem.reason) + (r.poem.url ? ' · 出处见中间结果' : '') + '</p>' : ''}
      ${chapter(r, p)}
      ${
      r.caption && r.episode
        ? '<details data-log="caption-' + r.id + '"><summary>分享文案</summary><p class="dl-caption">' +
          esc(r.caption) + '</p></details>'
        : r.caption
        ? `<p class="dl-caption">${esc(r.caption)}</p>`
        : ''
    }
      ${r.error ? `<p class="dl-error">${esc(errorTitle(r))}</p>` : ''}
      ${r.archiveError || r.card?.archiveError ? '<p class="sub">保存时未能更新图片目录，可在「我的系列」中整理作品目录。</p>' : ''}
      ${r.work && !canOpen ? `<p class="sub">${row?.deleted ? '作品已移除' : row ? '作品版本已变化' : '等待同步作品…'}</p>` : ''}
      <div class="dl-ops">${featured && r.episode ? action('chapters', '翻阅连载', 'story') : ''}${
      canOpen && (!r.card || r.card.work) ? action('share', r.publication ? '再次分享' : '分享', 'share') : ''
    }${r.caption ? action('copy', r.poem ? '复制全诗' : '复制文案', 'copy') : ''}
      ${hasOutput ? action('outputs', '中间结果', 'type') : ''}
      ${retry ? action('retry', retryTitle(r), 'roll', 'primary') : ''}</div>
      <button class="dl-detail-link" data-do="trace">${icon('history')}执行详情${
      stats.length ? ' · ' + usageLabel(stats.map((c) => c.usage)) : ''
    }${icon('next')}</button></div>
    </article>`
  }
  function planCover(p) {
    const sourceRow = find(p.source)
    const cover = sourceRow?.rev?.obj_id === p.work
      ? p.poetry ? sourceRow.photo : sourceRow.cover || source(sourceRow.recipe)
      : ''
    return cover ? `<img alt="" src="${esc(cover)}">` : icon('loop')
  }
  function card({ p, runs }) {
    const day = today(p)
    const current = runs.find((r) => r.day === day)
    const active = p.status === 'active'
    const ended = p.status === 'ended' || p.end && p.end < day
    const outstanding = runs.some((r) => ['queued', 'running'].includes(r.state))
    const next = active && !ended ? nextDay(p, runs) : ''
    const past = runs.filter((r) => r !== current || !r.work)
    const latest = lastEpisode(p, runs)
    const last = past[0] && (past[0].state !== 'done' || past[0] === latest) ? past.shift() : null
    const canRun = active && !ended && !current && !outstanding && !atLimit(p, runs, day)
    const amount = runs.filter((r) => r.work).length
    const cadence = p.days.length === 7 ? '每天' : '每周' + p.days.map((i) => weekdays[i]).join('、')
    return `<section class="paper dl-plan" data-plan="${p.id}">
      <div class="dl-header"><div class="dl-top">
        <div class="dl-thumb">${planCover(p)}</div>
        <div><h2>${esc(p.name)}</h2>
        <div class="sub">${cadence} ${p.time} · ${esc(p.zone)} <span>· 已出图 ${amount} 幅</span></div></div>
        <span class="dl-chip ${!ended && active ? 'on' : ''}">${
      ended ? '已结束' : !active ? '已暂停' : outstanding ? '创作中' : '已开启'
    }</span>
      </div>
      ${
      p.audience && p.audience !== 'manual'
        ? `<span class="dl-shared">HomeStation 自动发布 · ${audiences[p.audience]}</span>`
        : ''
    }
      ${p.reason ? `<p class="dl-error">${esc(p.reason)}</p>` : ''}
      <div class="dl-ops">
        ${canRun ? action('now', p.serial ? '立即创作一章' : '立即创作', 'spark', 'ink') : ''}
        ${runs.some((x) => x.episode && x.work) ? action('chapters', '翻阅连载', 'story') : ''}
        ${p.status !== 'ended' ? action('edit', '编辑计划', 'edit') : ''}
        ${!ended ? action('toggle', active ? '暂停' : '恢复') : ''}
        ${!ended ? action('end', '结束') : ''}
        ${
      amount ? `<button data-series="${esc(p.name)}" class="btn small">${icon('book')}我的系列</button>` : ''
    }
        ${next ? `<span class="sub">下次 · ${next}</span>` : ''}
      </div>
      </div><details data-log="${p.id}"><summary>${
      esc(p.poetry ? '每日诗画 · ' + p.poetry.scene : p.serial ? '故事连载 · ' + p.theme : p.theme ? '主题探索 · ' + p.theme : '自由衍生')
    } · 计划详情</summary>
        <p>${levels[p.level]} · ${
      p.locks.length ? '锁定' + p.locks.map((k) => dimensions[k]).join('、') : '无锁定项'
    } · 每月上限 ${p.limit} 张 · ${p.end ? '至 ' + p.end : '长期'} · ${
      p.notify ? p.serial ? '互动通知' : '成功或失败时通知' : '静默保存'
    }</p>
        ${
      p.serial ? '<p>角色 · ' + esc(p.serial.cast || latest?.episode.cast || 'AI 将在开篇设定') + '</p>' : ''
    }
        ${p.poetry ? '<p>' + selections[p.poetry.selection] + (p.poetry.seasonal !== false ? ' · 跟着节气读诗' : '') + (p.theme ? ' · ' + esc(p.theme) : '') +
          (p.choices.pick ? ' · ' + esc(describe(p.choices.pick)) : '') + '</p>' : ''}
        <p>${p.poetry ? '解诗' : '衍生'} · ${esc(describe(p.choices.vary))}</p><p>生图 · ${esc(describe(p.choices.paint))}</p>
        ${p.poetry
          ? '<p>' + (p.poetry.card ? layouts[p.poetry.card.layout].name + '诗卡 · ' + p.poetry.card.ratio : '无字原画') + ' · 附全诗</p>'
          : p.caption === 'off'
        ? '<p>不写文案</p>'
        : `<p>文案 · ${voices[p.voice][0]} · ${esc(describe(p.choices.caption))}</p>`
    }
        ${p.caption !== 'off' && p.captionNotes ? '<p>文案要点 · ' + esc(p.captionNotes) + '</p>' : ''}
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
  let organizing = false
  async function archive(b, series = '') {
    if (organizing) return
    const rows = [...library.rows.values()].filter((r) =>
      !r.deleted && (r.picture || r.video || r.recipe?.photo) &&
      (!series || (r.kind === 'series' && r.name === series)) &&
      r.rev && !r.pending && !library.conflicts.has(r.id)
    )
    if (!rows.length) return toast('请先同步作品，解决冲突后再整理')
    const count = rows.filter((r) => r.file).length
    const scope = series ? '系列「' + series + '」' : '所有系列、草稿与历史记录'
    if (
      !await ask(
        '整理作品目录',
        '开始整理',
        '将整理' + scope + '中的素材，补齐缺少的图片和视频，不覆盖同名文件。',
        {
          glyph: 'gallery',
          detail: '已同步作品 · ' + count +
            ' 件\n我的文件 → Apps → Flux → assets\n原图存入 Pictures，视频存入 Videos。',
          note:
            '请先刷新其他设备上的 Flux。参考图、封面和创作原件会移入应用数据，校验通过后才移除旧目录项。卸载时请保留应用数据。',
        },
      )
    ) return
    const title = b.innerHTML
    organizing = b.disabled = true
    try {
      b.textContent = '正在核对…'
      const days = new Map()
      for (const p of await store.plans()) {
        if (series && p.name !== series) continue
        for (const r of await store.runs(p)) {
          days.set(r.image.id, r.day)
          if (r.card?.work) days.set(r.card.id, r.day)
        }
      }
      let failed = 0, done = 0, moved = 0, index = 0, quota = false
      for (const row of rows) {
        b.textContent = '整理中 ' + (++index) + ' / ' + rows.length
        try {
          const day = row.file ? days.get(row.id) ?? new Date(row.date).toISOString().slice(0, 10) : undefined
          moved += await os.remote.organize(row, day)
          if (row.file) done++
        } catch (e) {
          if (e.halt) throw e
          quota ||= e.code === 'quota_exceeded' || e.errorCode === 'quota_exceeded'
          failed++
        }
      }
      toast(
        '已核对 ' + done + ' 件作品' + (moved ? '，整理 ' + moved + ' 个旧文件' : '') +
          (failed
            ? '，' + failed + ' 项未完成。' +
              (quota ? '应用空间不足，旧文件已保留' : '请核对目录冲突并同步后重试')
            : ''),
      )
    } finally {
      organizing = b.disabled = false
      b.innerHTML = title
    }
  }
  function invitation(ready) {
    if (deepLink && os.login && window.top === window && location.origin === 'https://flux.' + os.zone) {
      return `<h2>查看通知中的创作记录</h2>
        <p>此浏览器尚未连接 Flux。通过 BuckyOS 打开后，将回到这条记录。</p>
        <a class="btn primary" href="${esc('https://' + os.zone + dailyLink(deepLink))}">通过 BuckyOS 打开</a>`
    }
    return `<h2>每天，等一幅新画</h2>
        <p>${
      store
        ? '选一份配方持续创作，连载一个故事，或让 OOD 每天选一首诗，画成一幅画。'
        : '登录 BuckyOS 后，选择已同步的图片配方。即使关闭页面，OOD 也能按时创作并通知你。'
    }</p>
        ${store ? action('poetry', '每日诗画', 'book', ready ? '' : 'primary') : ''} ${
      ready && store
        ? action('new', '新建计划', 'plus', 'primary')
        : store ? '' : os.login
        ? button('account', '登录 BuckyOS', 'primary')
        : button('studio', '去创作台', 'primary')
    }
        ${!ready && store ? '<small>每日诗画使用已同步的场景。普通计划和故事连载需先同步一份图片配方。</small>' : ''}`
  }
  function draw(runtime) {
    const open = new Set([...host.querySelectorAll('details[open]')].map((n) => n.dataset.log))
    const ready = records().length > 0
    const completed = cards.flatMap(({ p, runs }) => {
      const r = runs.find((r) => r.day === today(p) && r.work)
      return r ? [{ p, r }] : []
    }).sort((a, b) => Number(!!b.r.episode) - Number(!!a.r.episode)).map(({ p, r }) => runCard(r, p, true))
    const noService = !store || runtime === 'unavailable'
    host.innerHTML = `<div class="line lib-head"><h1>持续创作</h1><div class="group">
      ${store ? action('refresh', '刷新', 'roll') : ''}
      ${store && cards.length ? action('poetry', '每日诗画', 'book') : ''}${
      ready && store && cards.length ? action('new', '新建计划', 'plus', 'primary') : ''
    }</div></div>
      ${noService && store ? '<p class="dl-error">暂时无法确认后台状态，请检查 OOD 应用服务。</p>' : ''}
      ${
      cards.length
        ? `${completed.length ? `<div class="dl-gallery">${completed.join('')}</div>` : ''}
        <div class="dl-count"><h2>我的计划</h2>${cards.length} 个计划 · 今天已生成 ${completed.length} 幅</div>
        <div class="dl-cards">${cards.map(card).join('')}</div>
        <div class="dl-files"><span>原图自动保存到「我的文件」<small>Apps / Flux / assets / Pictures</small></span>${
          records().some((r) => r.picture) ? action('archive', '整理作品目录', 'gallery') : ''
        }</div>`
        : `<section class="dl-invite paper">
          <div><span class="dl-symbol">${icon('loop')}</span>${invitation(ready)}</div>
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
  function updateArtwork(row) {
    if (!active || !row || !library?.priority.includes(row.id)) return
    for (const { p, runs } of cards) {
      if (row.id === p.source) {
        const thumb = host.querySelector(`.dl-plan[data-plan="${p.id}"] .dl-thumb`)
        if (thumb) thumb.innerHTML = planCover(p)
      }
      for (const r of runs) {
        if (!r.work || artId(r) !== row.id) continue
        const node = document.getElementById('run-' + r.image.id)
        if (!node) continue
        const expanded = new Set([...node.querySelectorAll('details[open]')].map((el) => el.dataset.log))
        const selected = node.classList.contains('dl-focus')
        node.outerHTML = runCard(r, p, node.classList.contains('dl-featured'))
        const next = document.getElementById('run-' + r.image.id)
        for (const el of next.querySelectorAll('details')) el.open = expanded.has(el.dataset.log)
        if (selected) next.classList.add('dl-focus')
      }
    }
  }
  function prioritizeArt() {
    const outputs = cards.flatMap(({ runs }) => runs.filter((r) => r.work))
      .sort((a, b) => b.day.localeCompare(a.day))
    const target = outputs.find((r) => r.image.id === deepLink)
    const latest = cards.map(({ runs }) => runs.find((r) => r.work)).filter(Boolean)
      .sort((a, b) => b.day.localeCompare(a.day))
    prioritize([...new Set([
      ...(target ? [artId(target)] : []),
      ...latest.map(artId),
      ...cards.map(({ p }) => p.source),
      ...outputs.map(artId),
    ])])
  }
  async function refresh(force = false) {
    if (refreshing && !force) return
    const seq = ++sequence
    if (!store) return draw()
    refreshing = true
    try {
      const status = fetch('./runtime.json', { cache: 'no-store', signal: AbortSignal.timeout(4000) })
        .then((r) => r.json()).then((r) =>
          ['ready', 'checking', 'starting'].includes(r.scheduler) ? r.scheduler : 'unavailable'
        ).catch(() => 'unavailable')
      const plans = await store.plans()
      if (seq !== sequence || !active) return
      const data = await Promise.all(plans.map(async (p) => ({ p, runs: await store.runs(p) })))
      const runtime = await status
      if (seq !== sequence || !active) return
      cards = data.sort((a, b) => b.p.since - a.p.since)
      const available = records()
      const key = [
        runtime === 'unavailable',
        Math.floor(Date.now() / 60000),
        !!available.length,
        available.some((r) => r.picture),
        ...cards.flatMap(({ p, runs }) => [p.rev.obj_id, ...runs.map((r) => r.rev.obj_id)]),
      ].join('/')
      if (force || key !== revision) {
        prioritizeArt()
        draw(runtime)
        for (const card of cards) void showAnswer(card, seq)
      }
      revision = key
    } catch (e) {
      if (seq !== sequence || !active) return
      host.innerHTML = `<section class="paper blank">暂时无法读取计划，请确认已登录且 OOD 在线。${
        action('refresh', '重试', 'roll')
      }</section>`
      revision = ''
      warn(e)
    } finally {
      if (seq === sequence) refreshing = false
    }
  }
  async function change(b) {
    const name = b.dataset.do
    if (name === 'archive') return archive(b)
    if (name === 'new') return create()
    if (name === 'poetry') return create(null, true)
    if (name === 'refresh') {
      void synchronize()
      return refresh(true)
    }
    const { p, runs } = cards.find((c) => c.p.id === b.closest('[data-plan]').dataset.plan)
    const r = runs.find((item) => item.id === b.closest('[data-run]')?.dataset.run)
    if (name === 'chapters') return readChapters(p, runs)
    if (name === 'pick') {
      await pickRoute(store, p, r, b.dataset.route)
      closePoll(r, '已在 Flux 选择下一章')
      toast('已选定下一章走向，下次创作时生效')
      return refresh(true)
    }
    if (name === 'edit') {
      const row = await store.source(p)
      return editor({
        rows: [row],
        row,
        store,
        preference,
        os,
        current: p,
        created: (updated) => {
          if (!updated.serial) closePoll(lastEpisode(p, runs), '已停止连载')
          toast('计划已保存，保留原有记录')
          void refresh(true)
        },
      })
    }
    if (name === 'share') return share(p.name, [r.card?.work ? r.card.id : r.image.id], r.caption)
    if (name === 'copy') {
      await copy(r.caption)
    return toast(r.poem ? '已复制全诗' : '已复制文案')
    }
    if (name === 'end') {
      if (
        !await ask(
          '结束创作计划？',
          '结束计划',
          '结束后无法恢复「' + p.name + '」。已保存的作品和记录会保留。',
          { glyph: 'loop', danger: true, note: '已提交的 AI 任务可能继续计费。' },
        )
      ) return
      await store.save({ ...p, status: 'ended', reason: '' })
      closePoll(lastEpisode(p, runs), '创作计划已结束')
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
      const auto = p.grant ? '完成后自动发布到 HomeStation（' + audiences[p.audience] + '）。' : ''
      if (
        !await ask(
          '立即创作？',
          '立即创作',
          '为「' + p.name + '」生成一幅作品，占用今天的创作次数。',
          { glyph: 'spark', detail: auto, note: '会调用 AI，可能产生费用。' },
        )
      ) return
      if (day !== today(p)) throw Error('创作日期已变化，请重新确认')
      if ((await store.plan(p))?.rev.obj_id !== p.rev.obj_id) throw Error('计划已更新，请重新确认设置')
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
    poetry: (id) => create(id, true),
    archive,
    deepLink,
    updateArtwork,
    enter(show) {
      active = show
      clearInterval(timer)
      if (!show) {
        prioritize([])
        return
      }
      if (focus) prioritize([focus])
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
