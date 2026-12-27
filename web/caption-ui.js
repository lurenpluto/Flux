import { copy } from './dialogs.js'
import { captionContent, captionPlan, readCaptions, voices } from './caption.js'
import { icon } from './icons.js'
import { describe } from './preferences.js'
import { shareRows } from './station.js'
import { usageLabel } from './usage.js'
import { callDetails, pressed } from './view.js'

export function captionWriter({ dialog, chosen, library, os, preference, settings, caption, signal }) {
  const get = (selector) => dialog.querySelector(selector)
  const panel = get('#caption-panel')
  const toggle = get('[data-caption-toggle]'), undo = get('[data-caption-undo]')
  panel.innerHTML = `
    <div class="caption-options">
      <label class="stack">创作素材<select id="caption-source">
        <option value="prompt">生图提示词</option>
        <option value="both">提示词 + 看图</option>
        <option value="image">只看图</option>
      </select></label>
      <label class="stack">文案风格<select id="caption-style">
        <option value="mix">三种风格</option>
        ${Object.entries(voices).map(([key, [title]]) => `<option value="${key}">${title}</option>`).join('')}
      </select></label>
    </div>
    <input id="caption-notes" maxlength="240" aria-label="补充要求" placeholder="补充要求（可选），例如用橘猫的口吻">
    <div class="line caption-plan"><span></span>
      <button class="text-link" data-caption-settings>${icon('settings')}设置</button></div>
    <div class="line caption-submit"><small></small>
      <button class="btn small primary" data-caption-run>${icon('spark')}生成 3 条</button></div>
    <details class="caption-material">
      <summary>查看发给 AI 的内容</summary>
      <p role="status"></p>
      <div hidden>
        <img alt="发送给视觉模型的缩略图" hidden>
        <textarea rows="5" readonly aria-label="发送给模型的文字"></textarea>
        <div class="line"><button class="text-link" data-caption-copy>复制任务</button>
          <a class="text-link" download="Flux-preview.jpg" hidden>下载缩略图</a></div>
      </div>
    </details>
    <div class="caption-progress" hidden><p role="status"></p></div>
    <div class="caption-drafts" hidden>
      <div class="seg" aria-label="备选文案"></div>
      <p></p>
      <button class="text-link" data-caption-apply>采用这条 ${icon('next')}</button>
    </div>`
  const source = get('#caption-source'), style = get('#caption-style'), notes = get('#caption-notes')
  const route = get('[data-caption-settings]'), run = get('[data-caption-run]')
  const progress = get('.caption-progress'), status = progress.querySelector('p')
  const drafts = get('.caption-drafts'), tabs = drafts.querySelector('.seg')
  const stage = () => source.value === 'prompt' ? 'caption' : 'captionVision'
  const material = get('.caption-material')
  const input = material.querySelector('textarea'), preview = material.querySelector('img')
  const download = material.querySelector('a'), copyTask = get('[data-caption-copy]')
  const planFor = (rows) => captionPlan(rows, source.value, style.value, notes.value)
  let choice, previous, pending, revision = 0
  signal.addEventListener('abort', () => pending?.abort(), { once: true })
  material.ontoggle = async () => {
    if (!material.open || signal.aborted) return
    const current = revision
    const result = material.querySelector('div'), message = material.querySelector('p')
    result.hidden = true
    message.textContent = '准备预览…'
    try {
      const plan = planFor(shareRows(chosen, library, false))
      const [text, image] = await captionContent(plan, choice.skill)
      if (signal.aborted || current !== revision || !material.open) return
      input.value = text.text
      preview.hidden = download.hidden = !image
      if (image) preview.src = download.href = 'data:image/jpeg;base64,' + image.source.data_base64
      copyTask.textContent = '复制任务'
      message.textContent = ''
      result.hidden = false
      material.scrollIntoView({ block: 'nearest' })
    } catch (e) {
      message.textContent = e.message
    }
  }
  copyTask.onclick = async () => {
    try {
      await copy(input.value, dialog)
      copyTask.textContent = '已复制'
    } catch (e) {
      copyTask.textContent = e.message
    }
  }
  function configure() {
    choice = preference(stage())
    get('.caption-plan span').textContent = (stage() === 'caption' ? '文案' : '看图文案') + ' · ' + describe(choice)
    const media = { prompt: '生图提示词', both: '提示词与缩略图', image: '缩略图' }
    get('.caption-submit small').textContent = chosen.length
      ? chosen.length + ' 张作品的' + media[source.value] + '，调用一次，可能计费。'
      : '请先选择图片。'
    run.disabled = !chosen.length || !!pending
  }
  function invalidate() {
    revision++
    material.open = false
    material.querySelector('div').hidden = true
    preview.removeAttribute('src')
    download.removeAttribute('href')
    input.value = ''
    drafts.hidden = true
    pending?.abort()
    if (!pending) {
      progress.hidden = true
      run.textContent = '生成 3 条'
    }
    configure()
  }
  function expand(open) {
    panel.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
    if (open) {
      if (JSON.stringify(choice) !== JSON.stringify(preference(stage()))) invalidate()
      panel.scrollIntoView({ block: 'nearest' })
    }
  }
  toggle.onclick = () => expand(panel.hidden)
  route.onclick = () => settings(stage(), invalidate)
  source.onchange = style.onchange = notes.oninput = invalidate
  function write(text) {
    caption.value = text
    caption.dispatchEvent(new Event('input'))
    caption.focus()
  }
  undo.onclick = () => {
    write(previous)
    undo.hidden = true
  }
  caption.addEventListener('input', () => { undo.hidden = true })
  function present(labels, texts) {
    const buttons = labels.map((label, i) => {
      const b = document.createElement('button')
      b.textContent = label
      b.onclick = () => {
        buttons.forEach((item) => pressed(item, item === b))
        drafts.querySelector('p').textContent = texts[i]
        get('[data-caption-apply]').onclick = () => {
          previous = caption.value
          expand(false)
          write(texts[i])
          undo.hidden = false
        }
      }
      return b
    })
    tabs.replaceChildren(...buttons)
    drafts.hidden = false
    buttons[0].click()
    if (!panel.hidden) drafts.scrollIntoView({ block: 'nearest' })
  }
  function feedback(message, failed = false) {
    status.textContent = message
    status.classList.toggle('share-error', failed)
  }
  run.onclick = async () => {
    if (pending || !chosen.length) return
    if (JSON.stringify(choice) !== JSON.stringify(preference(stage()))) {
      invalidate()
      progress.hidden = false
      return feedback('文案设置已更新，请确认后再生成。')
    }
    progress.hidden = false
    const trace = callDetails(copy)
    progress.replaceChildren(status, trace.el)
    pending = new AbortController()
    run.disabled = route.disabled = true
    run.textContent = '生成中…'
    const started = Date.now(), info = {}
    const elapsed = () => Math.floor((Date.now() - started) / 1000) + ' 秒'
    const update = () => feedback([info.phase, info.actual || info.selected, elapsed()].filter(Boolean).join(' · '))
    const timer = setInterval(update, 1000)
    const stop = () => clearInterval(timer)
    signal.addEventListener('abort', stop, { once: true })
    const report = (patch) => {
      if (signal.aborted) return
      trace.report(patch)
      Object.assign(info, patch)
      update()
    }
    try {
      const rows = shareRows(chosen, library, false)
      const plan = planFor(rows)
      report({ step: '分享文案 · ' + describe(choice), phase: '整理 ' + rows.length + ' 张作品' })
      const raw = await os.writeCaption(plan, report, choice, pending.signal)
      pending.signal.throwIfAborted()
      shareRows(rows, library, false)
      const texts = readCaptions(raw)
      report({ phase: '已生成 3 条备选文案' })
      feedback([info.actual || info.selected, elapsed(), usageLabel([info.usage])].filter(Boolean).join(' · '))
      present(plan.labels, texts)
    } catch (e) {
      if (signal.aborted) return
      const reason = pending.signal.aborted ? '选图或写作要求已变化，本次结果已忽略。' :
        e.message || '生成失败，请检查 AI 设置后重试。'
      trace.report({ error: reason })
      feedback(reason, true)
    } finally {
      stop()
      signal.removeEventListener('abort', stop)
      if (!signal.aborted) {
        pending = null
        route.disabled = false
        run.disabled = !chosen.length
        run.textContent = drafts.hidden ? '生成 3 条' : '再写 3 条'
      }
    }
  }
  return { selectionChanged: invalidate }
}
