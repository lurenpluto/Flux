import { aspects } from './catalog.js'
import { ask, copy, download, modal } from './dialogs.js'
import { icon } from './icons.js'
import { videoTypes } from './media.js'
import { validate } from './objects.js'
import { describe } from './preferences.js'
import { generate, parseAnswer, scope, source } from './recipe.js'
import { breakdown, usageLabel } from './usage.js'
import { capabilities, direction, durations, modeFor, modes, noVideoModels, shotOf, timeline, validateVideoInput, videoPlan, videoWork } from './video.js'
import { $, callDetails, esc, showUsage } from './view.js'

const select = (id, label, values) => `<label>${label}<select id="film-${id}">${
  values.map(([v, text]) => `<option value="${v}">${text}</option>`).join('')
}</select></label>`
const sound = { auto: '自动', none: '静音', generate: '生成声音' }
const fee = (v) => v.cost ? ' · ' + v.cost.amount + ' ' + v.cost.currency : ''
const copyPrompt = async (btn, value) => {
  try {
    await copy(value, btn.closest('dialog'))
    btn.textContent = '已复制'
  } catch (e) {
    btn.textContent = e.message
  }
}

function script(d, aspect, seconds) {
  if (d.edits[scope(d)]) return generate(d)
  const at = (n) => Math.round(n * seconds * 10 / 8) / 10
  return generate({ ...d, aspect }).replace(/(\d+)–(\d+)(?=s| 秒)/g, (_, a, b) => at(a) + '–' + at(b))
    .replace(/^制作一段 8 秒/, '制作一段 ' + seconds + ' 秒')
    .replace(/^Create an 8-second/, (seconds === 8 ? 'Create an ' : 'Create a ') + seconds + '-second')
}

export async function filmStudio({ os, db, library, preference, settings, viewSeries, refresh }) {
  const dialog = $('#film'), dock = $('#filmDock'), title = $('#film-title')
  const get = (sel) => dialog.querySelector(sel)
  const body = get('.paint-body'), error = get('.paint-error'), footer = get('footer')
  let job = await db?.pendingRender('video'), busy = false, done, trace, phase, started, timer
  const save = (value) => db.keepRender(value, 'video')
  const message = (text = '') => {
    error.hidden = !text
    error.textContent = text
  }
  const reveal = () => {
    dock.hidden = true
    if (!dialog.open) dialog.showModal()
  }
  const updateDock = () => {
    dock.hidden = dialog.open || !job && !busy && !done
    dock.querySelector('span').textContent = busy ? phase : done ? '短片已保存' : '继续视频任务'
  }
  get('[data-film-fold]').onclick = () => dialog.close()
  dialog.onclose = () => {
    if (done) done = null
    updateDock()
  }
  dock.onclick = reveal
  function status() {
    const text = get('[data-timing]')
    if (text) text.textContent = phase + (busy ? ' · ' + Math.floor((Date.now() - started) / 1000) + ' 秒' : '')
    updateDock()
  }
  function report(patch) {
    trace.report(patch)
    if (patch.phase) phase = patch.phase
    status()
  }
  function waiting(label) {
    message()
    busy = true
    started = Date.now()
    footer.innerHTML = '<p role="status" data-timing></p><button class="btn" data-minimize>收起</button>'
    get('[data-minimize]').onclick = () => dialog.close()
    report({ phase: label })
    timer = setInterval(status, 1000)
  }
  function stop() {
    clearInterval(timer)
    busy = false
    body.inert = false
    updateDock()
  }
  function compose({ series, recipe, parent, preset, name }) {
    const rows = series ? library.records.filter((r) => r.name === series && r.picture) : []
    if (series && !rows.length) throw Error('请先在系列中生成图片')
    const d = recipe || rows[0].recipe
    const pool = rows.map(shotOf)
    const selected = preset ? preset.shots.map((s) => {
      const shot = pool.find((r) => r.id === s.id && r.work === s.work && r.file === s.file)
      if (!shot) throw Error('原分镜已移除或版本已变化，请从系列重新选片。')
      return Object.assign(shot, { motion: s.motion })
    }) : pool.filter((_, i) => rows[i].picture.batch === rows[0].picture.batch)
      .sort((a, b) => rows[pool.indexOf(a)].picture.index - rows[pool.indexOf(b)].picture.index)
    let emptyCatalog = false
    let focus = 0, pair = preset?.mode === 'pair', seconds = preset?.seconds ?? 8, manual = !!preset, choice, undo
    const mode = () => modeFor(selected.length || Number(!series && d.ref), pair)
    title.textContent = series ? '制作短视频' : modes[mode()]
    message()
    body.innerHTML = `
      ${series ? `<div class="line film-heading"><strong></strong><button data-film-pick-toggle class="btn small">${icon('image')}选择分镜</button></div>
        <section class="film-pool" hidden></section><div class="film-track"></div>
        <div class="line film-mode"></div>
        <section class="film-current">
          <div class="line"><strong></strong><div class="group">
            <button data-revert hidden class="btn small">撤销优化</button>
            <button data-direct class="btn small">${icon('spark')}优化运镜</button>
          </div></div>
          <textarea id="film-motion" aria-label="动作与运镜" rows="2" maxlength="2400"></textarea>
          <small>优化全部镜头会调用 1 次创意衍生模型，发送文字要求和分镜描述。</small>
        </section>` : d.ref ? `<div class="paint-source"><img src="${esc(source(d))}" alt="首帧"><p>以参考图作为起始画面</p></div>` : ''}
      <label class="film-notes">${series ? '贯穿全片的要求' : '视频提示词'}
        <textarea id="film-notes" rows="${series ? 2 : 6}" maxlength="12000" placeholder="描述画风、节奏或其他要求"></textarea>
      </label>
      <div class="film-controls stack">
        ${select('seconds', '时长', durations.map((n) => [n, n + ' 秒']))}
        ${select('aspect', '画幅', aspects.map((a) => [a, a]))}
        ${select('edge', '短边', [[0, '自动'], [720, '720p'], [1080, '1080p']])}
        ${select('audio', '声音', Object.entries(sound))}
      </div>
      <label class="film-name">保存到系列<input id="film-name" maxlength="48" value="${esc(name || series || d.title)}"></label>
      <div class="line ai-plan"><span></span><button class="btn small" data-config-film>${icon('settings')}视频设置</button></div>
      <section class="film-models" hidden><div class="line"><details><summary>可用视频模型</summary><div></div></details>
        <button class="text-link" data-check-models>刷新模型</button></div><p role="status"></p></section>
      <details class="handoff"><summary>完整提示词与素材选项</summary>
        <textarea rows="6" readonly id="film-prompt" aria-label="完整视频提示词"></textarea>
        <button class="btn small" data-script-copy>${icon('copy')}复制提示词</button>
        ${series ? '<label class="switch"><input id="film-compress" type="checkbox">改用压缩副本</label><p>默认使用 OOD 原图。遇到模型素材读取失败时，可改用 JPEG 副本。</p>' : ''}
      </details>`
    body.scrollTop = 0
    trace = callDetails(copy)
    body.append(trace.el)
    const notes = get('#film-notes'), aspect = get('#film-aspect'), duration = get('#film-seconds')
    const motion = get('#film-motion')
    aspect.value = d.aspect
    duration.value = seconds
    notes.value = preset?.notes ?? (series ? d.insight || d.fields.style[d.lang] || d.fields.style.zh : script(d, d.aspect, seconds))
    if (preset) {
      get('#film-audio').value = preset.audio
      get('#film-edge').value = preset.edge
      if (series) get('#film-compress').checked = preset.compressed
    }
    function preview() {
      const prompt = direction(selected, seconds, mode(), notes.value, d.lang)
      get('#film-prompt').value = prompt + (choice.skill ? '\n' + choice.skill.text.replaceAll('@', '@@') : '')
      get('[data-script-copy]').innerHTML = icon('copy') + '复制提示词'
    }
    function configure() {
      choice = preference('video')
      get('.ai-plan span').textContent = '视频模型 · ' + describe(choice)
      preview()
    }
    configure()
    const panel = get('.film-models')
    const reload = get('[data-check-models]')
    async function loadModels() {
      if (!os.user || reload.disabled) return
      reload.disabled = true
      if (get('[data-film-start]')) launch()
      const note = panel.querySelector('p'), details = panel.querySelector('details')
      try {
        const list = (await os.catalog('video', 'model')).flatMap((m) => m.variants)
        if (!panel.isConnected) return
        emptyCatalog = !list.length
        details.hidden = emptyCatalog
        details.querySelector('summary').textContent = '可用视频模型 · ' + list.length
        details.querySelector('div').innerHTML = list.map((m) =>
          '<p><b>' + esc(m.id) + '</b><br>' + esc(capabilities(m.video)) + '</p>').join('')
        note.textContent = emptyCatalog ? noVideoModels + ' 仍可复制提示词。' : ''
        if (emptyCatalog) get('.handoff').open = true
      } catch {
        if (!panel.isConnected) return
        emptyCatalog = false
        details.hidden = true
        note.textContent = '暂时无法读取视频模型目录，生成前仍会进行路由预检。'
      } finally {
        panel.hidden = false
        reload.disabled = false
        if (panel.isConnected && get('[data-film-start]')) launch()
      }
    }
    reload.onclick = loadModels
    get('[data-config-film]').onclick = () => settings('video', () => {
      configure()
      loadModels()
    })
    get('[data-script-copy]').onclick = (e) => copyPrompt(e.currentTarget, get('#film-prompt').value)
    notes.oninput = () => {
      manual = true
      preview()
    }
    duration.onchange = aspect.onchange = () => {
      seconds = Number(duration.value)
      if (!series && !manual) notes.value = script(d, aspect.value, seconds)
      draw()
    }
    function move(from, to) {
      if (!selected[from] || !selected[to]) return
      selected.splice(to, 0, selected.splice(from, 1)[0])
      focus = to
      draw()
    }
    function toggle(shot) {
      const index = selected.indexOf(shot)
      if (index < 0 && selected.length >= 4) return message('最多 4 张，请先移除一张分镜')
      if (index >= 0) selected.splice(index, 1)
      else selected.push(shot)
      focus = index < 0 ? selected.length - 1 : Math.max(0, Math.min(focus, selected.length - 1))
      pair = false
      message()
      draw()
    }
    if (series) {
      const picker = get('.film-pool')
      picker.innerHTML = pool.map((s, i) => `<button data-film-pick="${i}">
        <img loading="lazy" src="${rows[i].cover}" alt="">${esc(s.title)}
      </button>`).join('')
      picker.querySelectorAll('button').forEach((b, i) => b.onclick = () => toggle(pool[i]))
    }
    function draw() {
      preview()
      if (!series) return
      const count = selected.length
      get('.film-heading strong').textContent = count ? modes[mode()] + ' · ' + count + ' 张' : '选择 1 至 4 张分镜'
      const picker = get('.film-pool')
      picker.hidden = count ? picker.hidden : false
      picker.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', selected.includes(pool[i])))
      const track = get('.film-track')
      track.hidden = !count
      track.innerHTML = timeline(selected, seconds).map((s, i) => `<article draggable="true">
        <button data-shot="${i}" aria-pressed="${i === focus}" title="${esc(s.title)}">
          <img draggable="false" src="${rows[pool.indexOf(selected[i])].cover}" alt="${esc(s.title)}">
          <b>${i + 1}</b><span>${pair ? i ? '尾帧' : '首帧' : s.start + '–' + s.end + ' s'}</span>
        </button>
        <button class="film-remove" aria-label="移除第 ${i + 1} 镜">${icon('x')}</button>
      </article>`).join('')
      let dragging
      track.querySelectorAll('article').forEach((tile, i) => {
        tile.querySelector('[data-shot]').onclick = () => {
          focus = i
          draw()
          get('[data-shot="' + i + '"]').focus()
        }
        tile.querySelector('.film-remove').onclick = () => toggle(selected[i])
        tile.ondragstart = (e) => {
          dragging = i
          e.dataTransfer.setData('text/plain', String(i))
        }
        tile.ondragover = (e) => e.preventDefault()
        tile.ondrop = (e) => {
          e.preventDefault()
          move(dragging, i)
        }
      })
      const controls = get('.film-mode')
      controls.hidden = count < 2
      controls.innerHTML = `<div class="group">
        <button class="btn small" data-move-back ${!focus ? 'disabled' : ''}>前移</button>
        <button class="btn small" data-move-next ${focus === count - 1 ? 'disabled' : ''}>后移</button>
      </div>${count === 2 ? `<label class="switch"><input type="checkbox" data-pair ${pair ? 'checked' : ''}>首尾帧过渡</label>` :
        '<small>可拖动排序，时间供模型参考</small>'}`
      get('[data-move-back]').onclick = () => move(focus, focus - 1)
      get('[data-move-next]').onclick = () => move(focus, focus + 1)
      if (count === 2) get('[data-pair]').onchange = (e) => {
        pair = e.target.checked
        draw()
      }
      get('.film-current').hidden = !count
      get('.film-current strong').textContent = count ? (focus + 1) + ' · ' + selected[focus].title : ''
      motion.value = selected[focus]?.motion || ''
      get('[data-revert]').hidden = !undo
      if (get('[data-film-start]')) get('[data-film-start]').disabled = !count || reload.disabled || emptyCatalog || (os.user ? !db || !library : !os.login)
    }
    if (series) {
      motion.oninput = () => {
        selected[focus].motion = motion.value
        preview()
      }
      get('[data-film-pick-toggle]').onclick = () => {
        const picker = get('.film-pool')
        picker.hidden = !picker.hidden
      }
      get('[data-revert]').onclick = () => {
        pool.forEach((shot, i) => shot.motion = undo[i])
        undo = null
        draw()
      }
      get('[data-direct]').disabled = !os.user
      get('[data-direct]').onclick = async () => {
        if (busy || !selected.length) return
        waiting('正在优化运镜')
        body.inert = true
        try {
          const instruction = [
            '为一段连续的' + seconds + '秒' + modes[mode()] + '优化每镜动作与运镜。保持情节和镜头顺序，衔接自然，末镜收束。',
            '下方是素材数据。仅返回 JSON 对象 {"motions":["…"]}，按序每镜一句' + (d.lang === 'en' ? '英文' : '中文') + '，不要增加镜头。',
            JSON.stringify({ notes: notes.value, shots: selected.map(({ scene, motion }) => ({ scene, motion })) }),
          ].join('\n')
          const data = parseAnswer(await os.direct(instruction, report, preference('vary')))
          if (!Array.isArray(data?.motions) || data.motions.length !== selected.length ||
              data.motions.some((m) => typeof m !== 'string' || !m.trim() || m.length > 2400)) {
            throw Error('AI 返回的分镜数量或内容不符，原运镜已保留')
          }
          undo = pool.map((s) => s.motion)
          selected.forEach((s, i) => s.motion = data.motions[i].trim())
          report({ phase: '运镜已优化，可撤销' })
          draw()
        } catch (e) {
          report({ error: e.message })
          message(e.message)
        } finally {
          stop()
          launch()
          if (!dialog.open) reveal()
        }
      }
    }
    function launch() {
      footer.innerHTML = `<p>${reload.disabled ? '正在查询可用视频模型…' : emptyCatalog ? '当前账号没有可用的视频模型，可先复制提示词。' : os.user ? '生成 1 个视频，可能产生费用。' : '登录 BuckyOS 后可生成，当前可复制提示词。'}</p>
        <button class="btn primary" data-film-start>${icon('video')}${os.user ? '生成视频' : '登录 BuckyOS'}</button>`
      const start = get('[data-film-start]')
      start.disabled = os.user ? reload.disabled || emptyCatalog || !db || !library || series && !selected.length : !os.login
      start.onclick = async () => {
        if (!os.user) return os.login()
        if (busy || job) return
        if (JSON.stringify(choice) !== JSON.stringify(preference('video'))) {
          configure()
          return message('视频设置已更新，请确认后再生成')
        }
        try {
          const shots = selected.map((s) => {
            const row = library.rows.get(s.id)
            if (!row || row.deleted || row.pending || (s.work && row.rev?.obj_id !== s.work)) {
              throw Error('分镜已变化或尚未同步，请同步后重新选片')
            }
            return { ...shotOf(row), motion: s.motion }
          })
          job = videoPlan(shots.length ? library.rows.get(shots[0].id).recipe : d, {
            name: get('#film-name').value, shots, pair, notes: notes.value, seconds, aspect: aspect.value,
            audio: get('#film-audio').value, edge: Number(get('#film-edge').value), parent, choice,
            compressed: get('#film-compress')?.checked,
          })
          await run(launch)
        } catch (e) {
          message(e.message)
        }
      }
    }
    launch()
    draw()
    reveal()
    loadModels()
  }
  function revisit(record, input) {
    return {
      series: input.shots.length ? library.rows.get(input.shots[0].id)?.name || record.name : '',
      name: record.name, recipe: record.recipe, parent: record.rev?.obj_id ?? record.parent, preset: input,
    }
  }
  function summary(record, v) {
    title.textContent = done ? '视频已保存' : busy ? '正在生成视频' : '视频任务'
    body.inert = false
    body.innerHTML = `<section class="film-summary">
      <strong>${esc(record.name)} · ${modes[v.mode]}</strong>
      <p>${v.shots.length ? v.shots.length + ' 张分镜 · ' : ''}${v.seconds} 秒 · ${v.aspect} · ${sound[v.audio]}</p>
      <p>${esc(record.actual ? '实际模型 · ' + record.actual : record.selected ? '预选模型 · ' + record.selected : '等待模型回报')}</p>
      ${record.taskId ? `<p>任务 ID · ${esc(record.taskId)}</p>` : ''}
      ${busy ? '<progress aria-label="正在处理"></progress>' : `<p>${esc(usageLabel([record.usage]) + fee(record))}</p>
        <p>${esc(breakdown(record.usage))}</p>`}
      </section>
      <details><summary>本次视频提示词</summary><p class="art-prompt">${esc(v.prompt)}</p></details>`
    body.append(trace.el)
    trace.restoreScroll()
    body.scrollTop = 0
  }
  function resume() {
    summary(job, job.input)
    footer.innerHTML = `<p>取回只查询本次任务，不会重新生成。</p>
      <div class="group"><button class="btn" data-discard>返回编辑</button>
      <button class="btn primary" data-resume>取回结果</button></div>`
    get('[data-resume]').onclick = () => run()
    get('[data-discard]').onclick = async () => {
      if (!await ask(
        '放弃取回视频？', '放弃并返回', '返回编辑会清除本机的取回记录。',
        { glyph: 'video', danger: true, note: '已提交的任务可能仍在运行并计费。' },
      )) return
      try {
        const draft = revisit(job, job.input)
        await save(null)
        job = null
        try {
          compose(draft)
        } catch (e) {
          dialog.close()
          modal('无法恢复分镜', '<p>' + esc(e.message) + '</p>')
        }
      } catch (e) {
        message(e.message)
      }
    }
  }
  async function run(launch) {
    if (busy) return
    waiting(job.sent ? '正在取回任务' : '预检视频请求')
    body.inert = true
    if (job.sent) summary(job, job.input)
    try {
      const result = await os.film(job, report, async (next) => {
        await save(next)
        summary(next, next.input)
      })
      report({ phase: '保存到我的系列' })
      const row = validate(videoWork(job, result))
      await library.edit(row)
      done = row.id
      job = null
      refresh()
      await save(null).catch((e) => message(e.message))
      stop()
      report({ phase: '视频已保存' })
      summary({ ...row.video, name: row.name }, row.video)
      footer.innerHTML = `<p>已保存至「${esc(row.name)}」</p><div class="group">
        <button class="btn" data-view-film>查看系列</button>
        <button class="btn primary" data-play-film>${icon('video')}播放视频</button></div>`
      get('[data-view-film]').onclick = () => {
        dialog.close()
        viewSeries(row.name)
      }
      get('[data-play-film]').onclick = () => {
        dialog.close()
        play(library.rows.get(row.id))
      }
    } catch (e) {
      stop()
      report({ error: e.message })
      message(e.message)
      if (job?.sent) resume()
      else if (launch) {
        job = null
        launch()
        if (!dialog.open) reveal()
      }
    }
  }
  async function play(row) {
    const v = row.video
    modal(row.name, `<div class="art-layout">
      <div class="art-view"><video controls playsinline poster="${row.cover}"></video></div>
      <section class="art-info">
        <h3>${modes[v.mode]} · ${Number(v.duration.toFixed(2))} 秒</h3>
        <p>${v.width} × ${v.height} · ${videoTypes[v.mime].toUpperCase()} · 请求 ${v.seconds} 秒</p>
        <p data-file-state role="status">正在读取视频…</p>
        <p>${esc(v.actual ? '实际模型 · ' + v.actual : '模型设置 · ' + describe(v.route))}${esc(fee(v))}</p>
        ${v.skill ? `<p>Skill · ${esc(v.skill)}</p>` : ''}
        <section class="usage-panel" hidden></section>
        ${v.shots.length ? `<details class="record-info"><summary>来源分镜 · ${v.shots.length} 张</summary>
          ${v.shots.map((s, i) => `<p>${i + 1} · ${esc(s.title)}</p><code>${esc(s.work)}</code>`).join('')}</details>` : ''}
        <strong>视频提示词</strong><p class="art-prompt">${esc(v.prompt)}</p>
        ${v.taskId ? `<div class="record-info">任务 ID<code>${esc(v.taskId)}</code></div>` : ''}
      </section></div>
      <div class="modal-actions">
        <button class="btn" data-revisit>继续创作</button>
        <button class="btn" data-copy-film>${icon('copy')}复制提示词</button>
        <button class="btn primary" data-download-film disabled>${icon('out')}下载原片</button>
      </div>`)
    const popup = $('#popup'), player = $('#body video'), state = $('[data-file-state]')
    popup.className = 'art-dialog'
    $('[data-revisit]').onclick = () => {
      if (job || busy || done) {
        state.textContent = '请先回到右下角的视频面板处理当前任务。'
        return
      }
      try {
        compose(revisit(row, v))
        popup.close()
      } catch (e) {
        state.textContent = e.message
      }
    }
    $('[data-copy-film]').onclick = (e) => copyPrompt(e.currentTarget, v.prompt)
    showUsage($('#body .usage-panel'), os.usage, [row])
    const button = $('[data-download-film]')
    let url, closed = false
    popup.addEventListener('close', () => {
      closed = true
      player.pause()
      player.removeAttribute('src')
      player.load()
      if (url) URL.revokeObjectURL(url)
    }, { once: true })
    try {
      const blob = row.original || await os.remote.original(row.file)
      if (closed || !player.isConnected) return
      url = URL.createObjectURL(blob)
      player.src = url
      state.textContent = (blob.size / 1048576).toFixed(2) + ' MiB · ' + (row.pending ? '等待同步' : '已保存在 OOD')
      button.disabled = false
      button.onclick = () => download(url, row.name + '.' + videoTypes[v.mime])
    } catch (e) {
      state.textContent = e.message
    }
  }
  if (job) {
    if (job.schema !== 'flux.video-task.v1' || !job.sent) throw Error('视频任务记录无效')
    validateVideoInput(job.input)
    if (library.rows.has(job.id)) {
      job = null
      await save(null)
    } else {
      trace = callDetails(copy)
      trace.report(job)
      resume()
      updateDock()
    }
  }
  return {
    play,
    open: (options) => busy || job || done ? reveal() : compose(options),
  }
}
