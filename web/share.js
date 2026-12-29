import { $, esc, pressed } from './view.js'
import { icon } from './icons.js'
import { captionWriter } from './caption-ui.js'
import { imageCount, seriesImages, textLimit } from './station.js'

export function openShare({ os, library, name, ids, initialCaption, sync, preference, settings }) {
  const pool = seriesImages(library.records, name)
  if (!pool.length) throw Error('请从系列选择已有图片')
  const chosen = ids ? ids.map((id) => pool.find((r) => r.id === id)) :
    pool.filter((r) => r.picture.batch === pool[0].picture.batch)
  if (!chosen.length || chosen.some((r) => !r)) throw Error('作品已移除，请从系列重新选图')
  const dialog = $('#share')
  const get = (s) => dialog.querySelector(s)
  const controller = new AbortController()
  let focus = 0, sending = false, finished = false, pending, album
  const alt = (r) => esc(r.recipe.title || name)
  dialog.innerHTML = `
    <div class="line modal-head"><h2 id="share-title">分享图片</h2>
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
        <div class="share-method"><p data-sh-method></p>
          <button class="text-link" data-sh-single hidden>只选当前图</button></div>
      </section>
    </div>
    <footer><div><p data-sh-status role="status"></p><a class="text-link" target="_blank" rel="noopener noreferrer" hidden>打开 HomeStation 草稿 ${icon('external')}</a></div>
      <button class="btn primary" data-sh-go>${icon('share')}系统分享</button>
      <button class="btn primary" data-sh-draft hidden>保存到 HomeStation 草稿</button>
    </footer>`
  const content = get('.share-content'), stage = get('.share-stage'), order = get('.share-order')
  const caption = get('#share-caption'), picker = get('.share-picker'), pick = get('[data-sh-pick]')
  const go = get('[data-sh-go]'), note = get('[data-sh-status]'), link = get('footer a')
  const draft = get('[data-sh-draft]'), single = get('[data-sh-single]')
  const choices = [...picker.querySelectorAll('[data-sh-choice]')]
  const status = (value, bad = false) => {
    note.textContent = value
    note.classList.toggle('share-error', bad)
  }
  function reset() {
    pending?.abort()
    finished = false
    go.disabled = draft.disabled = sending || !chosen.length
    link.hidden = true
    link.removeAttribute('href')
    status(!chosen.length ? '请先选择作品。' : chosen.length === 1
      ? '在系统窗口中选择分享方式。' : '保存后可在草稿箱中继续编辑，不会自动发布。')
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
    const multiple = chosen.length > 1
    go.hidden = multiple
    draft.hidden = !multiple
    single.hidden = !multiple && !album
    single.textContent = album ? '返回原图集（' + album.rows.length + ' 张）' : '只选当前图'
    const method = multiple
      ? '系统分享限单张。整组原图和文案可按顺序保存到本人草稿箱。'
      : '系统默认打开 HomeStation，点「返回」可选消息或链接。'
    get('[data-sh-method]').textContent = chosen.length
      ? (chosen.some((r) => r.pending) ? '会先同步到 OOD。' : '') + method + '原图保留文件信息，不附加配方。'
      : '选一张使用系统分享，选多张保存到 HomeStation 草稿。'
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
    album = null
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
    album = null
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
  single.onclick = () => {
    if (sending) return
    if (album) {
      chosen.splice(0, chosen.length, ...album.rows)
      focus = album.focus
      album = null
    } else if (chosen.length > 1) {
      album = { rows: [...chosen], focus }
      chosen.splice(0, chosen.length, chosen[focus])
      focus = 0
    }
    render()
  }
  const send = os.share()
  async function submit(action) {
    if (sending || finished || !chosen.length) return
    if (caption.value.length > textLimit) return status('文案超过 2000 字，请缩短后再试。', true)
    sending = true
    content.inert = true
    go.disabled = draft.disabled = true
    const attempt = new AbortController()
    pending = attempt
    const signal = AbortSignal.any([controller.signal, attempt.signal])
    try {
      const result = await send(action, [...chosen], library, caption.value, sync, status, signal)
      if (signal.aborted) return
      finished = result.action !== 'cancelled'
      if (result.action === 'draft') {
        link.href = result.href
        link.hidden = false
        status('图集和文案已保存为草稿。请在 HomeStation 确认可见范围并发布。')
      } else {
        status({
          cancelled: '已取消分享，选图和文案已保留。',
          handed_off: '已交给目标应用，请在那里核对可见范围或接收人，再确认发布或发送。',
          link: '已创建分享链接，可在「我的内容」中管理。',
        }[result.action])
      }
    } catch (e) {
      if (!signal.aborted) {
        finished = Boolean(e.uncertain)
        status(e.message || '暂时无法分享，请检查系统状态。', true)
      }
    } finally {
      sending = false
      pending = null
      content.inert = false
      go.disabled = draft.disabled = finished || !chosen.length
    }
  }
  go.onclick = () => submit('share')
  draft.onclick = () => submit('draft')
  dialog.onclose = () => {
    dialog.onclose = null
    controller.abort()
    dialog.replaceChildren()
  }
  if (initialCaption) caption.value = initialCaption
  dialog.showModal()
  caption.oninput()
  render()
}
