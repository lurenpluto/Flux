import { $, esc, pressed } from './view.js'
import { icon } from './icons.js'
import { captionWriter } from './caption-ui.js'
import { imageCount, seriesImages, shareRows, textLimit } from './station.js'

export function openShare({ os, library, name, ids, initialCaption, sync, preference, settings }) {
  const pool = seriesImages(library.records, name)
  if (!pool.length) throw Error('请从系列选择已有图片')
  const chosen = ids ? ids.map((id) => pool.find((r) => r.id === id)) :
    pool.filter((r) => r.picture.batch === pool[0].picture.batch)
  if (!chosen.length || chosen.some((r) => !r)) throw Error('作品已移除，请从系列重新选图')
  const dialog = $('#share')
  const get = (s) => dialog.querySelector(s)
  const controller = new AbortController()
  let focus = 0, sending = false, target
  const alt = (r) => esc(r.recipe.title || name)
  dialog.innerHTML = `
    <div class="line modal-head"><h2 id="share-title">分享到 HomeStation</h2>
      <button class="icon" data-sh-close aria-label="关闭分享">${icon('x')}</button></div>
    <div class="share-content">
      <section class="share-preview" aria-label="图集预览">
        <div class="share-stage" tabindex="0" aria-label="左右滑动预览，也可以使用方向键"></div>
        <div class="line share-pager">
          <button data-sh-prev class="icon" aria-label="上一张">${icon('back')}</button>
          <div role="status"></div>
          <button data-sh-next class="icon" aria-label="下一张">${icon('next')}</button>
        </div>
      </section>
      <section class="share-editor">
        <div class="line"><strong>${esc(name)}</strong><small data-sh-count></small></div>
        <div class="share-order" aria-label="图片顺序"></div>
        <div class="line share-tools">
          <div class="group"><button class="btn small" data-sh-left>前移</button><button class="btn small" data-sh-right>后移</button>
          <button class="btn small" data-sh-drop>移除</button></div>
          <button class="text-link" data-sh-pick aria-expanded="false">选择图片</button>
        </div>
        <section class="share-picker" hidden>
          <div class="line"><small>按点击顺序添加</small><button data-sh-all class="text-link"></button></div>
          <div class="share-choices">${pool.map((r, i) => `
            <button title="${alt(r)}" data-sh-choice="${i}">
              <img loading="lazy" src="${r.cover}" alt="${alt(r)}"><span></span>
            </button>`).join('')}</div>
        </section>
        <div class="line"><label for="share-caption">分享文案</label>
          <button class="btn small" data-caption-toggle aria-controls="caption-panel" aria-expanded="false">${icon('spark')}AI 写文案</button>
        </div>
        <section id="caption-panel" hidden aria-label="AI 写文案"></section>
        <textarea id="share-caption" maxlength="${textLimit}" rows="4" placeholder="写几句作品背后的故事，也可以留空"></textarea>
        <div class="line">
          <div class="group"><button class="text-link" data-sh-name>填入系列名</button>
            <button class="text-link" data-caption-undo hidden>撤销采用</button></div><small data-sh-words></small>
        </div>
        <p>HomeStation 只收到所选原图和输入框中的文案。文案会出现在发布页链接中。</p>
      </section>
    </div>
    <footer><div><p data-sh-status role="status"></p><a class="text-link" target="_blank" rel="noopener noreferrer" hidden>打开 HomeStation 发布页 ${icon('external')}</a></div>
      <button class="btn primary" data-sh-go>${icon('share')}前往 HomeStation</button>
    </footer>`
  const content = get('.share-content'), stage = get('.share-stage'), order = get('.share-order')
  const caption = get('#share-caption'), picker = get('.share-picker'), pick = get('[data-sh-pick]')
  const go = get('[data-sh-go]'), note = get('[data-sh-status]'), link = get('footer a')
  const choices = [...picker.querySelectorAll('[data-sh-choice]')]
  const status = (value, bad = false) => {
    note.textContent = value
    note.classList.toggle('share-error', bad)
  }
  function reset() {
    link.hidden = true
    link.removeAttribute('href')
    status('在 HomeStation 确认可见范围并发布。')
  }
  function show(index, scroll = true) {
    focus = Math.max(0, Math.min(index, chosen.length - 1))
    if (scroll) stage.scrollLeft = stage.clientWidth * focus
    get('.share-pager [role=status]').textContent = chosen.length
      ? (focus + 1) + ' / ' + chosen.length + (chosen.length === 1 ? ' · 单图' : focus ? ' · 图集' : ' · 首图')
      : '请选择图片'
    get('[data-sh-prev]').disabled = get('[data-sh-left]').disabled = focus === 0
    get('[data-sh-next]').disabled = get('[data-sh-right]').disabled = focus >= chosen.length - 1
    get('[data-sh-drop]').disabled = !chosen.length
    order.querySelectorAll('button').forEach((b, i) => pressed(b, i === focus))
    const item = order.children[focus]
    if (item) order.scrollLeft = item.offsetLeft - (order.clientWidth - item.clientWidth) / 2
  }
  function togglePicker(open) {
    picker.hidden = !open
    pick.textContent = open ? '选好了' : '选择图片'
    pick.setAttribute('aria-expanded', String(open))
  }
  function render() {
    reset()
    get('[data-sh-count]').textContent = '已选 ' + chosen.length + ' / ' + imageCount
    stage.innerHTML = chosen.length
      ? chosen.map((r) => `<img src="${r.cover}" alt="${alt(r)}" draggable="false">`).join('')
      : '从系列选择图片'
    order.innerHTML = chosen.map((r, i) => `<button data-sh-index="${i}" draggable="true" title="${alt(r)}">
      <img src="${r.cover}" alt="${alt(r)}" draggable="false"><span>${i + 1}</span></button>`).join('')
    let dragging
    order.querySelectorAll('button').forEach((b, i) => {
      b.onclick = () => show(i)
      b.ondragstart = (e) => {
        dragging = i
        e.dataTransfer.setData('text/plain', String(i))
      }
      b.ondragover = (e) => e.preventDefault()
      b.ondrop = (e) => {
        e.preventDefault()
        move(dragging, i)
      }
      b.ondragend = () => dragging = undefined
    })
    choices.forEach((b, i) => {
      const index = chosen.indexOf(pool[i])
      pressed(b, index >= 0)
      b.querySelector('span').textContent = index >= 0 ? String(index + 1) : ''
    })
    get('[data-sh-all]').textContent = pool.length > imageCount ? '选择前 9 张' : '全选'
    go.disabled = !chosen.length
    writer.selectionChanged()
    if (!chosen.length) togglePicker(true)
    show(focus)
  }
  function move(from, to) {
    if (!chosen[from] || !chosen[to] || from === to) return
    chosen.splice(to, 0, chosen.splice(from, 1)[0])
    focus = to
    render()
  }
  function toggle(row) {
    const at = chosen.indexOf(row)
    if (at < 0) {
      if (chosen.length === imageCount) return status('一条动态最多 9 张，请先移除一张。', true)
      chosen.push(row)
      focus = chosen.length - 1
    } else {
      chosen.splice(at, 1)
      if (focus > at) focus--
    }
    render()
  }
  get('[data-sh-close]').onclick = () => dialog.close()
  get('[data-sh-prev]').onclick = () => show(focus - 1)
  get('[data-sh-next]').onclick = () => show(focus + 1)
  stage.onkeydown = (e) => {
    if (!['ArrowRight', 'ArrowLeft'].includes(e.key)) return
    e.preventDefault()
    show(focus + (e.key === 'ArrowRight' ? 1 : -1))
  }
  stage.onscroll = () => {
    if (stage.clientWidth) show(Math.round(stage.scrollLeft / stage.clientWidth), false)
  }
  get('[data-sh-left]').onclick = () => move(focus, focus - 1)
  get('[data-sh-right]').onclick = () => move(focus, focus + 1)
  get('[data-sh-drop]').onclick = () => toggle(chosen[focus])
  pick.onclick = () => togglePicker(picker.hidden)
  choices.forEach((b, i) => b.onclick = () => toggle(pool[i]))
  get('[data-sh-all]').onclick = () => {
    chosen.splice(0, chosen.length, ...pool.slice(0, imageCount))
    focus = 0
    render()
  }
  const writer = captionWriter({
    dialog, chosen, library, os, preference, settings, caption, signal: controller.signal,
  })
  caption.oninput = () => {
    reset()
    get('[data-sh-words]').textContent = caption.value.length + ' / ' + textLimit
  }
  get('[data-sh-name]').onclick = () => {
    if (!caption.value.startsWith(name)) caption.value = (name + (caption.value ? '\n' + caption.value : ''))
    caption.dispatchEvent(new Event('input'))
    caption.focus()
  }
  function closeTarget() {
    if (target && !target.closed) target.close()
    target = null
  }
  go.onclick = async () => {
    if (sending || !chosen.length) return
    if (caption.value.length > textLimit) return status('文案超过 2000 字，请缩短后再试。', true)
    sending = true
    content.inert = true
    go.disabled = true
    reset()
    try {
      target = window.open('about:blank', '_blank')
      if (target) {
        target.opener = null
        target.document.title = '正在打开 HomeStation'
        target.document.body.textContent = '正在从 Flux 准备原图，请稍候…'
      }
      if (chosen.some((r) => library.rows.get(r.id)?.pending)) {
        status('正在同步原图…')
        await sync()
      }
      controller.signal.throwIfAborted()
      const rows = shareRows(chosen, library)
      const href = await os.share(rows, library, caption.value, status, controller.signal)
      controller.signal.throwIfAborted()
      if (target && !target.closed) {
        target.location.replace(href)
        target = null
        status('已前往 HomeStation，请在发布页确认。')
      } else {
        status('图片已准备好。浏览器未打开新页，请点击下方链接。')
        link.href = href
        link.hidden = false
      }
    } catch (e) {
      closeTarget()
      if (!controller.signal.aborted) status(e.message || '暂时无法分享，请稍后重试。', true)
    } finally {
      sending = false
      content.inert = false
      go.disabled = false
    }
  }
  dialog.onclose = () => {
    dialog.onclose = null
    controller.abort()
    closeTarget()
    dialog.replaceChildren()
  }
  if (initialCaption) caption.value = initialCaption
  dialog.showModal()
  caption.oninput()
  render()
}
