import { copy } from './dialogs.js'
import { icon } from './icons.js'
import { imageData } from './platform.js'
import { dailyPoem, findPoems, poems, readPicks, suggestBrief, suggestFormat } from './poems.js'
import { describe, withSkill } from './preferences.js'
import { usageLabel } from './usage.js'
import { $, callDetails, esc, pressed } from './view.js'

export function openBook({ os, settings, preference, photo, choose }) {
  const box = $('#poem-book')
  const themes = ['春日', '夏日', '秋日', '冬雪', '山水', '月夜', '烟雨', '花鸟', '怀远', '送别']
  const today = dailyPoem()
  box.innerHTML = `
    <div class="line book-head">
      <h2 id="book-title">诗词库</h2>
      <div class="seg">
        <button id="book-browse">精选 ${poems.length} 首</button>
        <button id="book-ai">${icon('spark')}AI 推荐</button>
      </div>
      <button class="icon" id="book-close" aria-label="关闭诗词库">${icon('x')}</button>
    </div>
    <div class="book-body">
      <section class="book-index">
        <div id="book-filter">
          <input type="search" id="book-search" aria-label="搜索诗词" placeholder="搜诗题、作者、诗句或意象" maxlength="100">
          <div class="tags">${['', ...themes].map((tag) =>
            `<button data-theme="${tag}">${tag || '全部'}</button>`).join('')}</div>
        </div>
        <div id="book-guide" hidden>
          <label class="stack">想画什么样的意境？
            <textarea rows="2" maxlength="300" id="book-wish" placeholder="如，想画一场安静的雨，有江、有船，带一点思乡"></textarea>
          </label>
          ${photo ? `<label class="switch"><input id="book-look" type="checkbox"><img src="${esc(photo)}" alt="配诗参考">附图选诗 · 发送缩略图</label>` : ''}
          <button class="text-link" id="book-model"></button>
          <p class="sub">推荐会消耗系统 AI 用量，只从这 ${poems.length} 首中选诗。</p>
          <button class="btn primary" id="book-run">${icon('spark')}请 AI 选诗</button>
          <p id="book-progress" role="status"></p>
          <div id="book-trace"></div>
          <details id="book-external"><summary>使用外部模型</summary>
            <p class="sub">复制目录与偏好，按需另附参考图。将模型返回的 JSON 粘贴到下方。</p>
            <button class="text-link" id="book-copy-task">复制选诗任务</button>
            <textarea id="book-result" rows="2" maxlength="12000" aria-label="选诗结果" placeholder="粘贴 JSON"></textarea>
            <button class="btn small" id="book-apply">读取推荐</button>
          </details>
          <p class="book-error" role="alert"></p>
        </div>
        <div id="book-list"></div>
      </section>
      <section class="book-page">
        <article></article>
        <div class="group">
          <button class="btn small" id="book-copy">${icon('copy')}复制</button>
          <button class="btn primary" id="book-use">选用这首${icon('next')}</button>
        </div>
      </section>
    </div>`
  const browse = $('#book-browse'), ai = $('#book-ai'), filter = $('#book-filter'), guide = $('#book-guide')
  const list = $('#book-list'), page = box.querySelector('article'), search = $('#book-search')
  const run = $('#book-run'), wish = $('#book-wish'), look = $('#book-look'), route = $('#book-model')
  const progress = $('#book-progress'), traceBox = $('#book-trace'), error = box.querySelector('.book-error')
  const result = $('#book-result'), apply = $('#book-apply'), copyPoem = $('#book-copy'), use = $('#book-use')
  let selected, tag = '', picks = [], controller
  function select(p) {
    selected = p
    for (const b of list.children) pressed(b, b.dataset.poem === p.id)
    copyPoem.innerHTML = icon('copy') + '复制'
    page.innerHTML = `
      <span>${p.reason ? '为你推荐' : p === today ? '今日一诗' : p.tags.join(' · ')}</span>
      <h3>${p.title}</h3><small>${p.author}</small>
      <p>${p.text}</p>
      ${p.reason ? '<div class="book-note">' + icon('spark') + esc(p.reason) + '</div>' : ''}`
    page.scrollTop = 0
  }
  function show(items) {
    use.disabled = copyPoem.disabled = !items.length
    list.innerHTML = items.map((p) => `<button data-poem="${p.id}">
      <b>${p.title}</b><small>${p.author}</small>
      <span>${p.text.split('\n')[0]}</span></button>`).join('')
    list.scrollTop = 0
    if (!items.length) {
      page.innerHTML = '<p>' + (guide.hidden ? '没有找到，试试其他诗句或意象' : '写下偏好，让 AI 为你挑选诗词') + '</p>'
      return
    }
    Array.from(list.children).forEach((b, i) => b.onclick = () => select(items[i]))
    select(items[0])
  }
  function filterList() {
    for (const b of filter.querySelectorAll('button')) pressed(b, b.dataset.theme === tag)
    const rows = findPoems(search.value, tag)
    show(rows.includes(today) ? [today, ...rows.filter((p) => p !== today)] : rows)
  }
  function mode(suggest) {
    filter.hidden = suggest
    guide.hidden = !suggest
    pressed(ai, suggest)
    pressed(browse, !suggest)
    if (suggest) show(picks)
    else filterList()
  }
  search.oninput = filterList
  for (const b of filter.querySelectorAll('button')) b.onclick = () => {
    tag = tag === b.dataset.theme ? '' : b.dataset.theme
    filterList()
  }
  browse.onclick = () => mode(false)
  ai.onclick = () => mode(true)
  copyPoem.onclick = async () => {
    try {
      await copy(selected.title + ' · ' + selected.author + '\n' + selected.text, box)
      copyPoem.textContent = '已复制'
    } catch { copyPoem.textContent = '请手动复制' }
  }
  use.onclick = () => {
    box.close()
    choose(selected)
  }
  const stage = () => look?.checked ? 'vision' : 'idea'
  const brief = () => suggestBrief(wish.value, look?.checked)
  function model() {
    route.textContent = (look?.checked ? '识图' : '拆解想法') + ' · ' + describe(preference(stage())) + ' ›'
  }
  if (look) look.onchange = model
  route.onclick = () => settings(stage(), model)
  model()
  $('#book-copy-task').onclick = async (e) => {
    const b = e.currentTarget
    try {
      await copy(brief(), box)
      b.textContent = '已复制选诗任务'
    } catch (e) { error.textContent = e.message }
  }
  function accept(text) {
    picks = []
    show(picks)
    picks = readPicks(text)
    error.textContent = ''
    show(picks)
    list.scrollIntoView({ block: 'nearest' })
  }
  apply.onclick = () => {
    try { accept(result.value) } catch (e) { error.textContent = e.message }
  }
  function busy(on) {
    for (const el of [wish, look, route, apply, browse, result]) if (el) el.disabled = on
    run.textContent = on ? '停止等待' : '请 AI 选诗'
  }
  if (!os.invoke) {
    run.disabled = true
    run.textContent = '请登录 BuckyOS 使用推荐'
    $('#book-external').open = true
  }
  run.onclick = async () => {
    if (controller) {
      controller.abort()
      controller = null
      busy(false)
      progress.textContent = '已停止等待，已提交的任务仍可能计费。'
      return
    }
    controller = new AbortController()
    const { signal } = controller
    const trace = callDetails(copy), info = {}, start = Date.now()
    traceBox.replaceChildren(trace.el)
    error.textContent = result.value = ''
    busy(true)
    show([])
    picks = []
    const report = (patch) => {
      if (signal.aborted || !box.open) return
      trace.report(patch)
      Object.assign(info, patch)
      progress.textContent = [info.phase, info.actual || info.selected, info.usage && usageLabel([info.usage]),
        Math.floor((Date.now() - start) / 1000) + ' 秒'].filter(Boolean).join(' · ')
    }
    const tick = setInterval(() => report({}), 1000)
    signal.onabort = () => clearInterval(tick)
    try {
      report({ phase: '整理诗词目录' })
      const choice = preference(stage())
      const content = [{ type: 'text', text: withSkill(brief(), choice.skill) }]
      if (look?.checked) {
        const { data, width, height } = await imageData(photo, 768)
        report({ image: width + ' × ' + height })
        content.push({ type: 'image', source: { kind: 'base64', mime: 'image/jpeg', data_base64: data } })
      }
      const raw = await os.invoke(content, report, stage(), choice, signal, undefined, suggestFormat())
      if (signal.aborted || !box.open) return
      result.value = raw
      accept(raw)
      report({ phase: '已推荐 ' + picks.length + ' 首' })
    } catch (e) {
      if (signal.aborted) return
      error.textContent = e.message
      report({ phase: '推荐未完成', error: e.message })
    } finally {
      clearInterval(tick)
      if (!signal.aborted) {
        controller = null
        busy(false)
      }
    }
  }
  $('#book-close').onclick = () => box.close()
  box.onclose = () => {
    controller?.abort()
    box.onclose = null
    box.replaceChildren()
  }
  mode(false)
  box.showModal()
}
