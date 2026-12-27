import { openBook } from './poem-book.js'
import { matchPoem, poems } from './poems.js'
import { aspects, dimensions } from './catalog.js'
import { ask, close, copy, modal, toast } from './dialogs.js'
import { icon } from './icons.js'
import { openSettings } from './settings.js'
import { describe, stages } from './preferences.js'
import { subject } from './recipe.js'
import { poemGroups } from './story.js'
import {
  chooseVisual, composePoem, defaultPoetry, modes, poemFocus, poemLines, poemStyles,
  sceneFields, sceneFrom, sceneRules, sceneStages, sceneSummary,
} from './scenes.js'
import { $, button, esc, pressed } from './view.js'

const samples = poems.slice(0, 2).map((p) => [p.title, p.text])
const all = (selector) => [...document.querySelectorAll(selector)]
const selector = (key) => '#scene-' + key
const labels = (key) => key === 'idea' ? '解诗' : key === 'vary' ? '组画' : stages[key].title
const countText = (n) => n === 1 ? '整首一幅' : n + ' 幅组画'
const counts = [1, 2, 3, 4]
const options = (t) => `<div class="scene-options">
  <label class="stack">画幅<select id="scene-aspect">${aspects.map((a) =>
    `<option ${a === t.aspect ? 'selected' : ''}>${a}</option>`).join('')}</select></label>
  <label class="stack">分幅<select id="scene-count">${counts.map((n) =>
    `<option value="${n}" ${n === t.count ? 'selected' : ''}>${countText(n)}</option>`).join('')}</select></label>
</div>`
const readOptions = (t) => ({ ...t, aspect: $('#scene-aspect').value, count: Number($('#scene-count').value) })
const stylePicks = () => `<div class="tags style-picks">${poemStyles.map(([name], i) =>
  `<button data-paint-style="${i}">${name}</button>`).join('')}</div>`
function setupStyles(input) {
  const picks = all('[data-paint-style]')
  function refresh() {
    for (const b of picks) pressed(b, input.value === poemStyles[b.dataset.paintStyle][1])
  }
  for (const b of picks) b.onclick = () => {
    input.value = poemStyles[b.dataset.paintStyle][1]
    refresh()
  }
  input.oninput = refresh
  refresh()
}
const reference = (photo, selected) => photo ? `<label class="scene-ref switch">
  <input type="checkbox" id="scene-photo" ${selected ? 'checked' : ''}>
  <img alt="画风参考" src="${photo}"><span>附上这张参考图，仅借用画风和材质</span></label>` : ''
const summary = (t) => `<div class="scene-rules">${sceneRules(t).map(({ name, items }) =>
  `<div><b>${name}</b>${items.join('、')}</div>`).join('')}</div>`
const footer = (label) => `<div class="modal-actions">${button('close', '取消')}
  <button class="btn primary" id="scene-confirm">${label}</button></div>`
function confirm(action) {
  const b = $('#scene-confirm')
  b.onclick = async () => {
    b.disabled = true
    try {
      await action()
    } catch (e) {
      toast(e.message)
    } finally {
      b.disabled = false
    }
  }
}
function localSettings(os, ai, stage, after) {
  openSettings(os, stage, (k) => ai[k], (k, value) => { ai[k] = value }, after, sceneStages, '场景')
}

export function poetryUI({ os, library, preference, settings, current, apply, change, saved, sync, card, dailyPoem }) {
  const sessions = new WeakMap()
  const key = 'flux:poetry:' + (os.scope || 'local')
  const session = (d) => subject(d) && d.format === 'image' ? sessions.get(d) : null
  const remember = (d, next) => {
    if (!sessions.has(next) && session(d) && subject(next) === subject(d)) sessions.set(next, session(d))
  }
  function restoreSession(d, snapshot) {
    if (!subject(d)) return
    try {
      const meta = JSON.parse(sessionStorage.getItem(key))
      if (!meta || !snapshot || meta.snapshot !== snapshot || !counts.includes(meta.count)) return
      const row = library?.rows.get(meta.id)
      const same = row && row.kind === 'scene' && !row.deleted && row.date === meta.date
      const template = same ? structuredClone(row.template) : sceneFrom(d, meta.count)
      sessions.set(d, { template, count: meta.count, focus: meta.focus, title: meta.title,
        ...(same ? { id: row.id, name: row.name, date: row.date } : {}) })
    } catch {}
  }
  function routes(d) {
    const ai = session(d)?.template.ai
    if (!ai) return
    return {
      preference: (k) => ai[k] ?? preference(k),
      settings: (stage, after) => localSettings(os, ai, stage, after),
    }
  }
  function start(row, again = false, edit = false) {
    const d = current(), active = session(d)
    const reuse = again && active
    const meta = row ?? (reuse ? active : null)
    const t = structuredClone(row ? row.template : reuse ? sceneFrom(d, active.count, active.template) : defaultPoetry(d))
    const photo = row ? row.photo : d.photo
    const original = (!meta || edit) && subject(d)
    const sample = original ? [active?.title ?? d.title, subject(d)] : meta ? ['', ''] : samples[0]
    const fields = sceneFields.filter((k) => t.rules[k].mode === 'input' || (!meta && k === 'style'))
    modal(meta?.name ? '使用「' + meta.name + '」' : '诗画 · 写下原诗', `
      <div class="line poem-samples"><button class="btn small" id="poem-browse">${icon('book')}诗词库 · AI 推荐</button><div class="tags">${samples.map(([name], i) =>
        `<button data-poem-sample="${i}">${name}</button>`).join('')}<button id="poem-clear">清空</button></div></div>
      <label class="stack">诗题 · 默认为本次系列名<input id="poem-name" maxlength="48" placeholder="留空取首句" value="${esc(sample[0])}"></label>
      <label class="stack">原诗 · 每次输入<textarea id="poem-text" rows="4" maxlength="1000" placeholder="粘贴古诗、现代诗或短文，最多 1000 字">${esc(sample[1])}</textarea></label>
      ${meta ? summary(t) : ''}
      ${fields.map((k) => `<div class="scene-value"><label class="stack">${dimensions[k]}${meta ? ' · 本次填写' : ''}
        <textarea id="scene-${k}" rows="2" maxlength="1200">${esc(t.rules[k].text || '')}</textarea></label>
        ${k === 'style' ? stylePicks() : ''}</div>`).join('')}
      ${!meta ? '<button class="text-link" id="poem-use-style">沿用当前配方的画风</button>' : ''}
      ${photo && t.rules.style.mode === 'fixed' ? reference(photo, row || d.ref) : ''}
      ${options(t)}
      <p class="sub">原文将锁定，点诗句可选主景。先生成配方，再决定是否调用 AI。${t.ai ? '本次沿用场景的模型、策略和 Skill。' : ''}</p>
      ${footer('进入诗画')}`)
    if (edit) for (const k of fields) $(selector(k)).value = d.fields[k].zh
    if (fields.includes('style')) setupStyles($('#scene-style'))
    if (!meta) $('#poem-use-style').onclick = () => {
      $('#scene-style').value = d.fields.style.zh
      $('#scene-style').oninput()
    }
    let sampleTitle = !original && !meta
    const fill = ([name, text]) => {
      sampleTitle = !!name
      $('#poem-name').value = name
      $('#poem-text').value = text
      $('#poem-text').focus()
    }
    $('#poem-name').oninput = () => { sampleTitle = false }
    $('#poem-text').oninput = () => {
      if (sampleTitle) $('#poem-name').value = ''
      sampleTitle = false
    }
    for (const b of all('[data-poem-sample]')) b.onclick = () => fill(samples[b.dataset.poemSample])
    $('#poem-browse').onclick = () => openBook({
      os, photo, preference: (k) => t.ai?.[k] ?? preference(k),
      settings: (k, after) => t.ai?.[k] ? localSettings(os, t.ai, k, after) : settings(k, after),
      choose: (p) => fill([p.title, p.text]),
    })
    $('#poem-clear').onclick = () => fill(['', ''])
    confirm(() => {
      const inputs = Object.fromEntries(fields.map((k) => [k, $(selector(k)).value.trim()]))
      if (!meta) t.rules.style.text = inputs.style
      const template = readOptions(t)
      const recipe = composePoem(template, {
        text: $('#poem-text').value, title: $('#poem-name').value, inputs,
        photo: $('#scene-photo')?.checked ? photo : '',
      })
      sessions.set(recipe, { template, count: template.count, focus: -1, title: recipe.title,
        ...(meta ? { name: meta.name, id: meta.id, date: meta.date } : {}) })
      close()
      apply(recipe)
    })
  }

  function editor(row, after) {
    if (!library) return toast('本机存档不可用，请刷新后重试')
    const d = current(), active = session(d)
    const t = row ? row.template : active ? sceneFrom(d, active.count, active.template) : defaultPoetry(d)
    const photo = row ? row.photo : d.photo
    const ai = structuredClone(t.ai ?? Object.fromEntries(sceneStages.map((k) => [k, preference(k)])))
    const fixed = (k) => t.rules[k].mode === 'fixed'
    const values = (k) => t.rules[k].text ?? (row ? '' : d.fields[k].zh)
    modal(after ? '每日诗画 · 先定一个场景' : row ? '编辑诗画场景' : '存为我的场景', `
      <label class="stack">场景名<input id="scene-name" maxlength="48" placeholder="例如 · 水墨唐诗" value="${esc(row?.name ?? '')}"></label>
      <p class="sub">${after ? '每天自动换诗，整首一幅。固定项每天沿用，「每次输入」在下一步统一填写。' : '诗文每次输入，系列名随诗题更换。固定项会保存描述，自由项每次重新构思。'}</p>
      <div class="scene-policy">${sceneFields.map((k) => `
        <div><label class="stack">${dimensions[k]}<select id="rule-${k}">${Object.entries(modes).map(([mode, label]) =>
          `<option value="${mode}" ${mode === t.rules[k].mode ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
        <div class="scene-value" id="fixed-${k}" ${fixed(k) ? '' : 'hidden'}>
          <textarea aria-label="固定${dimensions[k]}" id="scene-${k}" rows="2" maxlength="1200" placeholder="固定的${dimensions[k]}描述">${esc(values(k))}</textarea>
          ${k === 'style' ? stylePicks() + reference(photo, row || d.ref) : ''}
        </div></div>`).join('')}</div>
      ${options(t)}
      <label class="switch"><input type="checkbox" id="scene-ai" ${t.ai ? 'checked' : ''}>保存独立的模型、策略与 Skill</label>
      <div id="scene-choices" ${t.ai ? '' : 'hidden'}></div>
      <p class="sub">${os.user ? '场景将同步到个人 OOD，保留旧版本。' : '本地模式，仅保存在当前浏览器。'}不会包含本次原诗、系列名或生成作品。</p>
      ${footer(after ? '同步场景并继续' : row ? '保存修改' : '保存场景')}`)
    if (after) {
      $('#scene-count').value = '1'
      $('#scene-count').disabled = true
    }
    for (const k of sceneFields) {
      const select = $('#rule-' + k)
      select.onchange = () => $('#fixed-' + k).hidden = select.value !== 'fixed'
    }
    setupStyles($('#scene-style'))
    const choices = $('#scene-choices')
    function showChoices() {
      choices.hidden = !$('#scene-ai').checked
      choices.innerHTML = sceneStages.map((k) =>
        `<button data-scene-ai="${k}"><span>${labels(k)}</span><b>${esc(describe(ai[k]))}</b>${icon('next')}</button>`
      ).join('') + '<p class="sub">会保存 Skill 正文，请勿写入凭证。关闭此项则跟随全局设置。</p>'
      for (const b of choices.querySelectorAll('button')) {
        b.onclick = () => localSettings(os, ai, b.dataset.sceneAi, showChoices)
      }
    }
    $('#scene-ai').onchange = showChoices
    showChoices()
    confirm(async () => {
      const rules = Object.fromEntries(sceneFields.map((k) => {
        const mode = $('#rule-' + k).value
        return [k, mode === 'fixed' ? { mode, text: $(selector(k)).value.trim() } : { mode }]
      }))
      const name = $('#scene-name').value.trim()
      if (!name) throw Error('请填写场景名')
      const template = { ...readOptions(t), rules, ai: $('#scene-ai').checked ? ai : null }
      const value = await library.saveScene({
        name, template, photo: rules.style.mode === 'fixed' && $('#scene-photo')?.checked ? photo : '',
      }, row)
      saved()
      if (row) gallery()
      else {
        close()
        if (after) return after(value.id)
        toast('场景「' + value.name + '」已保存，下次从「我的场景」打开即可使用')
      }
    })
  }

  function gallery() {
    const rows = library?.scenes || []
    modal('我的场景', `<div class="scene-new"><div>${icon('story')}<strong>诗画</strong>
      <p class="sub">从一首诗开始，选主景、读画意，绘一幅或一组。</p></div>
      <button class="btn primary small" id="poetry-new">开始诗画</button></div>
      <div class="line"><b>我的场景 · ${rows.length}</b>
      <button class="btn small" id="scene-new">${icon('plus')}新建场景</button></div>
      ${rows.map((row) => {
        const conflict = library.conflicts.has(row.id)
        const status = conflict ? '有冲突' : row.pending ? '待同步' : row.rev ? 'OOD · v' + row.rev.version : '仅本机'
        return `<article class="scene-card">
          <div class="line"><strong>${esc(row.name)}</strong><small>${status}</small></div>
          <p class="sub">诗画 · ${sceneSummary(row.template)}${row.photo ? ' · 附参考图' : ''}</p>
          ${summary(row.template)}
          ${row.rev ? `<details><summary>查看场景对象</summary><code>${esc(row.rev.obj_id)}</code>
            <button class="text-link" data-object>复制已同步的对象 ID</button></details>` : ''}
          <div class="group">
            <button class="icon" aria-label="移除场景" data-delete ${conflict ? 'disabled' : ''}>${icon('bin')}</button>
            ${row.rev && !row.pending && !conflict ? '<button class="btn small" data-daily-poem>每日诗画</button>' : ''}
            <button class="btn small" data-edit ${conflict ? 'disabled' : ''}>编辑</button>
            <button class="btn small primary" data-use>${conflict ? '解决冲突' : '使用场景'}</button>
          </div>
        </article>`
      }).join('') || '<p class="sub">还没有保存的场景。进入诗画后，点「存为场景」就能留下喜欢的画法。</p>'}`)
    $('#poetry-new').onclick = () => start()
    $('#scene-new').onclick = () => editor()
    all('.scene-card').forEach((card, i) => {
      const row = rows[i]
      const find = (s) => card.querySelector(s)
      find('[data-use]').onclick = () => library.conflicts.has(row.id) ? sync() : start(row)
      const daily = find('[data-daily-poem]')
      if (daily) daily.onclick = () => {
        close()
        dailyPoem(row.id)
      }
      find('[data-edit]').onclick = () => editor(row)
      if (row.rev) find('[data-object]').onclick = async () => {
        try {
          await copy(row.rev.obj_id)
          find('[data-object]').textContent = '已复制'
        } catch (e) { toast(e.message) }
      }
      find('[data-delete]').onclick = async () => {
        if (!await ask('移除场景？', '移除', '将从「我的场景」移除「' + row.name + '」。已保存的配方、作品和旧版对象会保留。', { glyph: 'bin', danger: true })) return
        try {
          await library.saveScene(null, row)
          saved()
          gallery()
        } catch (e) { toast(e.message) }
      }
    })
  }

  function render(d, snapshot) {
    const state = session(d)
    const box = $('#poetry')
    $('#studio').classList.toggle('in-poetry', !!state)
    box.hidden = !state
    $('.source').hidden = !!state
    pressed($('#poetry-mode'), !!state)
    pressed($('#free-mode'), !state)
    $('#save-scene').hidden = !state
    $('#scene-total').textContent = library?.scenes.length || ''
    const ai = $('[data-act=ai]'), other = $('[data-act=alternate]')
    const paint = $('[data-act=paint]')
    paint.lastChild.textContent = '生成图片'
    try {
      if (!state) sessionStorage.removeItem(key)
      else {
        const { count, id, date, focus, title } = state
        sessionStorage.setItem(key, JSON.stringify({ snapshot, count, id, date, focus, title }))
      }
    } catch {}
    if (!state) return
    ai.dataset.task = 'poem'
    ai.querySelector('span').textContent = '解诗'
    other.dataset.task = 'vary'
    other.querySelector('span').textContent = state.count > 1 ? '编排组画' : 'AI 润色'
    if (state.count > 1) paint.lastChild.textContent = '准备组画'
    const original = subject(d)
    const author = matchPoem(original)?.author
    const lines = poemLines(original)
    const groups = state.count === 1 ? [] : poemGroups(original, state.count)
    const exact = state.count > 1 && groups.length === state.count
    const focus = state.focus
    const active = state.count === 1
    const text = exact ? groups : lines
    const changeState = (next, patch) => {
      sessions.set(next, { ...state, ...patch })
      change(next)
    }
    const hint = active ? (focus >= 0 ? '已选主景 · 再点一次恢复全诗' : '点诗句选主景，也可以整首入画')
      : exact ? '按原文顺序分画，可在生图前逐幅调整' : '将由 AI 根据意象拆分为 ' + state.count + ' 幅'
    box.innerHTML = `
      <div class="line head"><h1>诗画</h1><div class="group">
        <button class="btn small" id="poem-switch">${icon('edit')}换一首</button>
        <button class="btn small" id="poem-design">${icon('type')}做诗卡</button>
      </div></div>
      <div class="paper poem-sheet">
        <div class="poem-page">
          <div class="poem-meta">${icon('lock')} 原文已锁定${author ? '　' + author : ''}</div>
          <h2>${esc(state.title || d.title)}</h2>
          <div class="poem-lines">${text.map((line, i) =>
            active ? `<button data-line="${i}" aria-pressed="${focus === i}"><span>${esc(line)}</span>${focus === i ? '<small>主景</small>' : ''}</button>`
              : `<div>${exact ? '<small>0' + (i + 1) + '</small>' : ''}${esc(line)}</div>`).join('')}</div>
          <p>${hint}</p>
        </div>
        <div class="poem-settings">
          <div class="line"><b>分幅</b><div class="seg" aria-label="诗画分幅">${counts.map((n) =>
            `<button data-layout="${n}" aria-pressed="${n === state.count}">${n === 1 ? '整首' : n + ' 幅'}</button>`).join('')}</div></div>
          <div class="line"><button class="poem-style" data-field="style">
            ${d.photo ? '<img src="' + d.photo + '" alt="风格参考">' : icon('style')}
            <span>${esc(d.fields.style.zh)}</span>${icon('down')}</button>
            <button class="btn small" id="poem-vary" ${sceneFields.every((k) => d.locks.includes(k)) ? 'disabled' : ''}>${icon('roll')}随机变化</button></div>
          <div class="poem-byline">${esc(state.name || '诗画')} · ${state.template.ai ? '场景 AI 设置' : '全局 AI 设置'} · ${d.aspect}</div>
        </div>
      </div>`
    $('#poem-design').onclick = () => card({ recipe: d, title: state.title })
    $('#poem-switch').onclick = () => start(null, true)
    for (const b of all('[data-line]')) b.onclick = () => {
      const i = Number(b.dataset.line) === focus ? -1 : Number(b.dataset.line)
      changeState(poemFocus(d, lines[i]), { focus: i })
    }
    for (const b of all('[data-layout]')) b.onclick = () => {
      const count = Number(b.dataset.layout)
      if (count !== state.count) changeState(focus < 0 ? { ...d } : poemFocus(d), { count, focus: -1 })
    }
    $('#poem-vary').onclick = () => change(roll(d))
    $('#poem-vary').title = '只变化未锁定的画风、构图、光色和氛围'
    for (const action of ['roll', 'lock']) {
      for (const k of ['story', 'scene']) {
        const b = $('#fields [data-key="' + k + '"][data-act="' + action + '"]')
        b.disabled = true
        b.title = k === 'story' ? '点「换一首」更换原诗' : '点诗句调整主景'
      }
    }
  }
  function roll(d, key) {
    const fields = { ...d.fields }
    for (const k of sceneFields) {
      if (d.locks.includes(k) || key && key !== k) continue
      fields[k] = chooseVisual(k, fields[k].zh)
    }
    return { ...d, fields, edits: {}, insight: '' }
  }
  $('#free-mode').onclick = () => {
    const d = current()
    if (session(d)) {
      const next = { ...d }
      sessions.set(next, null)
      change(next)
      toast('已切换到自由创作，保留当前配方。可解锁原文或更换素材。')
    }
  }
  $('#poetry-mode').onclick = () => { if (!session(current())) start() }
  $('#my-scenes').onclick = gallery
  $('#save-scene').onclick = () => editor()
  return { session, remember, routes, start, newScene: (after) => editor(null, after), restoreSession, render, roll,
    focus: (d) => poemLines(subject(d))[session(d)?.focus],
  }
}
