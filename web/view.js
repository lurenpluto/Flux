import { icon } from './icons.js'
import { dimensions, formats, levels, scenes, variationDirections } from './catalog.js'
import { generate, label, missingEnglish, needsScene, scope, source, visible } from './recipe.js'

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
const time = (date) =>
  new Date(date).toLocaleString('zh-CN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })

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
  $('#fields').innerHTML = list.map((k) => {
    const lock = d.locks.includes(k)
    const name = dimensions[k]
    const text = d.fields[k].zh
    return `<div class="field ${changes.includes(k) ? 'changed' : ''}">
      <button class="edit-field" data-field="${k}" title="${esc(text)}" aria-label="编辑${name}">
        <span class="field-label">${icon(k)}${name}</span>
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
      variationDirections[i]
    }">${v}</button>`
  ).join('')
  const analyze = d.kind === 'text' ? '拆解想法' : '识图'
  const first = needsScene(d) || (d.kind === 'text' && !d.insight)
  for (const [action, identify] of [['ai', first], ['alternate', !first]]) {
    const el = $('[data-act="' + action + '"]')
    el.dataset.task = identify ? 'analyze' : 'vary'
    el.querySelector('span').textContent = (action === 'alternate' ? 'AI ' : '') +
      (identify ? analyze : '创意衍生')
  }
}

export function showPrompt(d, negative, favorite) {
  $('#formats').innerHTML = Object.entries(formats).map(([id, v]) =>
    `<button data-format="${id}" aria-pressed="${d.format === id}">${icon(id)}${v}</button>`
  ).join('')
  $('#aspect').value = d.aspect
  for (const el of document.querySelectorAll('[data-lang]')) {
    pressed(el, el.dataset.lang === (negative ? 'negative' : d.lang))
  }
  $('[data-act="paint"]').hidden = d.format !== 'image' || negative
  const checkbox = $('#ref')
  checkbox.checked = d.ref
  checkbox.parentElement.hidden = !source(d) || negative
  const notices = []
  if (!negative) {
    if (d.ref) notices.push('使用时请附上参考图')
    if (needsScene(d)) notices.push('已提取色板，可使用 AI 识图或手动填写场景')
    if (!d.edits[scope(d)] && d.lang === 'en' && missingEnglish(d)) {
      notices.push('自定义描述保留原文，可使用 AI 润色生成英文版')
    }
    if (d.edits[scope(d)]) notices.push('已使用编辑版，变更配方后会重新组合')
  }
  $('#notice').hidden = !notices.length
  $('#notice').textContent = notices.join(' · ')
  $('#prompt').textContent = generate(d, negative ? 'negative' : d.lang)
  $('[data-act="edit"]').hidden = negative
  $('[data-act="polish"]').hidden = negative
  pressed($('[data-act="star"]'), favorite)
  $('[data-act="star"]').title = favorite ? '取消收藏' : '收藏当前版本'
}

function tile(d, action, heading, caption, foot = '', cover = '') {
  const src = cover || source(d)
  return `<article class="tile paper${cover ? ' picture-tile' : ''}">
    <button ${action}>${
    src ? `<img loading="lazy" src="${src}" alt="">` : `<div class="letter">${icon('type')}</div>`
  }
      <div class="details"><h3>${esc(heading)}</h3><p>${esc(caption)}</p></div>
    </button>${foot}
  </article>`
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
export function showLibrary(tab, records, series, filter, user) {
  const gallery = tab === 'gallery'
  const saved = tab === 'series'
  const actions = gallery
    ? button('today', '今日惊喜', 'primary', 'spark')
    : saved
    ? (user ? button('pull', '立即同步', '', 'roll') + button('recover', '找回图片', '', 'out') : '') +
      button('import', '导入配方', '', 'upload')
    : `<div class="seg">
      <button data-act="all" aria-pressed="${!filter}">全部</button>
      <button data-act="favs" aria-pressed="${filter}">已收藏</button>
    </div>`
  const title = gallery ? '灵感库' : saved ? series || '我的系列' : '历史记录'
  let items = ''
  if (gallery) {
    items = scenes.map((s) =>
      tile(
        { id: s.id, kind: 'scene' },
        `data-scene="${s.id}"`,
        s.title,
        s.fields.style.zh.split('，')[0] + ' · ' + s.fields.scene.zh.split('，')[0],
      )
    ).join('')
  } else {
    const rows = records.filter((r) =>
      saved
        ? r.kind === 'series' && (!series || r.name === series)
        : r.kind === 'history' && (!filter || r.star)
    )
    if (saved && !series) {
      items = grouped(rows, (r) => r.name).map((list) =>
        tile(
          list[0].recipe,
          `data-series="${esc(list[0].name)}"`,
          list[0].name,
          (list.some((r) => r.picture) ? list.filter((r) => r.picture).length + ' 张图片 · ' : '') +
            list.length + ' 个版本 · ' + time(list[0].date),
          '',
          list.find((r) => r.cover)?.cover,
        )
      ).join('')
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
          (r.picture?.total > 1 ? r.picture.index + ' / ' + r.picture.total + ' · ' : '') + label(r.recipe),
          (r.picture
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
          ${small('remove', user ? '从所有设备移除' : '移除本机记录', 'bin', `data-id="${r.id}"`)}
        </div></div>`,
          r.cover,
        )
      ).join('')
    }
  }
  const blank = saved
    ? '保存创作配方，或从提示词生成图片。每张作品都能打开原配方继续创作。'
    : filter
    ? '点击提示词旁的星标，收藏喜欢的版本。'
    : '编辑配方后，这里会保留最近的创作。'
  $('#library').innerHTML =
    `<div class="line lib-head"><div class="group">${
      saved && series ? small('back', '所有系列', 'back') : ''
    }<h1>${esc(title)}</h1></div><div class="group">${actions}</div></div>` +
    (items
      ? `<div class="cards">${items}</div>`
      : `<section class="blank paper">${icon(saved ? 'book' : 'history')}<p>${blank}</p>${
        button('studio', '去创作', 'ink')
      }</section>`)
}
