import { $, esc, pressed } from './view.js'
import { icon } from './icons.js'
import { commonSetting, draftShot, previewSeconds, project } from './director.js'
import { imageCount, seriesImages } from './station.js'
import { timeline } from './video.js'

export function openDirector({ name, records, os, library, sync, copy }) {
  const pool = seriesImages(records, name)
  if (!pool.length) throw Error('请先在系列中保存图片')
  const selected = pool.filter((r) => r.picture.batch === pool[0].picture.batch).slice(0, imageCount)
  const edits = new Map()
  function edit(row) {
    if (!edits.has(row.id)) edits.set(row.id, draftShot(row))
    return edits.get(row.id)
  }
  const dialog = $('#director')
  const get = (s) => dialog.querySelector(s)
  const controller = new AbortController()
  const { signal } = controller
  let index = 0, timer, sending = false, target
  dialog.innerHTML = `
    <div class="line modal-head"><div><h2 id="director-title">故事导演台</h2><small>${esc(name)}</small></div>
      <button class="icon" data-dr-close aria-label="关闭导演台">${icon('x')}</button></div>
    <div class="director-body">
      <section class="dr-stage">
        <div class="dr-screen" tabindex="0" aria-label="分镜试映，左右键切换">
          <img alt=""><span></span><strong>从系列中选择图片</strong>
        </div>
        <div class="line dr-transport">
          <button class="icon" data-dr-prev aria-label="上一镜">${icon('back')}</button>
          <button class="btn small ink" data-dr-play></button>
          <button class="icon" data-dr-next aria-label="下一镜">${icon('next')}</button>
        </div>
        <div class="share-order" aria-label="镜头顺序"></div>
        <div class="line share-tools">
          <div class="group"><button class="btn small" data-dr-left>前移</button><button class="btn small" data-dr-right>后移</button>
            <button class="btn small" data-dr-drop>移除</button></div>
          <button class="text-link" data-dr-pick aria-expanded="false">选择图片</button>
        </div>
        <section class="share-picker" hidden>
          <small>按点击顺序加入，最多 ${imageCount} 镜</small>
          <div class="share-choices">${pool.map((r, i) => `<button data-dr-choice="${i}" title="${esc(r.recipe.title)}">
            <img src="${esc(r.cover)}" alt="${esc(r.recipe.title)}" loading="lazy"><span></span></button>`).join('')}</div>
        </section>
      </section>
      <section class="dr-editor">
        <div class="line"><strong data-dr-count></strong><button class="text-link" data-dr-restore>还原本镜</button></div>
        <label>镜名<input data-dr-title maxlength="80"></label>
        <label>画面<textarea data-dr-scene rows="2" maxlength="4000"></textarea></label>
        <label>动作与运镜<textarea data-dr-motion rows="3" maxlength="4000"></textarea></label>
        <details><summary>共用设定和静帧提示词</summary>
          <label>全片设定<textarea data-dr-setting rows="3" maxlength="4000"></textarea></label>
          <label>本镜静帧提示词<textarea data-dr-still rows="4" maxlength="40000"></textarea></label>
        </details>
        <label class="dr-include"><input type="checkbox" data-dr-include checked>附带逐镜静帧提示词</label>
        <button class="btn small" data-dr-copy>${icon('copy')}复制全片提示词</button>
        <p>AI Workspace 将保存选中原图、分镜和共用设定。带入分镜墙、导演表及试映路径，许愿格需手动运行。关闭弹窗后不保留本地编辑，原系列不变。</p>
      </section>
    </div>
    <footer><div><p role="status" data-dr-status></p>
      <a class="text-link" target="_blank" rel="noopener noreferrer" hidden>打开导演台 ${icon('external')}</a></div>
      <button class="btn primary" data-dr-open>在 AI Workspace 继续 ${icon('external')}</button>
    </footer>`
  const screen = get('.dr-screen'), order = get('.share-order'), picker = get('.share-picker')
  const play = get('[data-dr-play]'), go = get('[data-dr-open]'), link = get('footer a')
  const setting = get('[data-dr-setting]'), include = get('[data-dr-include]')
  const fields = ['title', 'scene', 'motion', 'still']
  const field = (key) => get('[data-dr-' + key + ']')
  const choices = [...picker.querySelectorAll('button')]
  let changedSetting = false
  const seconds = () => previewSeconds(selected.length)
  const available = Boolean(library && os.workspace)
  function status(message, failed = false) {
    const p = get('[data-dr-status]')
    p.textContent = message
    p.classList.toggle('dr-error', failed)
  }
  function reset() {
    link.hidden = true
    link.removeAttribute('href')
    status(available ? '相同分镜会重新打开原工作区。调整内容后将新建一份。' : '登录 BuckyOS 并同步原图后可在工作区继续。')
  }
  function stop() {
    clearInterval(timer)
    timer = null
    play.textContent = '▷ 试映 ' + seconds() + ' 秒'
  }
  function show(i) {
    index = Math.max(0, Math.min(i, selected.length - 1))
    const row = selected[index]
    const shot = row && edit(row)
    get('.dr-screen img').hidden = get('.dr-screen span').hidden = !row
    get('.dr-screen strong').hidden = Boolean(row)
    if (row) {
      const image = get('.dr-screen img')
      image.src = row.cover
      image.alt = shot.title
      const part = timeline(selected, seconds())[index]
      get('.dr-screen span').textContent = '镜 ' + (index + 1) + '  ·  ' + part.start + '–' + part.end + ' 秒'
    }
    get('[data-dr-count]').textContent = row ? '第 ' + (index + 1) + ' 镜  /  共 ' + selected.length + ' 镜' : '未选择镜头'
    for (const key of fields) {
      field(key).value = shot?.[key] || ''
      field(key).disabled = !row || (key === 'still' && !include.checked)
    }
    get('[data-dr-prev]').disabled = get('[data-dr-left]').disabled = !index
    get('[data-dr-next]').disabled = get('[data-dr-right]').disabled = index >= selected.length - 1
    for (const action of ['copy', 'restore', 'drop', 'play']) field(action).disabled = !row
    go.disabled = !row || !available || sending
    Array.from(order.children).forEach((b, j) => pressed(b, j === index))
    const thumb = order.children[index]
    if (thumb) order.scrollLeft = thumb.offsetLeft - (order.clientWidth - thumb.clientWidth) / 2
  }
  function choose(i) { stop(); show(i) }
  function togglePicker(open) {
    picker.hidden = !open
    field('pick').setAttribute('aria-expanded', String(open))
    field('pick').textContent = open ? '收起选图' : '选择图片'
  }
  function render(i) {
    reset()
    selected.forEach(edit)
    if (!changedSetting) setting.value = selected.length ? commonSetting(selected[0]) : ''
    let drag
    order.innerHTML = selected.map((r, j) => `<button draggable="true" data-dr-index="${j}" aria-label="第 ${j + 1} 镜">
      <img alt="" draggable="false" src="${esc(r.cover)}"><span>${j + 1}</span></button>`).join('')
    Array.from(order.children).forEach((b, j) => {
      b.onclick = () => choose(j)
      b.ondragstart = () => { stop(); drag = j }
      b.ondragover = (e) => e.preventDefault()
      b.ondrop = (e) => { e.preventDefault(); move(drag, j) }
      b.ondragend = () => { drag = undefined }
    })
    choices.forEach((b, j) => {
      const n = selected.indexOf(pool[j])
      pressed(b, n >= 0)
      b.querySelector('span').textContent = n < 0 ? '' : n + 1
    })
    if (!selected.length) togglePicker(true)
    choose(i)
  }
  function move(from, to) {
    if (!selected[from] || !selected[to] || from === to) return
    selected.splice(to, 0, selected.splice(from, 1)[0])
    render(to)
  }
  function toggle(row) {
    const n = selected.indexOf(row)
    if (n < 0) {
      if (selected.length === imageCount) return status('最多选择 ' + imageCount + ' 镜，请先移除一镜。', true)
      selected.push(row)
      render(selected.length - 1)
    } else {
      selected.splice(n, 1)
      render(n < index ? index - 1 : index)
    }
  }
  function closeTarget() {
    if (target && !target.closed) target.close()
    target = null
  }
  field('close').onclick = () => dialog.close()
  field('prev').onclick = () => choose(index - 1)
  field('next').onclick = () => choose(index + 1)
  screen.onkeydown = (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault()
      choose(index + (e.key === 'ArrowRight' ? 1 : -1))
    }
  }
  play.onclick = () => {
    if (timer) return stop()
    show(0)
    play.textContent = '停止试映'
    timer = setInterval(() => index === selected.length - 1 ? stop() : show(index + 1), seconds() * 1000 / selected.length)
  }
  for (const key of fields) {
    field(key).onfocus = stop
    field(key).oninput = (e) => {
      edit(selected[index])[key] = e.target.value
      reset()
    }
  }
  setting.onfocus = stop
  setting.oninput = () => {
    changedSetting = true
    reset()
  }
  include.onchange = () => { reset(); choose(index) }
  field('restore').onclick = () => { edits.delete(selected[index].id); render(index) }
  field('left').onclick = () => move(index, index - 1)
  field('right').onclick = () => move(index, index + 1)
  field('drop').onclick = () => toggle(selected[index])
  field('pick').onclick = () => { stop(); togglePicker(picker.hidden) }
  choices.forEach((b, i) => b.onclick = () => toggle(pool[i]))
  const review = () => project(name, selected, edits, setting.value, include.checked)
  field('copy').onclick = async () => {
    try {
      const draft = review()
      await copy(draft.script, dialog)
      if (!signal.aborted) status('已复制全片提示词。请按镜号顺序附上原图。')
    } catch (e) { status(e.message, true) }
  }
  go.onclick = async () => {
    if (sending || !available || !selected.length) return
    stop()
    reset()
    sending = true
    get('.director-body').inert = go.disabled = true
    try {
      review()
      target = window.open('about:blank', '_blank')
      if (target) {
        target.opener = null
        target.document.title = '正在打开故事导演台'
        target.document.body.textContent = 'Flux 正在准备分镜，请稍候…'
      }
      if (selected.some((r) => library.rows.get(r.id)?.pending)) {
        status('正在同步原图…')
        await sync()
      }
      signal.throwIfAborted()
      const result = await os.workspace(selected, library, edits, setting.value, include.checked, status, signal)
      signal.throwIfAborted()
      const title = result.created ? '导演台已创建。' : '已找到原导演台，保留工作区中的修改。'
      if (!result.href) {
        closeTarget()
        return status(title + '当前节点未提供页面链接，请在 AI Workspace 中查找「' + name + ' · 故事导演台」。')
      }
      link.href = result.href
      link.hidden = false
      if (target && !target.closed) {
        target.location.replace(result.href)
        target = null
        status(title)
      } else status(title + '浏览器未打开新页，请点击下方链接。')
    } catch (e) {
      closeTarget()
      if (!signal.aborted) status(e.message || '暂时无法打开工作区，请重试。', true)
    } finally {
      sending = false
      if (!signal.aborted) get('.director-body').inert = go.disabled = false
    }
  }
  dialog.onclose = () => {
    dialog.onclose = null
    controller.abort()
    stop()
    closeTarget()
    dialog.replaceChildren()
  }
  dialog.showModal()
  render(0)
}
