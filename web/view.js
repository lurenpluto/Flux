import { poemBoard, still } from './story.js'
import { breakdown, usageLabel } from './usage.js'
import { icon } from './icons.js'
import { dimensions, formats, levels, scenes } from './catalog.js'
import { generate, label, missingEnglish, needsScene, scope, source, subject, variationHint, visible } from './recipe.js'

export const $ = (selector) => document.querySelector(selector)
export const esc = (v) =>
  String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
export const pressed = (b, on) => b.setAttribute('aria-pressed', String(on))
export const button = (id, text, style = '', glyph = '') =>
  `<button data-act="${id}" class="btn ${style}">${glyph ? icon(glyph) : ''}${esc(text)}</button>`
export const small = (action, title, glyph, attrs = '') =>
  `<button class="icon" data-act="${action}" aria-label="${esc(title)}" title="${esc(title)}" ${attrs}>${
    icon(glyph)
  }</button>`
export function callDetails(copy) {
  const el = document.createElement('details')
  el.className = 'ai-trace'
  el.innerHTML = '<summary>调用详情</summary><ol role="log" aria-label="AI 调用进度" tabindex="0"></ol>'
  const list = el.querySelector('ol')
  const copyButton = document.createElement('button')
  copyButton.type = 'button'
  copyButton.className = 'text-link trace-copy'
  copyButton.textContent = '复制详情'
  copyButton.onclick = async () => {
    const text = Array.from(list.children, (row) => row.textContent).join('\n')
    try {
      await copy(text, el.closest('dialog') ?? document.body)
      copyButton.textContent = '已复制'
    } catch {
      copyButton.textContent = '复制受限，请手动选择'
    }
  }
  el.append(copyButton)
  const start = Date.now()
  let last = {}, offset
  list.onscroll = () => {
    if (list.clientHeight) {
      offset = list.scrollHeight - list.clientHeight - list.scrollTop < 24 ? undefined : list.scrollTop
    }
  }
  function restoreScroll() {
    list.scrollTop = offset ?? list.scrollHeight
  }
  function log(text, kind = '') {
    const row = document.createElement('li')
    const time = document.createElement('time')
    time.textContent = Math.floor((Date.now() - start) / 1000) + 's '
    copyButton.textContent = '复制详情'
    row.className = kind
    row.append(time, document.createTextNode(text))
    list.append(row)
    if (list.childElementCount > 120) list.firstChild.remove()
    if (offset == null) restoreScroll()
  }
  el.ontoggle = () => {
    if (el.open) restoreScroll()
  }
  function report(patch) {
    if (patch.step) {
      last = {}
      log(patch.step, 'step')
    }
    if (patch.image) log('JPEG · ' + patch.image)
    if (patch.selected && patch.selected !== last.selected) {
      log('预选模型 · ' + patch.selected + (patch.provider ? ' · ' + patch.provider : ''))
    }
    if (patch.structured) log('已请求 JSON Schema 结构化输出')
    if (patch.routeUnavailable) log('未能预览路由，等待 AICC 回报')
    if (patch.trackingUnavailable) log('实时进度暂不可用，继续等待回执')
    if (patch.usageUnavailable && !last.usageUnavailable) log('用量补查暂不可用')
    if (patch.phase && patch.phase !== last.phase) log(patch.phase)
    if (patch.actual && patch.actual !== last.actual) {
      log('实际模型 · ' + patch.actual + (patch.fallback ? '（已切换）' : ''))
    }
    if (patch.taskId && patch.taskId !== last.taskId) log('任务 ID · ' + patch.taskId, 'task')
    if (patch.usage) {
      const line = [usageLabel([patch.usage]), breakdown(patch.usage)].filter(Boolean).join(' · ')
      if (last.line !== line) log(line, 'meter')
      last.line = line
    }
    if (patch.error) log(patch.error, 'failed')
    Object.assign(last, patch)
  }
  return { el, report, restoreScroll }
}

function summary(text, k) {
  if (k === 'light' && text.startsWith('配色 #') && text.includes('，')) return text.split('，')[1]
  const known = scenes.some((s) => s.fields[k].zh === text)
  if (!known) {
    const first = text.split(/[，。；]/)[0]
    return first.length >= 5 && first.length < 19 ? first : text
  }
  if (text.startsWith('微俯视，')) return '微俯视 · S 形引导线'
  if (text.startsWith('静谧、温暖')) return '静谧 · 温暖 · 怀旧'
  if (text.startsWith('一只背着小邮袋')) return '背着小邮袋的橘猫'
  return text.split('，')[0]
}
const time = new Intl.DateTimeFormat('zh-CN', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
}).format

export function showPicture(d) {
  const picture = $('#picture')
  const img = source(d)
  const preset = d.kind === 'scene' ? scenes.find((s) => s.id === d.id) : null
  picture.className = d.kind === 'image' ? 'photo' : ''
  picture.innerHTML = img
    ? `
    ${d.kind === 'image' ? `<img src="${img}" alt="" class="ambient">` : ''}
    <img class="cover" alt="${esc(d.title)}" src="${img}">
    <div class="shade"></div>
    <div class="line overlay">
      <span class="flag">${icon('image')}${preset ? '场景参考' : '我的参考图'}</span>
      <button data-act="expand" class="glass icon" aria-label="放大参考图" title="放大参考图">${
      icon('expand')
    }</button>
    </div>
    <div class="caption">
      <div class="intro"><h2>${esc(d.title)}</h2>
      <p>${
      preset
        ? esc(preset.fields.style.zh.split('，')[0]) + ' · ' +
          esc(preset.fields.light.zh.split('，')[0].slice(0, 11))
        : '本地取色 · ' + d.aspect
    }</p></div>
      <div class="swatches">${
      d.colors.map((c) =>
        `<button title="复制 ${c}" aria-label="复制色值 ${c}" data-color="${c}" style="background:${c}"></button>`
      ).join('')
    }</div>
    </div>`
    : `<div class="note"><span>文字灵感</span><h2>${esc(d.idea)}</h2>${
      button('idea', '修改想法', 'small', 'edit')
    }</div>`
  for (const el of document.querySelectorAll('.inputs button')) {
    pressed(el, el.dataset.act === ({ scene: 'gallery', text: 'idea', image: 'upload' })[d.kind])
  }
  $('#strip').innerHTML =
    scenes.map((s) =>
      `<button class="thumb" title="${s.title}" aria-pressed="${
        s === preset
      }" data-scene="${s.id}"><img src="./scenes/${s.id}.webp" alt="${s.title}"></button>`
    ).join('') +
    `<button class="thumb" data-act="upload" title="上传参考图或粘贴图片" aria-label="上传参考图">${
      icon('plus')
    }</button>`
}

export function showFields(d, changes) {
  const list = visible(d)
  $('.series-target span').textContent = d.title
  $('#fields').innerHTML = list.map((k) => {
    const lock = d.locks.includes(k)
    const name = dimensions[k]
    const text = d.fields[k].zh
    return `<div class="field ${changes.includes(k) ? 'changed' : ''}">
      <button class="edit-field" data-field="${k}" title="${esc(text)}" aria-label="编辑${name}">
        <span class="field-label">${icon(k)}${k === 'story' ? (subject(d) ? '原文' : '故事 / 诗') : k === 'scene' ? '画面场景' : name}</span>
        <span class="value">${esc(summary(text, k))}</span>${icon('down')}
      </button>
      ${small('roll', '从内置选项中更换' + name, 'roll', `data-key="${k}" ${lock ? 'disabled' : ''}`)}
      ${
      small(
        'lock',
        (lock ? '解锁' : '锁定') + name,
        lock ? 'lock' : 'unlock',
        `data-key="${k}" aria-pressed="${lock}"`,
      )
    }
    </div>`
  }).join('')
  $('.levels').innerHTML = levels.map((v, i) =>
    `<button data-level="${i}" aria-pressed="${d.level === i}" title="${
      variationHint({ ...d, level: i })
    }">${v}</button>`
  ).join('')
  const analyze = d.kind === 'text' ? '拆解想法' : '识图'
  const first = !subject(d) && (needsScene(d) || (d.kind === 'text' && !d.insight))
  for (const [action, identify] of [['ai', first], ['alternate', !first]]) {
    const el = $('[data-act="' + action + '"]')
    el.dataset.task = identify ? 'analyze' : 'vary'
    el.querySelector('span').textContent = (action === 'alternate' ? 'AI ' : '') +
      (identify ? analyze : '创意衍生')
  }
}

export function showPrompt(d, negative, favorite, count = 1) {
  $('#formats').innerHTML = Object.entries(formats).map(([id, v]) =>
    `<button data-format="${id}" aria-pressed="${d.format === id}">${icon(id)}${v}</button>`
  ).join('')
  $('#aspect').value = d.aspect
  for (const el of document.querySelectorAll('[data-lang]')) {
    pressed(el, el.dataset.lang === (negative ? 'negative' : d.lang))
  }
  $('#studio [data-act="film"]').hidden = d.format !== 'video' || negative
  $('[data-act="paint"]').hidden = d.format !== 'image' || negative
  const checkbox = $('#ref')
  checkbox.checked = d.ref
  checkbox.parentElement.hidden = !source(d) || negative
  const notices = []
  if (!negative) {
    if (subject(d)) notices.push('按原文作画 · 只呈现意境，画面不写字')
    if (d.ref) notices.push('使用时请附上参考图')
    if (needsScene(d)) notices.push('已提取色板，可使用 AI 识图或手动填写场景')
    if (!d.edits[scope(d)] && d.lang === 'en' && missingEnglish(d)) {
      notices.push('自定义描述保留原文，可使用 AI 润色生成英文版')
    }
    if (d.edits[scope(d)]) notices.push('已使用编辑版，变更配方后会重新组合')
  }
  let text = generate(d, negative ? 'negative' : d.lang)
  if (count > 1 && !negative) {
    try {
      const board = poemBoard(d, count)
      text = board.shots.map((shot, i) => (i + 1) + ' · ' + shot.title + '\n' + still(d, board, shot)).join('\n\n')
      notices.push('按原句排画 · 在「准备组画」中可修改每幅画或交给 AI 编排')
    } catch (e) {
      notices.push('当前为全诗底稿。' + e.message)
    }
  }
  $('#notice').hidden = !notices.length
  $('#notice').textContent = notices.join(' · ')
  $('#prompt').textContent = text
  $('[data-act="edit"]').hidden = negative || count > 1
  $('[data-act="polish"]').hidden = negative || count > 1
  pressed($('[data-act="star"]'), favorite)
  $('[data-act="star"]').title = favorite ? '取消收藏' : '收藏当前版本'
}

function tile(d, action, heading, caption, foot = '', cover = '', metered = false) {
  return { action, heading, caption, foot, src: cover || source(d), picture: !!cover, metered }
}

let tiles = new Map(), tools = '', usageKey = ''
function showTiles(grid, items) {
  const next = new Map(items.map((item) => [item.action, item]))
  for (const [key, old] of tiles) {
    if (!next.has(key)) old.node.remove()
  }
  let cursor = grid.firstElementChild
  for (const item of items) {
    const old = tiles.get(item.action)
    const node = old?.node ?? document.createElement('article')
    item.node = node
    if (!old) {
      node.innerHTML = `<button ${item.action}><div class="details"><h3></h3><p></p></div></button>`
    }
    if (item.picture !== old?.picture) node.className = 'tile paper' + (item.picture ? ' picture-tile' : '')
    if (!old || !!old.src !== !!item.src) {
      const button = node.firstElementChild
      if (old) button.firstElementChild.remove()
      button.insertAdjacentHTML('afterbegin', item.src
        ? '<img loading="lazy" alt="">'
        : `<div class="letter">${icon('type')}</div>`)
    }
    if (item.src && item.src !== old?.src) node.querySelector('img').src = item.src
    if (item.heading !== old?.heading) node.querySelector('h3').textContent = item.heading
    if (item.caption !== old?.caption) node.querySelector('p').textContent = item.caption
    if (item.metered !== old?.metered) {
      if (item.metered) node.querySelector('.details').insertAdjacentHTML('beforeend', '<span class="tile-usage"></span>')
      else node.querySelector('.tile-usage')?.remove()
    }
    if (item.foot !== old?.foot) {
      if (old?.foot) node.lastElementChild.remove()
      if (item.foot) node.insertAdjacentHTML('beforeend', item.foot)
    }
    if (node !== cursor) grid.insertBefore(node, cursor)
    cursor = node.nextElementSibling
  }
  tiles = next
}
function grouped(rows, key) {
  const groups = new Map()
  for (const row of rows) {
    const value = key(row)
    if (!groups.has(value)) groups.set(value, [])
    groups.get(value).push(row)
  }
  return [...groups.values()]
}
export function showUsage(panel, meter, rows, series = false) {
  rows = rows.filter((r) => !r.card)
  if (!meter || !rows.length) return
  const items = rows.map((r) => ({ id: r.id, taskId: (r.video ?? r.picture).taskId }))
  const videos = rows.filter((r) => r.video).length
  const title = series
    ? videos ? '系列生成 · ' + (items.length - videos) + ' 张图片 · ' + videos + ' 个视频' : '系列生图 · ' + items.length + ' 张'
    : videos ? '本次视频' : '本张生图'
  rows.forEach((r, i) => {
    if (r.video?.usage && !meter.read(items[i])) meter.remember(items[i], r.video.usage)
  })
  panel.hidden = false
  panel.innerHTML = '<div><strong></strong><small></small></div><button class="btn small">刷新用量</button>'
  const refresh = panel.querySelector('button')
  const note = panel.querySelector('small')
  function render(message) {
    const pending = refresh.disabled ? '正在查询…' : '暂时无法查询'
    const label = (list) => message && list.every((item) => !meter.read(item)) ? pending : meter.summary(list)
    panel.querySelector('strong').textContent = title + ' · ' + label(items)
    note.textContent = message || (series ? '按已保存作品的生成任务去重，配方和润色单独计量。' :
      breakdown(meter.read(items[0])) || (items[0].taskId ? '详情以 AICC 回报为准' : '没有任务 ID，无法补查'))
    if (series) {
      const tiles = panel.parentElement.querySelectorAll('.tile-usage')
      const byId = new Map(items.map((item) => [item.id, item]))
      for (const tile of tiles) {
        const item = byId.get(tile.closest('[data-open]').dataset.open)
        tile.textContent = item ? label([item]) : '本机排版'
      }
    }
  }
  async function load(force) {
    refresh.disabled = true
    render('正在核对 AICC 用量…')
    try {
      await meter.load(items, force)
      if (panel.isConnected) render()
    } catch {
      refresh.disabled = false
      if (panel.isConnected) render('暂时无法查询 AICC 用量，稍后可重试。')
    } finally {
      refresh.disabled = false
    }
  }
  refresh.onclick = () => load(true)
  refresh.hidden = !items.some((item) => item.taskId)
  if (items.some((item) => item.taskId && !meter.read(item))) load(false)
  else render()
}

export function showLibrary(tab, records, series, filter, user, meter) {
  const gallery = tab === 'gallery'
  const saved = tab === 'series'
  const hasPictures = saved && series && records.some((r) => r.kind === 'series' && r.name === series && r.picture)
  const actions = gallery
    ? button('today', '今日惊喜', 'primary', 'spark')
    : saved
    ? (user ? button('pull', '立即同步', '', 'roll') + button('recover', '找回图片', '', 'out') : '') +
      button('import', '导入配方', '', 'upload') + (hasPictures ? button('film', '制作短视频', '', 'video') +
          button('share', '分享图片', '', 'share') +
          button('director', '故事导演台', 'primary', 'director') : '')
    : `<div class="seg">
      <button data-act="all" aria-pressed="${!filter}">全部</button>
      <button data-act="favs" aria-pressed="${filter}">已收藏</button>
    </div>`
  const title = gallery ? '灵感库' : saved ? series || '我的系列' : '历史记录'
  let items, pictures = []
  if (gallery) {
    items = scenes.map((s) =>
      tile(
        { id: s.id, kind: 'scene' },
        `data-scene="${s.id}"`,
        s.title,
        s.fields.style.zh.split('，')[0] + ' · ' + s.fields.scene.zh.split('，')[0],
      )
    )
  } else {
    const rows = records.filter((r) =>
      saved
        ? r.kind === 'series' && (!series || r.name === series)
        : r.kind === 'history' && (!filter || r.star)
    )
    if (saved && series) pictures = rows.filter((row) => row.picture || row.video)
    if (saved && !series) {
      items = grouped(rows, (r) => r.name).map((list) =>
        tile(
          list[0].recipe,
          `data-series="${esc(list[0].name)}"`,
          list[0].name,
          (list.some((r) => r.picture) ? list.filter((r) => r.picture).length + ' 张图片 · ' : '') +
            (list.some((r) => r.video) ? list.filter((r) => r.video).length + ' 个视频 · ' : '') +
            list.length + ' 个版本 · ' + time(list[0].date),
          '',
          list.find((r) => r.cover)?.cover,
        )
      )
    } else {
      const ordered = saved
        ? grouped(rows, (r) => r.picture?.batch ?? r.id).flatMap((group) =>
          group.sort((a, b) => (a.picture?.index ?? 0) - (b.picture?.index ?? 0))
        )
        : rows
      items = ordered.map((r) =>
        tile(
          r.recipe,
          `data-open="${r.id}"`,
          r.video ? '▶  ' + r.recipe.title : r.picture?.total > 1
            ? r.picture.index + ' / ' + r.picture.total + ' · ' +
              (r.recipe.edits[scope({ ...r.recipe, format: 'video' })] ? r.recipe.title : label(r.recipe))
            : label(r.recipe),
          (r.video ? '视频 · ' + Number(r.video.duration.toFixed(1)) + ' 秒 · ' + r.video.width + ' × ' + r.video.height
            : r.card ? '诗词卡片 · ' + r.card.title
            : r.picture
            ? r.picture.width + ' × ' + r.picture.height
            : formats[r.recipe.format] + '配方 · ' + r.recipe.aspect) + ' · ' + time(r.date),
          `<div class="line"><span class="sub">${
            saved
              ? (user ? (r.rev && !r.pending ? '已同步至 OOD' : '等待同步') : '本机版本')
              : esc(r.recipe.title)
          }</span><div class="group">
          ${
            !saved
              ? small(
                'bookmark',
                r.star ? '取消收藏' : '收藏历史版本',
                'star',
                `data-id="${r.id}" aria-pressed="${!!r.star}"`,
              )
              : r.rev && !r.pending
              ? small('object', '查看作品对象', 'object', `data-id="${r.id}"`)
              : ''
          }
          ${saved && user && r.rev && !r.pending && r.recipe.format === 'image'
            ? small('daily', '开启持续创作', 'loop', `data-id="${r.id}"`) : ''}
          ${small('remove', user ? '从所有设备移除' : '移除本机记录', 'bin', `data-id="${r.id}"`)}
        </div></div>`,
          r.cover,
          !!(r.picture || r.video),
        )
      )
    }
  }
  const blank = saved
    ? '保存创作配方，或从提示词生成图片。每张作品都能打开原配方继续创作。'
    : filter
    ? '点击提示词旁的星标，收藏喜欢的版本。'
    : '编辑配方后，这里会保留最近的创作。'
  const header =
    `<div class="line lib-head"><div class="group">${
      saved && series ? small('back', '所有系列', 'back') : ''
    }<h1>${esc(title)}</h1>${saved && series ? small('rename', '重命名系列', 'edit') : ''}</div><div class="group">${actions}</div></div>` +
    (saved && user && records.some((r) => r.kind === 'series' && (r.picture || r.video || r.recipe.photo) && (!series || series === r.name))
      ? `<div class="dl-files"><span>原图和视频自动保存到「我的文件」<small>Apps / Flux / assets 下的 Pictures 和 Videos</small></span>${button('archive', '整理作品目录','small','gallery')}</div>`
      : '') +
    (items.length ? '' : `<section class="blank paper">${icon(saved ? 'book' : 'history')}<p>${blank}</p>${
      button('studio', '去创作', 'ink')
    }</section>`)
  if (tools !== header) {
    $('#library-tools').innerHTML = header
    tools = header
  }
  const grid = $('#library .cards')
  showTiles(grid, items)
  const key = JSON.stringify(pictures.map((r) => [r.id, !!r.card, !!r.video, (r.video ?? r.picture).taskId, r.video?.usage]))
  if (key !== usageKey) {
    $('#library .usage-panel')?.remove()
    if (pictures.length) {
      grid.insertAdjacentHTML('beforebegin', '<section class="usage-panel" hidden></section>')
      showUsage($('#library .usage-panel'), meter, pictures, true)
    }
    usageKey = key
  }
}
