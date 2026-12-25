import { copy } from './dialogs.js'
import { icon } from './icons.js'
import { $, esc, pressed } from './view.js'
import { generate, source } from './recipe.js'
import { describe, stages } from './preferences.js'
import { frameNotes, paintPrompt, paintStage, plan, prepareFrame, restoreBatch, runFrame } from './batch.js'

export async function renderer(context) {
  const { os, db, library, settings, preference, viewSeries, showWork } = context
  const dialog = $('#paint'), dock = $('#paintDock')
  const get = (s) => dialog.querySelector(s)
  let batch = await db?.pendingRender(),
    busy = false,
    taking = false,
    stop = false,
    current = null,
    phase = '',
    error = '',
    start = 0
  const done = () => batch.items.filter((i) => i.done).length
  const complete = () => done() === batch.items.length
  const queued = () => batch.items.filter((i) => !i.done && !i.sent && !i.error)
  const row = (item) => library.rows.get(item.id)
  if (batch) {
    batch = restoreBatch(batch)
    for (const item of batch.items) if (row(item)) item.done = true
    if (complete()) {
      await db.keepRender(null)
      batch = null
    }
  }
  const body = get('.paint-body')
  const title = get('h2')
  const footer = get('footer')
  const warning = get('.paint-error')
  function warn(text = '') {
    warning.textContent = text
    warning.hidden = !text
  }
  get('[data-hide]').onclick = () => dialog.close()
  function updateDock() {
    dock.hidden = !batch || dialog.open
    if (!batch) return
    dock.querySelector('span').textContent =
      (busy ? (taking ? '取回图片' : '生成图片') : complete() ? '已保存到系列' : '查看生图任务') + ' · ' +
      done() + ' / ' +
      batch.items.length
  }
  dock.onclick = () => open()
  dialog.onclose = () => {
    if (batch && !busy && complete()) batch = null
    updateDock()
  }
  updateDock()
  function open(recipe, parent, name) {
    warn()
    if (batch) progress()
    else compose(recipe, parent, name)
    dialog.showModal()
    updateDock()
  }

  function compose(d, parent, name) {
    const stage = paintStage(d)
    const image = source(d)
    let count = 1, choice = preference(stage)
    const series = [
      ...new Set((library?.records || []).filter((r) => r.kind === 'series').map((r) => r.name)),
    ]
    title.textContent = '生成图片'
    body.innerHTML = `
      <div class="paint-source">
        ${image ? `<img src="${image}" alt="">` : icon('type')}
        <div><strong>${esc(d.title)}</strong><p>${d.aspect} · ${d.lang === 'zh' ? '中文' : 'English'} · ${
      d.ref ? '将附上参考图' : '仅发送文字'
    }</p></div>
      </div>
      <button class="ai-plan" data-plan>${icon('settings')}<span></span><b>设置</b>${icon('next')}</button>
      <div class="paint-options">
        <label class="stack">保存到我的系列<input id="paint-name" maxlength="48" list="paint-names" placeholder="输入或选择系列名称">
        <datalist id="paint-names">${
      series.map((s) => `<option value="${esc(s)}"></option>`).join('')
    }</datalist></label>
        <div class="paint-count">生成数量<div class="seg">${
      [1, 2, 3, 4].map((n) => `<button data-count="${n}">${n === 1 ? '单张' : n + ' 张'}</button>`).join('')
    }</div></div>
      </div>
      <label class="stack">画面提示词<textarea id="paint-text" rows="4" maxlength="12000"></textarea></label>
      <section id="sequence" hidden>
        <div class="line"><strong>系列变化</strong>
          <select id="story-mode" aria-label="系列变化"><option value="story">连续分镜</option><option value="same">同一提示词</option></select></div>
        <div class="frame-notes"></div>
      </section>
      <label class="switch"><input type="checkbox" id="paint-avoid">附加负面提示词</label>
      <p class="skill-disclosure" hidden>Skill 正文会随完整提示词一同保存到作品，并同步到个人 OOD。</p>
      <details class="paint-preview"><summary>查看每张提交的完整提示词</summary><div></div><button class="btn small" data-copy-prompts>复制全部提示词</button></details>`
    footer.innerHTML = `<p></p><button class="btn primary" id="paint-start">${
      icon('spark')
    }<span></span></button>`
    const launch = get('#paint-start')
    const base = get('#paint-text')
    const mode = get('#story-mode')
    const avoid = get('#paint-avoid')
    const fields = get('.frame-notes')
    const names = get('#paint-name')
    names.value = (name || d.title).slice(0, 48)
    base.value = generate(d)
    const allPrompts = get('.paint-preview div')
    const copyPrompts = get('[data-copy-prompts]')
    copyPrompts.onclick = async () => {
      try {
        await copy(allPrompts.textContent, dialog)
        copyPrompts.textContent = '已复制'
      } catch (e) {
        warn(e.message)
      }
    }
    const notes = () =>
      count === 1
        ? ['']
        : mode.value === 'same'
        ? Array(count).fill('')
        : [...fields.querySelectorAll('textarea')].map((i) => i.value)
    const preview = () => {
      const text = notes().map((note, i) =>
        `${i + 1} / ${count}\n${paintPrompt(d, base.value, note, choice.skill).prompt}`
      )
      if (avoid.checked) text.push('负面提示词\n' + generate(d, 'negative'))
      allPrompts.textContent = text.join('\n\n')
      copyPrompts.textContent = '复制全部提示词'
    }
    const changeChoice = () => {
      choice = preference(stage)
      get('.skill-disclosure').hidden = !choice.skill
      get('[data-plan] span').textContent = stages[stage].title + ' · ' + describe(choice)
      preview()
    }
    get('[data-plan]').onclick = () => settings(stage, changeChoice)
    const drafts = new Map()
    const arrange = () => {
      warn()
      get('#sequence').hidden = count === 1
      for (const el of dialog.querySelectorAll('[data-count]')) {
        pressed(el, Number(el.dataset.count) === count)
      }
      if (mode.value === 'same') fields.innerHTML = '<p>每张独立生成，使用相同的配方与提示词。</p>'
      else {
        fields.innerHTML = frameNotes(d, count).map((note, i) =>
          `<label><span>0${i + 1}</span><textarea rows="2" aria-label="分镜 ${i + 1}" maxlength="500">${
            esc(drafts.get(i) ?? note)
          }</textarea></label>`
        ).join('')
        fields.querySelectorAll('textarea').forEach((el, i) => el.oninput = () => drafts.set(i, el.value))
      }
      const ready = !!os.user && !!db && !library.error
      launch.disabled = !ready && !os.login
      launch.querySelector('span').textContent = os.login ? '登录 BuckyOS' : '生成 ' + count + ' 张'
      get('footer p').textContent = ready
        ? '将依次调用 ' + count + ' 次，可能产生费用。每张完成后自动保存。'
        : !os.user
        ? '登录 BuckyOS 后即可生图。本地可编辑、复制提示词。'
        : '本机存储不可用，请检查后重试。'
      preview()
    }
    for (const el of dialog.querySelectorAll('[data-count]')) {
      el.onclick = () => {
        count = Number(el.dataset.count)
        arrange()
      }
    }
    mode.onchange = arrange
    body.oninput = preview
    changeChoice()
    arrange()
    launch.onclick = async () => {
      if (busy) return
      try {
        if (os.login) {
          await os.login()
          return
        }
        if (JSON.stringify(choice) !== JSON.stringify(preference(stage))) {
          changeChoice()
          warn('生图设置已更新，请核对模型和提示词后再提交。')
          return
        }
        batch = plan(d, {
          name: names.value,
          base: base.value,
          notes: notes(),
          choice,
          parent,
          negative: avoid.checked,
        })
        body.oninput = null
        body.scrollTop = 0
        error = ''
        await run(queued())
      } catch (e) {
        warn(e.message)
      }
    }
  }

  const modelInfo = (item) =>
    item.actual && item.selected && item.actual !== item.selected
      ? '请求模型 · ' + item.selected + '　实际模型 · ' + item.actual
      : item.actual
      ? '实际模型 · ' + item.actual
      : item.selected
      ? '预选 · ' + item.selected
      : ''
  function progress() {
    title.textContent = busy ? (taking ? '正在取回' : '正在生成') : complete() ? '作品已保存' : '生图任务'
    const count = batch.items.length
    const waiting = queued()
    const stage = paintStage(batch.recipe)
    const next = preference(stage)
    body.innerHTML = `<div class="line batch-head"><strong>${
      esc(batch.name)
    }</strong><span>已保存 ${done()} / ${count}</span></div>
      <p>${stages[stage].title} · ${batch.recipe.aspect}${
      busy ? ' · ' + esc(describe(current.choice ?? batch.choice)) : ''
    }</p>
      ${
      !busy && !complete()
        ? `<button class="ai-plan" data-plan>${icon('settings')}<span>新请求 · ${
          esc(describe(next))
        }</span><b>设置</b>${icon('next')}</button>`
        : ''
    }
      <progress max="${count}" value="${done()}"></progress>
      <div class="paint-grid" data-total="${count}">${
      batch.items.map((item, i) => {
        const saved = row(item)
        const active = current === item
        const state = item.done
          ? (saved?.deleted ? '已移除' : saved?.pending ? '已保存 · 待同步' : '已保存')
          : active
          ? phase
          : item.error
          ? '未完成'
          : item.sent
          ? '等待取回'
          : '未提交'
        return `<article class="paint-cell">
          ${
          saved?.cover
            ? `<button class="view-art" data-frame="${i}"><img src="${saved.cover}" alt="查看作品 ${
              i + 1
            }"></button>`
            : `<div class="placeholder ${active ? 'painting' : ''}">${
              icon(item.error ? 'roll' : 'image')
            }</div>`
        }
          <div><div class="line"><b>0${i + 1}</b><span ${active ? 'id="live-phase"' : ''}>${
          esc(state)
        }</span></div>
            <small>${esc(modelInfo(item))}</small>
            ${
          item.taskId ? `<details><summary>任务 ID</summary><code>${esc(item.taskId)}</code></details>` : ''
        }
            ${item.error ? `<p class="paint-error">${esc(item.error)}</p>` : ''}
          </div>
          ${
          !busy && !item.done && (item.error || item.sent)
            ? `<div class="group">
            ${item.sent && !item.failed ? `<button class="btn small" data-take="${i}">取回结果</button>` : ''}
            ${
              item.sent && !item.output && item.taskId && !item.failed
                ? '<button class="btn small" data-act="recover">找回图片</button>'
                : ''
            }
            <button class="btn small" data-retry="${i}">${item.sent ? '重新生成' : '重试'}</button></div>`
            : ''
        }
        </article>`
      }).join('')
    }</div>`
    footer.innerHTML = busy
      ? `<p id="paint-time" role="status"></p><div class="group">
      ${
        batch.items.length > 1
          ? `<button class="btn" id="pause" ${stop ? 'disabled' : ''}>${
            stop ? '本张后暂停' : '暂停后续'
          }</button>`
          : ''
      }
      <button class="btn" data-fold>收起</button></div>`
      : `<p>${
        complete() ? '已加入「我的系列」。可点击缩略图查看原图。' : '取回已有任务不会再次调用模型。'
      }</p>
      <div class="group"><button class="btn" data-finish>${complete() ? '完成' : '结束本组'}</button>
      ${done() ? '<button class="btn primary" data-series-view>查看系列</button>' : ''}
      ${
        waiting.length
          ? `<button class="btn primary" data-continue>继续生成 ${waiting.length} 张</button>`
          : ''
      }</div>`
    warn(error)
    const configure = get('[data-plan]')
    if (configure) configure.onclick = () => settings(stage, progress)
    for (const el of dialog.querySelectorAll('[data-frame]')) {
      el.onclick = () => showWork(row(batch.items[Number(el.dataset.frame)]))
    }
    for (const el of dialog.querySelectorAll('[data-take]')) {
      el.onclick = () => run([batch.items[Number(el.dataset.take)]])
    }
    for (const el of dialog.querySelectorAll('[data-retry]')) {
      el.onclick = () => {
        const item = batch.items[Number(el.dataset.retry)]
        const choice = preference(stage)
        if (
          item.sent && !globalThis.confirm(
            '将按当前' + stages[stage].title + '设置重新生成。\n上次 · ' +
              (item.actual || item.selected || describe(item.choice ?? batch.choice)) +
              '\n本次 · ' + describe(choice) +
              '\n会再次调用模型，可能再次收费。只找回原图请取消并选择取回结果。确认重新生成吗？',
          )
        ) return
        Object.assign(item, {
          key: crypto.randomUUID(),
          sent: false,
          failed: false,
          taskId: null,
          output: null,
          selected: null,
          actual: null,
        })
        run([item], choice)
      }
    }
    if (busy) {
      get('[data-fold]').onclick = () => dialog.close()
      const pause = get('#pause')
      if (pause) {
        pause.onclick = () => {
          stop = true
          pause.disabled = true
          pause.textContent = '本张后暂停'
        }
      }
      tick()
    } else {
      get('[data-finish]').onclick = async () => {
        if (
          !complete() &&
          !globalThis.confirm('结束本组并清除本机进度？已保存的作品会保留，已提交给系统的任务可能仍会计费。')
        ) return
        try {
          if (!complete()) await db.keepRender(null)
          batch = null
          dialog.close()
        } catch (e) {
          warn(e.message)
        }
      }
      if (done()) {
        get('[data-series-view]').onclick = () => {
          const name = batch.name
          if (complete()) batch = null
          dialog.close()
          viewSeries(name)
        }
      }
      if (waiting.length) get('[data-continue]').onclick = () => run(waiting)
    }
    updateDock()
  }
  function tick() {
    const time = get('#paint-time')
    if (time) {
      time.textContent = '本张 ' + Math.floor((Date.now() - start) / 1000) + ' 秒 · 收起后请保持页面打开'
    }
  }
  async function run(items, choice = preference(paintStage(batch.recipe))) {
    if (busy) return
    busy = true
    taking = items.length === 1 && items[0].sent
    error = ''
    stop = false
    const timer = setInterval(tick, 1000)
    try {
      for (const item of items) {
        if (stop) break
        current = item
        prepareFrame(batch, item, choice)
        delete item.error
        start = Date.now()
        phase = item.sent ? '正在取回' : '正在准备'
        progress()
        await runFrame(batch, item, context, (patch) => {
          if (patch.phase) phase = patch.phase
          const el = get('#live-phase')
          if (el) {
            el.textContent = phase
            el.closest('article').querySelector('small').textContent = modelInfo(item)
          }
        })
        if (!item.done) break
      }
      if (complete()) await db.keepRender(null)
    } catch (e) {
      error = e.message || '无法保存进度'
    } finally {
      clearInterval(timer)
      busy = false
      current = null
      progress()
    }
  }
  function match(taskId, objectId) {
    if (!batch || busy) return
    return batch.items.find((i) =>
      !i.done && i.sent && i.taskId === taskId && (!i.output || i.output.resource?.obj_id === objectId)
    )
  }
  return {
    open,
    match: (taskId, objectId) => match(taskId, objectId) ? batch.name : null,
    pickup: (taskId, objectId) => {
      const item = match(taskId, objectId)
      if (!item) return
      item.output = { resource: { kind: 'named_object', obj_id: objectId } }
      if (!dialog.open) open()
      run([item])
    },
    refresh: () => {
      if (!busy && batch && dialog.open) progress()
    },
  }
}
