import { faces, inks, inscription, layouts, newCard, preset, ranges, ratios, validateCard, verseLines } from './card.js'
import { cardRenderer } from './card-draw.js'
import { ask, download, toast } from './dialogs.js'
import { icon } from './icons.js'
import { asImage } from './media.js'
import { validate } from './objects.js'
import { raster } from './platform.js'
import { openBook } from './poem-book.js'
import { matchPoem } from './poems.js'
import { illustrate, subject } from './recipe.js'
import { $, esc, pressed } from './view.js'

const range = (key, label) => `<label class="card-range">${label}
  <input type="range" min="${ranges[key][0]}" max="${ranges[key][1]}" data-card="${key}">
  <output></output></label>`
const options = (key, choices) => `<div class="seg" data-setting="${key}">${Object.entries(choices)
  .map(([v, label]) => `<button data-choice="${v}">${label}</button>`).join('')}</div>`
const field = (key, name, limit, example = '') =>
  `<label class="stack">${name}<input data-card="${key}" maxlength="${limit}" placeholder="${example}"></label>`
const line = (label, html) => `<div class="line"><span>${label}</span>${html}</div>`
const today = () => {
  const now = new Date(), digits = '〇一二三四五六七八九'
  const month = now.getMonth() + 1
  return [...String(now.getFullYear())].map((v) => digits[v]).join('') +
    '年' + (month >= 10 ? '十' : '') + (month === 10 ? '' : digits[month % 10]) + '月'
}

function form(name) {
  return `
    <div class="line card-head">
      <h2 id="card-title">诗词卡片</h2>
      <button class="btn small" id="card-book">${icon('book')}诗词库 · AI 推荐</button>
      <button class="icon" aria-label="关闭诗卡" id="card-close">${icon('x')}</button>
    </div>
    <div class="card-space">
      <div class="card-stage">
        <div class="card-paper">
          <canvas id="card-canvas" aria-label="诗卡预览，可拖动题字"></canvas>
        </div>
        <div class="line">
          <span id="card-info"></span>
          <div class="group">
            <button id="card-view">${icon('expand')}预览</button>
            <button id="card-center">${icon('undo')}复位题字</button>
          </div>
        </div>
      </div>
      <div class="card-controls">
        <div class="card-tabs">
          <button data-pane="style">版式</button><button data-pane="text">题字</button><button data-pane="mark">落款与印章</button>
        </div>
        <div class="card-scroll">
          <section data-panel="style">
            <div class="card-layouts" data-setting="layout">${Object.entries(layouts).map(([k, l]) =>
              `<button data-choice="${k}"><i></i>${l.name}</button>`).join('')}</div>
            <div class="tags" data-setting="ratio">${ratios.map((r) => `<button data-choice="${r}">${r}</button>`).join('')}</div>
            <div class="card-rule">底图</div>
            <div class="group card-sources">
              <button class="btn small" id="card-original">原画</button>
              <button class="btn small" id="card-paper">山水笺</button>
              <button class="btn small" id="card-upload">${icon('upload')}换图</button>
              <input type="file" id="card-file" hidden accept="image/png,image/jpeg,image/avif,image/webp">
            </div>
            <div class="card-adjust">
              ${range('zoom', '缩放')}${range('panX', '横向取景')}${range('panY', '纵向取景')}
            </div>
            <div class="card-rule">收藏</div>
            <label class="stack">保存到系列<input id="card-name" maxlength="48" value="${esc(name)}"></label>
            <p class="sub">另存为一张新作品。底图与排版一起保存，方便日后重新题字。</p>
          </section>
          <section data-panel="text" hidden>
            <div class="card-pair">${field('title', '诗题', 48, '留空隐藏')}${field('author', '原作者', 32, '如，唐 · 杜牧')}</div>
            <label class="stack">正文<textarea rows="3" data-card="text" maxlength="1000" placeholder="输入诗文，或从诗词库选一首"></textarea></label>
            <div class="line"><span>选句 · 默认整首</span><button class="text-link" id="card-all">恢复整首</button></div>
            <div id="card-lines" class="tags"></div>
            ${line('行文', options('direction', { vertical: '竖排', horizontal: '横排' }) + '<label class="switch"><input data-card="punctuation" type="checkbox">标点</label>')}
            ${line('字体', options('font', Object.fromEntries(Object.entries(faces).map(([k, [name, font]]) =>
              [k, `<span style="font-family:${esc(font)}">${name}</span>`]))))}
            ${line('墨色', '<div class="group" data-setting="ink">' + Object.keys(inks).map((k, i) =>
              `<button data-choice="${k}" style="--ink-sample:${inks[k]}" aria-label="${['墨黑','黛青','月白','浅金'][i]}"></button>`
            ).join('') + '</div>')}
            <div class="card-adjust">
              ${range('size', '字号')}${range('spacing', '行距')}${range('wash', '衬色')}
              ${range('x', '左右')}${range('y', '上下')}
            </div>
            <p class="sub">字体跟随本机字库。可在画面上直接拖动整组题字。</p>
          </section>
          <section data-panel="mark" hidden>
            ${field('signature', '个人落款', 32, '如，听雨斋主人题')}
            <div class="card-date">${field('date', '题写时间', 24, '如，丙午秋日')}
              <button class="btn small" id="card-today">本月</button></div>
            <div class="card-rule">钤印</div>
            ${line('印式', options('sealStyle', { white: '白文', red: '朱文', off: '无印' }))}
            <div id="card-stamp">
              ${field('seal', '印文 · 一至四字', 8, '输入印文')}
              <div class="tags">${['诗中有画','见山','闲云','长相忆'].map((s) => `<button data-stamp="${s}">${s}</button>`).join('')}</div>
              ${line('印形', options('shape', { square: '方印', round: '圆印' }))}
              ${line('印位', options('placement', { signed: '随款', left: '左下', right: '右下' }))}
              ${range('stamp', '印章大小')}
              <p class="sub">四字印从右列读起，先上后下。选「随款」时，落款留空则印在诗人署名后。</p>
            </div>
          </section>
        </div>
      </div>
    </div>
    <div class="card-actions">
      <p id="card-note" role="status"></p>
      <button class="btn" id="card-export">${icon('out')}导出 PNG</button>
      <button class="btn primary" id="card-save">${icon('bookmark')}保存到系列</button>
    </div>`
}

export function openCard({ os, library, preference, settings, recipe, title, row, original, saved }) {
  const box = $('#poem-card')
  const poem = subject(recipe)
  const c = row?.card ? structuredClone(row.card) : newCard(poem, poem ? title || recipe.title : '')
  const source = row?.card ? row.base : original ?? (recipe.photo || null)
  box.innerHTML = form(row?.name ?? (recipe.title || c.title || '诗词卡片').slice(0, 48))
  const canvas = $('#card-canvas'), draw = cardRenderer(canvas)
  const photo = $('#card-original'), paper = $('#card-paper'), file = $('#card-file')
  const name = $('#card-name'), note = $('#card-note'), info = $('#card-info')
  const save = $('#card-save'), png = $('#card-export'), book = $('#card-book')
  const all = (s) => [...box.querySelectorAll(s)]
  const tabs = all('[data-pane]'), inputs = all('[data-card]'), picks = all('[data-setting] button')
  let base = null, image, originalSource, loading, writing, dirty, block, frame, ready = false
  const pane = (key) => {
    for (const b of tabs) pressed(b, b.dataset.pane === key)
    for (const el of all('[data-panel]')) el.hidden = el.dataset.panel !== key
    box.querySelector('.card-scroll').scrollTop = 0
  }
  for (const b of tabs) b.onclick = () => pane(b.dataset.pane)
  function render() {
    frame = 0
    if (loading || writing || !ready) return
    save.disabled = png.disabled = true
    try {
      if (!c.text.trim()) {
        block = draw(c, image)
        info.textContent = canvas.width + ' × ' + canvas.height
        note.textContent = '输入诗文，或从诗词库选一首'
        return
      }
      if ([...c.seal].length > 4) throw Error('印文最多四字')
      block = draw(validateCard(c), image)
      info.textContent = canvas.width + ' × ' + canvas.height
      const small = block.unit < 33 || block.rows.some((r) => r.letters.length && r.font * block.unit < 21)
      note.textContent = small ? '字较小，建议在「题字」中节选几句' : !library ? '本机存档不可用，可导出 PNG' : ''
      png.disabled = false
      save.disabled = !library
    } catch (e) {
      block = undefined
      note.textContent = e.message
    }
  }
  function update(changed = true) {
    if (changed) dirty = true
    for (const el of inputs) {
      const v = c[el.dataset.card]
      if (el.type === 'checkbox') el.checked = v
      else if (el.value !== String(v)) el.value = v
      if (el.type === 'range') el.nextElementSibling.value = v + '%'
    }
    for (const b of picks) pressed(b, b.dataset.choice === c[b.parentElement.dataset.setting])
    $('#card-stamp').hidden = c.sealStyle === 'off'
    for (const b of all('[data-verse]')) pressed(b, c.excerpt.includes(Number(b.dataset.verse)))
    if (!frame) frame = requestAnimationFrame(render)
  }
  function lines() {
    const strip = $('#card-lines')
    strip.innerHTML = verseLines(c.text).map((s, i) => `<button data-verse="${i}">${esc(s)}</button>`).join('')
    for (const b of strip.children) b.onclick = () => {
      const i = Number(b.dataset.verse)
      c.excerpt = c.excerpt.includes(i) ? c.excerpt.filter((v) => v !== i) : [...c.excerpt, i].sort((a, b) => a - b)
      update()
    }
  }
  for (const el of inputs) el.oninput = () => {
    const k = el.dataset.card
    const previous = k === 'text' && matchPoem(c.text)
    c[k] = el.type === 'checkbox' ? el.checked : el.type === 'range' ? Number(el.value) : el.value
    if (k === 'text') {
      const next = matchPoem(c.text)
      if (!c.author || c.author === previous?.author) c.author = next?.author ?? ''
      if (!c.title || c.title === previous?.title) c.title = next?.title ?? ''
      c.excerpt = []
      lines()
    }
    update()
  }
  for (const b of picks) b.onclick = () => {
    const key = b.parentElement.dataset.setting, value = b.dataset.choice
    if (key === 'layout') Object.assign(c, preset(value))
    else c[key] = value
    update()
  }
  for (const b of all('[data-stamp]')) b.onclick = () => {
    c.seal = b.dataset.stamp
    update()
  }
  $('#card-today').onclick = () => {
    c.date = today()
    update()
  }
  $('#card-all').onclick = () => {
    c.excerpt = []
    update()
  }
  const view = $('#card-view')
  const stage = box.querySelector('.card-stage')
  const paperArea = box.querySelector('.card-paper')
  function preview(on) {
    box.classList.toggle('viewing', on)
    stage.classList.remove('actual')
    view.innerHTML = icon(on ? 'back' : 'expand') + (on ? '返回编辑' : '预览')
    view.focus()
  }
  view.onclick = () => preview(!box.classList.contains('viewing'))
  canvas.onclick = (e) => {
    if (!box.classList.contains('viewing')) return
    const rect = canvas.getBoundingClientRect()
    const x = (e.clientX - rect.left) / rect.width
    const y = (e.clientY - rect.top) / rect.height
    if (stage.classList.toggle('actual')) {
      paperArea.scrollLeft = canvas.width * x - paperArea.clientWidth / 2
      paperArea.scrollTop = canvas.height * y - paperArea.clientHeight / 2
    }
  }
  $('#card-center').onclick = () => {
    c.x = c.y = 0
    update()
  }
  canvas.onpointerdown = (e) => {
    if (!block || e.button !== 0 || loading || writing || box.classList.contains('viewing')) return
    const { width, height } = canvas.getBoundingClientRect()
    const { x, y } = c
    canvas.setPointerCapture(e.pointerId)
    canvas.onpointermove = (p) => {
      const offset = (v) => Math.round(Math.max(-100, Math.min(100, v)))
      c.x = offset(x + 100 * (p.clientX - e.clientX) / width)
      c.y = offset(y + 100 * (p.clientY - e.clientY) / height)
      update()
    }
  }
  canvas.onlostpointercapture = () => { canvas.onpointermove = null }

  async function loadImage(input, initial = false) {
    if (loading || writing) return
    loading = true
    save.disabled = png.disabled = book.disabled = true
    note.textContent = '正在读取底图…'
    let url
    try {
      let blob = input
      if (typeof input === 'string') blob = await (await fetch(input)).blob()
      else if (input && !(input instanceof Blob)) blob = await os.remote.original(input)
      let next
      if (blob) {
        blob = await asImage(blob)
        next = new Image()
        url = URL.createObjectURL(blob)
        next.src = url
        await next.decode()
        if (next.width * next.height > 64000000) throw Error('请使用 6400 万像素以内的底图')
      }
      if (!box.open || !canvas.isConnected) return
      if (image) URL.revokeObjectURL(image.src)
      image = next
      url = null
      if (input === source) originalSource = blob
      base = blob
      ready = true
      pressed(photo, !!source && base === originalSource)
      pressed(paper, !base)
      if (!initial) Object.assign(c, { zoom: 100, panX: 50, panY: 50 })
      update(!initial)
    } catch (e) {
      note.textContent = '底图读取失败，请重试或换图。' + e.message
      if (!ready) info.textContent = '无法加载原画'
      else {
        save.disabled = !library || !block
        png.disabled = !block
      }
    } finally {
      if (url) URL.revokeObjectURL(url)
      book.disabled = loading = false
    }
  }
  photo.hidden = !source
  photo.onclick = () => loadImage(source)
  paper.onclick = () => loadImage(null)
  $('#card-upload').onclick = () => file.click()
  file.onchange = () => {
    if (file.files[0]) loadImage(file.files[0])
    file.value = ''
  }
  box.onpaste = (e) => {
    const item = e.clipboardData?.files[0]
    if (item?.type.startsWith('image/')) {
      e.preventDefault()
      loadImage(item)
    }
  }
  book.onclick = () => openBook({
    os, settings, preference, photo: image?.src,
    choose: (p) => {
      Object.assign(c, { title: p.title, author: p.author, text: p.text, excerpt: [] })
      lines()
      update()
      pane('text')
    },
  })
  async function write(store) {
    if (writing || loading || !ready) return
    if (frame) {
      cancelAnimationFrame(frame)
      render()
    }
    if (png.disabled) return
    if (store && !name.value.trim()) {
      pane('style')
      name.focus()
      note.textContent = '请填写系列名'
      return
    }
    writing = true
    box.inert = true
    note.textContent = store ? '正在保存…' : '正在导出…'
    try {
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw Error('无法导出诗卡，请重试')
      if (!store) {
        const url = URL.createObjectURL(blob)
        download(url, (c.title || '诗词卡片') + '.png')
        setTimeout(() => URL.revokeObjectURL(url), 60000)
        note.textContent = '已导出 PNG，保存到系列可保留排版'
        return
      }
      const picture = {
        batch: crypto.randomUUID(), index: 1, total: 1, mime: 'image/png',
        width: canvas.width, height: canvas.height, prompt: [c.title, c.author, inscription(c), c.date, c.signature]
          .filter(Boolean).join('\n'),
        negative: '', selected: null, actual: null, taskId: null, skill: null,
      }
      const work = validate({
        id: crypto.randomUUID(), kind: 'series', date: Date.now(), name: name.value.trim(),
        parent: row?.rev?.obj_id ?? null, picture, base, card: structuredClone(c), original: blob,
        cover: raster(canvas, 512).toDataURL('image/jpeg', .86),
        recipe: poem === c.text ? recipe : illustrate({ ...recipe, title: c.title.trim() || name.value.trim() }, c.text),
      })
      await library.edit(work)
      box.close()
      if (row) $('#popup').close()
      saved()
      toast('诗卡已另存到「' + work.name + '」')
    } catch (e) {
      note.textContent = e.message
    } finally {
      box.inert = writing = false
    }
  }
  png.onclick = () => write(false)
  save.onclick = () => write(true)
  async function leave() {
    if (writing) return
    if (box.classList.contains('viewing')) return preview(false)
    if (!dirty || await ask('关闭诗卡？', '放弃修改', '未保存的排版将丢失，原画不受影响。', { glyph: 'type' })) box.close()
  }
  $('#card-close').onclick = leave
  box.oncancel = (e) => {
    e.preventDefault()
    leave()
  }
  box.onclose = () => {
    if (frame) cancelAnimationFrame(frame)
    if (image) URL.revokeObjectURL(image.src)
    box.classList.remove('viewing')
    box.oncancel = box.onpaste = box.onclose = null
    box.replaceChildren()
  }
  box.showModal()
  pane(c.text ? 'style' : 'text')
  lines()
  update(false)
  loadImage(source, true)
}
