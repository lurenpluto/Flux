import { ask, copy } from './dialogs.js'
import { diagnosticText, modelTimeout } from './aicc.js'
import { icon } from './icons.js'
import { $, callDetails, esc, pressed } from './view.js'
import { breakdown, usageLabel } from './usage.js'
import { generate, source } from './recipe.js'
import { openSettings } from './settings.js'
import { describe, stages } from './preferences.js'
import { frameNotes, framePrompts, paintStage, plan, prepareFrame, restoreBatch, runFrame } from './batch.js'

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
  let trace, preparation = [], retries = []
  const failures = new WeakMap()
  const done = () => batch.items.filter((i) => i.done).length
  const complete = () => done() === batch.items.length
  const queued = () => batch.items.filter((i) => !i.done && !i.sent && !i.error)
  const row = (item) => library.rows.get(item.id)
  const batchChoice = () => batch.schema === 4 ? batch.choice : preference(paintStage(batch.recipe))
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
  function open(recipe, parent, name, applied = [], story) {
    if (story && batch) throw Error('已有生图任务，请收起分镜并先完成或结束上一组。')
    warn()
    if (batch) {
      if (!trace) {
        trace = callDetails(copy)
        trace.report({ step: '已恢复本机进度 · ' + done() + ' 张已保存' })
        for (const item of batch.items) {
          if (!item.error || item.done) continue
          trace.report({
            step: ['第 ' + (batch.items.indexOf(item) + 1) + ' 张', modelInfo(item)].filter(Boolean).join(' · '),
            taskId: item.taskId,
          })
          explainFailure(item)
        }
        const restored = trace
        os.usage.load(batch.items).catch(() => restored.report({ usageUnavailable: true })).finally(updateUsage)
      }
      progress()
    } else {
      preparation = applied
      retries = []
      trace = null
      compose(recipe, parent, name, story)
    }
    dialog.showModal()
    trace?.restoreScroll()
    updateDock()
  }

  function compose(d, parent, name, story) {
    const board = story?.board
    const stage = paintStage(d)
    const scoped = story?.routes ?? context.routes?.(d)
    const currentChoice = () => (scoped?.preference ?? preference)(stage)
    const image = source(d)
    let count = board?.shots.length ?? 1, choice = currentChoice()
    const series = [
      ...new Set((library?.records || []).filter((r) => r.kind === 'series').map((r) => r.name)),
    ]
    title.textContent = board ? story.poetry ? '确认生成诗画组图' : '确认生成故事系列' : '生成图片'
    body.innerHTML = `
      <div class="paint-source">
        ${image ? `<img src="${image}" alt="">` : icon('type')}
        <div><strong>${esc(board?.title || d.title)}</strong><p>${d.aspect} · ${d.lang === 'zh' ? '中文' : 'English'} · ${
      d.ref ? '将附上参考图' : '仅发送文字'
    }</p></div>
      </div>
      <button class="ai-plan" data-plan>${icon('settings')}<span></span><b>设置</b>${icon('next')}</button>
      <div class="paint-options">
        <label class="stack">作品自动保存到 · 系列名<input id="paint-name" maxlength="48" list="paint-names" placeholder="输入或选择系列名称">
        <datalist id="paint-names">${
      series.map((s) => `<option value="${esc(s)}"></option>`).join('')
    }</datalist></label>
        ${board ? `<button class="btn" data-back-story>返回修改分镜</button>` : `
        <div class="paint-count">生成数量<div class="seg">${
      [1, 2, 3, 4].map((n) => `<button data-count="${n}">${n === 1 ? '单张' : n + ' 张'}</button>`).join('')
    }</div></div>`}
      </div>
      <small class="paint-destination" aria-live="polite"></small>
      ${board ? `<p>每张使用独立提示词，并随作品保存整段 8 秒视频提示词。</p><ol class="board-list">${board.shots.map((shot, i) =>
        `<li><b>0${i + 1}</b><div><strong>${esc(shot.title)}</strong><p>${esc(shot.image)}</p></div></li>`
      ).join('')}</ol>` : `
      <label class="stack">画面提示词<textarea id="paint-text" rows="4" maxlength="12000"></textarea></label>
      <section id="sequence" hidden>
        <div class="line"><strong>系列变化</strong>
          <select id="story-mode" aria-label="系列变化"><option value="story">基础分镜</option><option value="same">同一提示词</option></select></div>
        <button class="btn small" data-plan-story>${icon('spark')}用 AI 编排故事分镜</button>
        <div class="frame-notes"></div>
      </section>`}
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
    if (board) {
      get('[data-back-story]').onclick = () => dialog.close()
      avoid.checked = !!story.options.negative
      names.oninput = () => story.options.name = names.value
      avoid.onchange = () => story.options.negative = avoid.checked
    } else base.value = generate(d)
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
      board || count === 1
        ? ['']
        : mode.value === 'same'
        ? Array(count).fill('')
        : [...fields.querySelectorAll('textarea')].map((i) => i.value)
    const preview = () => {
      const target = names.value.trim()
      get('.paint-destination').textContent = !target ? '请填写系列名。'
        : (series.includes(target) ? '追加到已有系列' : '新建系列') + '「' + target + '」 · 每张成功后保存图片和配方。'
      const text = framePrompts(d, base?.value, notes(), choice.skill, board).map(({ prompt }, i) =>
        `${i + 1} / ${count}\n${prompt}`
      )
      if (avoid.checked) text.push('负面提示词\n' + generate(d, 'negative'))
      allPrompts.textContent = text.join('\n\n')
      copyPrompts.textContent = '复制全部提示词'
    }
    const changeChoice = () => {
      choice = currentChoice()
      get('.skill-disclosure').hidden = !choice.skill
      get('[data-plan] span').textContent = stages[stage].title + ' · ' + describe(choice)
      preview()
    }
    get('[data-plan]').onclick = () => (scoped?.settings ?? settings)(stage, changeChoice)
    const drafts = new Map()
    const arrange = () => {
      warn()
      if (!board) get('#sequence').hidden = count === 1
      for (const el of dialog.querySelectorAll('[data-count]')) {
        pressed(el, Number(el.dataset.count) === count)
      }
      if (mode?.value === 'same') fields.innerHTML = '<p>每张独立生成，使用相同的配方与提示词。</p>'
      else if (mode) {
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
        ? '将依次调用 ' + count + ' 次，可能产生费用。无需另存配方。'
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
    if (mode) {
      mode.onchange = arrange
      get('[data-plan-story]').onclick = async () => {
        if (!$('#aiDock').hidden) return warn('已有 AI 创作结果或任务，请先处理后再规划分镜。')
        if (drafts.size && !await ask(
          '改用 AI 编排？', '改用 AI 编排', '你手写的分镜说明将被替换。', { glyph: 'story' },
        )) return
        const outline = base.value !== generate(d) ? base.value : d.idea
        if (outline.length > 1000) return warn('请把故事经过精简到 1000 字以内。')
        dialog.close()
        context.planStory({
          count, outline, negative: avoid.checked, name: names.value === d.title.slice(0, 48) ? '' : names.value,
        })
      }
    }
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
        if (JSON.stringify(choice) !== JSON.stringify(currentChoice())) {
          changeChoice()
          warn('生图设置已更新，请核对模型和提示词后再提交。')
          return
        }
        batch = plan(d, {
          name: names.value,
          base: base?.value,
          board,
          notes: notes(),
          choice, scene: !!scoped,
          parent,
          negative: avoid.checked,
        })
        if (!board) context.nameDraft(d, batch.name)
        story?.submitted()
        trace = callDetails(copy)
        body.oninput = null
        body.scrollTop = 0
        error = ''
        await run(queued(), choice)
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
  function explainFailure(item, info, waited) {
    const { key, taskId } = item
    const log = trace
    const index = batch.items.indexOf(item)
    const frame = '第 ' + (index + 1) + ' 张'
    const seconds = (ms) => (Math.max(0, ms) / 1000).toFixed(1) + ' 秒'
    function show(details, update = false) {
      const title = modelTimeout(details) ? '模型服务请求超时' : item.error
      const timing = details?.elapsedMs != null ? '任务耗时 ' + seconds(details.elapsedMs)
        : waited != null ? '本次等待 ' + seconds(waited) : ''
      const retry = details?.retried && 'AICC 已重试同一模型'
      const summary = [title, timing, retry].filter(Boolean).join(' · ')
      failures.set(item, summary)
      const node = get('[data-failure="' + index + '"]')
      if (node) node.textContent = summary
      const text = diagnosticText(details)
      if (update && text === diagnosticText(info)) {
        if (details.elapsedMs != null || retry) {
          log.report({ error: [frame, timing, retry].filter(Boolean).join(' · ') })
        }
        return
      }
      log.report({ error: [
        frame + ' · ' + summary,
        text && !summary.includes(text) ? text : '',
        /timed out after/i.test(details?.message || '') ? '服务报错中的超时值可能是配置上限，实际耗时以任务记录为准。' : '',
      ].filter(Boolean).join('\n') })
    }
    if (!item.failed || !taskId || !os.failureDetails) return show(info)
    const live = waited != null
    if (live) show(info)
    os.failureDetails(taskId).catch(() => undefined).then((record) => {
      if (trace !== log || !batch?.items.includes(item) || item.key !== key || item.done || item.taskId !== taskId) return
      if (record) show({ ...info, ...record }, live)
      else if (!live) show(info)
    })
  }
  function updateUsage() {
    const summary = get('.paint-usage')
    if (!summary || !batch) return
    const sent = batch.items.filter((item) => item.sent)
    const pending = busy && current?.sent && !os.usage.read(current)
    const reported = pending ? sent.filter((item) => item !== current) : sent
    const total = reported.length ? os.usage.summary(reported) : pending ? '等待用量回报' : '等待提交'
    summary.querySelector('strong').textContent = (complete() ? '生图合计' : '已提交 ' + sent.length + ' 张') +
      ' · ' + total + (pending && reported.length ? ' · 1 张处理中' : '')
    const extra = []
    if (preparation.length) extra.push('本页已应用的配方与提示词 · ' + usageLabel(preparation))
    if (retries.length) extra.push('已替换的生图请求 · ' + usageLabel(retries))
    if (reported.length && extra.length) {
      extra.push((pending ? '当前小计' : '本次创作合计') + ' · ' + os.usage.summary(reported, [...preparation, ...retries]))
    }
    summary.querySelector('small').textContent = extra.join('　')
    for (const node of dialog.querySelectorAll('[data-meter]')) {
      const item = batch.items[Number(node.dataset.meter)]
      const usage = os.usage.read(item)
      node.textContent = item.sent
        ? item === current && !usage ? '用量待回报' : [usageLabel([usage]), breakdown(usage)].filter(Boolean).join(' · ')
        : ''
    }
  }
  function progress() {
    title.textContent = busy ? (taking ? '正在取回' : '正在生成') : complete() ? '作品已保存' : '生图任务'
    const count = batch.items.length
    const waiting = queued()
    const stage = paintStage(batch.recipe)
    const next = batchChoice()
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
      <section class="paint-usage"><strong></strong><small></small></section>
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
            ${batch.board ? `<strong class="shot-title">${esc(batch.board.shots[i].title)}</strong>` : ''}
            <small>${esc(modelInfo(item))}</small>
            <div class="frame-usage" data-meter="${i}"></div>
            ${
          item.taskId ? `<details><summary>任务 ID</summary><code>${esc(item.taskId)}</code></details>` : ''
        }
            ${item.error ? `<p class="paint-error" data-failure="${i}">${esc(failures.get(item) || item.error)}</p>` : ''}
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
    get('.paint-usage').append(trace.el)
    updateUsage()
    trace.restoreScroll()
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
        complete() ? '已加入「我的系列」。可点击缩略图查看原图。'
          : batch.items.some((item) => item.failed && item.sent)
          ? '可在上方「设置」切换模型。重新生成可能再次计费。'
          : '取回已有任务不会再次调用模型。'
      }</p>
      <div class="group"><button class="btn" data-finish>${complete() ? '完成' : '结束本组'}</button>
      ${done() ? '<button class="btn" data-share-batch>' + icon('share') + '分享到 HomeStation</button>' : ''}
      ${done() ? '<button class="btn primary" data-series-view>查看系列</button>' : ''}
      ${
        waiting.length
          ? `<button class="btn primary" data-continue>继续生成 ${waiting.length} 张</button>`
          : ''
      }</div>`
    warn(error)
    const configure = get('[data-plan]')
    if (configure) configure.onclick = () => {
      if (batch.schema !== 4) return settings(stage, progress)
      openSettings(os, stage, batchChoice, async (_, choice) => {
        const next = { ...batch, choice }
        await db.keepRender(next)
        batch = next
      }, progress, [stage], '本组')
    }
    for (const el of dialog.querySelectorAll('[data-frame]')) {
      el.onclick = () => showWork(row(batch.items[Number(el.dataset.frame)]))
    }
    for (const el of dialog.querySelectorAll('[data-take]')) {
      el.onclick = () => run([batch.items[Number(el.dataset.take)]])
    }
    for (const el of dialog.querySelectorAll('[data-retry]')) {
      el.onclick = async () => {
        const item = batch.items[Number(el.dataset.retry)]
        const choice = batchChoice()
        if (item.sent && !await ask(
          '重新生成图片？', '重新生成', '将按当前' + stages[stage].title + '设置再次调用模型，可能再次收费。',
          {
            glyph: 'roll',
            detail: '上次 · ' + (item.actual || item.selected || describe(item.choice ?? batch.choice)) +
              '\n本次 · ' + describe(choice),
            note: item.failed ? '上次任务已失败。将使用原提示词和当前 Skill 重新提交。'
              : '如需找回上次生成的原图，请取消并选择「取回结果」。',
          },
        )) return
        if (item.sent) {
          retries.push(os.usage.read(item))
          if (!item.taskId) os.usage.clear(item)
        }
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
          trace.report({ phase: '已请求本张完成后暂停' })
          pause.disabled = true
          pause.textContent = '本张后暂停'
        }
      }
      tick()
    } else {
      get('[data-finish]').onclick = async () => {
        if (!complete() && !await ask(
          '结束本组生成？', '结束本组', '本机进度会清除，已保存的作品会保留。',
          { glyph: 'image', danger: true, note: '已提交给系统的任务可能仍会计费。' },
        )) return
        try {
          if (!complete()) await db.keepRender(null)
          batch = null
          dialog.close()
        } catch (e) {
          warn(e.message)
        }
      }
      if (done()) {
        get('[data-share-batch]').onclick = () =>
          context.share(batch.name, batch.items.filter((item) => item.done).map((item) => item.id))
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
  async function run(items, choice = batchChoice()) {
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
        failures.delete(item)
        start = Date.now()
        phase = item.sent ? '正在取回' : '正在准备'
        trace.report({
          step: '第 ' + (batch.items.indexOf(item) + 1) + ' 张 · ' + (taking ? '取回已有结果' : describe(item.choice)),
          phase, taskId: item.taskId,
        })
        progress()
        const info = await runFrame(batch, item, context, (patch) => {
          trace.report(patch)
          updateUsage()
          if (patch.phase) phase = patch.phase
          const el = get('#live-phase')
          if (el) {
            el.textContent = phase
            el.closest('article').querySelector('small').textContent = modelInfo(item)
          }
        })
        trace.report({ phase: item.done ? '本张已保存' : '本张未完成' })
        if (!item.done) {
          explainFailure(item, info, Date.now() - start)
          break
        }
      }
      if (complete()) await db.keepRender(null)
    } catch (e) {
      error = e.message || '无法保存进度'
      trace.report({ error })
    } finally {
      clearInterval(timer)
      busy = false
      if (complete()) trace.report({ phase: '生图合计 · ' + os.usage.summary(batch.items) })
      else if (stop) trace.report({ phase: '后续图片已暂停' })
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
