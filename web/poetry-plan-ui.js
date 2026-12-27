import { layouts, ratios } from './card.js'
import { cardRenderer } from './card-draw.js'
import { dimensions } from './catalog.js'
import { localTime } from './daily.js'
import { icon } from './icons.js'
import { poemCard, selections } from './daily-poem.js'
import { poems, rotation, seasonalReading } from './poems.js'
import { upcoming } from './poetry-calendar.js'
import { sceneFields } from './scenes.js'
import { esc } from './view.js'

const sample = poems.find((p) => p.id === 'fengqiao')
const hints = {
  rotate: `平时按日期轮换 ${rotation.length} 首，避开最近 ${rotation.length - 1} 首已画的诗。选诗不消耗 AI 用量。`,
  pick: '默认结合时节，避开最近 14 首。可写“宋词，江南水乡”或喜欢的词人，优先从相关作品里选。',
  search: '不限诗词库。需要支持联网搜索的模型，选诗偏好会发给模型。未返回出处时停止创作。AI 提供的原文和链接可能有误，建议先手动分享。',
}

export function poetryFields(options) {
  return `<div class="dl-poem-inputs"></div>
    <div class="dl-poem-setting">
      <label>每天读哪首诗<select name="selection">${options(Object.entries(selections))}</select></label>
      <small data-selection-hint></small>
      <label data-wish hidden>选诗偏好（可选）<textarea name="theme" maxlength="240" rows="2"
        placeholder="例如，江南四季的唐诗，有水、有月，少一点离愁"></textarea></label>
    </div>
    <section class="dl-poem-setting dl-seasons">
      <label class="dl-check"><input type="checkbox" name="seasonal">跟着节气读诗</label>
      <small>二十四节气和传统节日优先选应景诗词，重合时节日优先。按计划时区认定当天，不增加创作次数。</small>
      <div data-calendar>
        <div class="dl-almanac"></div>
        <article aria-live="polite" hidden></article>
        <small>轻点节令试读。仅作示例，实际选诗以当日执行为准。</small>
      </div>
    </section>
    <section class="dl-poem-setting dl-imprint">
      <label class="dl-check"><input type="checkbox" name="imprint">自动题字、落款和盖章</label>
      <small data-imprint-hint></small>
      <div class="dl-proof" hidden>
        <figure><canvas aria-label="诗卡排版示例"></canvas><figcaption></figcaption></figure>
        <div class="dl-grid">
          <label>版式<select name="layout">${options(Object.entries(layouts).map(([k, v]) => [k, v.name]))}</select></label>
          <label>诗卡画幅<select name="ratio">${options(ratios.map((v) => [v, v]))}</select></label>
          <label class="dl-wide">落款（可选）<input name="signature" maxlength="32" placeholder="如，听雨斋题"></label>
          <label class="dl-check dl-wide"><input type="checkbox" name="dated" checked>题创作日</label>
          <label>印章<select name="sealStyle">${options([['white', '白文'], ['red', '朱文'], ['off', '不盖章']])}</select></label>
          <label>印文<input name="seal" maxlength="8" value="诗中有画" placeholder="一至四字"></label>
          <label>印形<select name="shape">${options([['square', '方印'], ['round', '圆印']])}</select></label>
          <label>印位<select name="placement">${options([['signed', '随款'], ['left', '左下'], ['right', '右下']])}</select></label>
        </div>
        <small class="dl-wide">示例使用本机字体。后台以随包宋体排版，字形和纸纹略有差异。</small>
      </div>
    </section>`
}

export function bindPoetry(form, current) {
  const el = (name) => form.elements.namedItem(name)
  const get = (selector) => form.querySelector(selector)
  const v = current?.poetry
  el('selection').value = v?.selection ?? 'rotate'
  el('seasonal').checked = v?.seasonal !== false
  el('layout').value = 'moon'
  el('imprint').checked = !!v?.card
  for (const [key, value] of Object.entries(v?.card ?? {})) {
    if (key === 'dated') el(key).checked = value
    else el(key).value = value
  }
  const style = () => ({
    layout: el('layout').value, ratio: el('ratio').value,
    signature: el('signature').value.trim(), dated: el('dated').checked,
    seal: el('seal').value.trim(), sealStyle: el('sealStyle').value,
    shape: el('shape').value, placement: el('placement').value,
  })
  const proof = get('.dl-proof')
  const canvas = get('canvas')
  const art = document.createElement('canvas')
  let draw, image, frame, previous
  const calendar = get('[data-calendar]')
  const almanac = get('.dl-almanac')
  const article = calendar.querySelector('article')
  let calendarDay, example
  function showCalendar() {
    calendar.hidden = !el('seasonal').checked
    const today = calendar.hidden ? '' : localTime(el('zone').value).day
    if (calendarDay === today) return
    calendarDay = today
    example = null
    article.hidden = true
    almanac.replaceChildren()
    if (!today) return
    for (const { date, names } of upcoming(today)) {
      const poem = seasonalReading(date).works[0]
      const button = document.createElement('button')
      button.type = 'button'
      button.setAttribute('aria-pressed', 'false')
      button.innerHTML = `<time datetime="${date}">${date === today ? '今天' : date.slice(5).replace('-', ' / ')}</time>
        <b>${names.join(' · ')}</b><span>${esc(poem.title)}</span>`
      button.onclick = () => {
        example = example?.date === date ? null : { date, poem }
        for (const b of almanac.children) b.setAttribute('aria-pressed', String(!!example && b === button))
        article.hidden = !example
        article.textContent = example ? '《' + poem.title + '》 ' + poem.author + '\n' + poem.text : ''
        preview()
      }
      almanac.append(button)
    }
    calendar.hidden = !almanac.childElementCount
  }
  function preview() {
    const show = el('imprint').checked
    proof.hidden = !show
    get('[data-imprint-hint]').textContent = show
      ? '原画和诗卡分别保存，分享时附诗卡与全诗。'
      : '保留无字原画，分享时附上诗题、作者和全诗。'
    const stamp = show && el('sealStyle').value !== 'off'
    for (const key of ['seal', 'shape', 'placement']) el(key).disabled = !stamp
    el('seal').required = stamp
    el('seal').setCustomValidity(stamp && !/^.{1,4}$/u.test(style().seal) ? '请填写一至四个字的印文' : '')
    if (!show) return
    const day = example?.date ?? localTime(el('zone').value).day
    const poem = example?.poem ?? sample
    const key = JSON.stringify([style(), day, poem.id])
    if (key === previous) return
    if (!image) {
      image = new Image()
      image.onload = () => { previous = null; if (form.isConnected) preview() }
      image.src = './scenes/canal.webp'
      draw = cardRenderer(art)
    }
    previous = key
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      try {
        get('figcaption').textContent = '《' + poem.title + '》排版示例'
        draw(poemCard(poem, day, style()), image.naturalWidth ? image : null)
        canvas.width = Math.round(art.width / 4)
        canvas.height = Math.round(art.height / 4)
        const ctx = canvas.getContext('2d')
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(art, 0, 0, canvas.width, canvas.height)
        canvas.hidden = false
      } catch { canvas.hidden = true }
    })
  }
  get('.dl-imprint').oninput = preview
  function reset(row) {
    const t = row.template
    el('title').value = current?.name ?? ('每日诗画 · ' + row.name).slice(0, 48)
    get('#dl-base').textContent = [t.aspect, '整首一幅', row.photo ? '含参考图' : '文字生图', '固定此版本'].join(' · ')
    get('#dl-preview').innerHTML = row.photo ? `<img src="${esc(row.photo)}" alt="">` : icon('book')
    const fields = sceneFields.filter((k) => t.rules[k].mode === 'input')
    get('.dl-poem-inputs').innerHTML = fields.length ? `<small>场景里的「每次输入」在这里填写，之后每天沿用。</small>` +
      fields.map((k) => `<label>${dimensions[k]}<textarea required rows="2" maxlength="1200" data-input="${k}">${esc(v?.inputs[k] ?? '')}</textarea></label>`).join('') : ''
  }
  function explain(row) {
    const mode = el('selection').value
    get('[data-selection-hint]').textContent = hints[mode]
    get('[data-wish]').hidden = mode === 'rotate'
    showCalendar()
    preview()
    return [...(mode === 'rotate' ? [] : [mode]), 'idea', row.photo ? 'remix' : 'render']
  }
  function read() {
    const selection = el('selection').value
    const inputs = Object.fromEntries([...form.querySelectorAll('[data-input]')].map((n) => [n.dataset.input, n.value.trim()]))
    return { theme: selection === 'rotate' ? '' : el('theme').value.trim(),
      poetry: { selection, seasonal: el('seasonal').checked, inputs, card: el('imprint').checked ? style() : null } }
  }
  return { reset, explain, read }
}
