import { matchPoem } from './poems.js'

export const layouts = {
  scroll: { name: '长卷', direction: 'vertical', ink: 'black', box: [.08, .075, .84, .5] },
  moon: { name: '月窗', direction: 'vertical', ink: 'black', box: [.08, .57, .84, .36] },
  album: { name: '册页', direction: 'horizontal', ink: 'black', box: [.08, .53, .84, .4] },
  full: { name: '入画', direction: 'vertical', ink: 'white', box: [.41, .09, .51, .72] },
}
export const ratios = ['3:4', '4:5', '9:16', '1:1', '4:3', '16:9']
export const faces = {
  song: ['宋体', '"Songti SC","SimSun","Noto Serif CJK SC",serif'],
  kai: ['楷体', '"Kaiti SC","KaiTi","STKaiti","BiauKai","Noto Serif CJK SC",serif'],
  hei: ['黑体', '"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif'],
}
export const inks = { black: '#292e29', blue: '#23495a', white: '#fff9ec', gold: '#f8dd9f' }
export const ranges = {
  size: [55, 160], spacing: [110, 220], x: [-100, 100], y: [-100, 100],
  zoom: [100, 250], panX: [0, 100], panY: [0, 100], wash: [0, 100], stamp: [65, 155],
}

export function preset(layout) {
  const { direction, ink } = layouts[layout]
  return { layout, direction, ink, x: 0, y: 0, size: 100, spacing: 153, punctuation: direction === 'horizontal', wash: layout === 'full' ? 82 : 60 }
}

export function newCard(text, title) {
  const poem = matchPoem(text)
  return {
    ...preset('scroll'), ratio: '3:4', font: 'song',
    title: poem?.title ?? title.slice(0, 48), text, author: poem?.author ?? '', signature: '', date: '',
    seal: '诗中有画', sealStyle: 'white', shape: 'square', placement: 'signed', stamp: 100,
    zoom: 100, panX: 50, panY: 50, excerpt: [],
  }
}
export function verseLines(text) {
  return text.trim().split(/(?<=[，。；！？、,;!?])|[\r\n]+/u).map((s) => s.trim()).filter(Boolean)
    .flatMap((s) => {
      const parts = s.split(/\s+/)
      return parts.every((v) => /^(?:\p{Script=Han}{5}|\p{Script=Han}{7})[，。；！？、,;!?]?$/u.test(v)) ? parts : [s]
    })
}
export function inscription(card) {
  if (!card.excerpt.length) return card.text
  const lines = verseLines(card.text)
  return card.excerpt.map((i) => lines[i]).join('\n')
}
export function validateCard(c) {
  const option = (values, key) => typeof key === 'string' && Object.hasOwn(values, key)
  const valid = (s, n) => typeof s === 'string' && s.length <= n
  if (!c || !valid(c.text, 1000) || !c.text.trim() || !valid(c.title, 48) ||
    !valid(c.author, 32) || !valid(c.signature, 32) || !valid(c.date, 24) ||
    !valid(c.seal, 8) || [...c.seal].length > 4 ||
    !['signed', 'left', 'right'].includes(c.placement) ||
    !['red', 'white', 'off'].includes(c.sealStyle) || !['square', 'round'].includes(c.shape) ||
    !option(layouts, c.layout) || !option(faces, c.font) || !option(inks, c.ink) ||
    !['horizontal', 'vertical'].includes(c.direction) || !ratios.includes(c.ratio) ||
    typeof c.punctuation !== 'boolean' ||
    !Object.entries(ranges).every(([k, [a, b]]) => Number.isInteger(c[k]) && c[k] >= a && c[k] <= b)
  ) throw Error('诗卡内容或排版参数无效')
  const count = verseLines(c.text).length
  if (!Array.isArray(c.excerpt) || c.excerpt.some((x, i, a) =>
    !Number.isInteger(x) || x < 0 || x >= count || i && x <= a[i - 1])) throw Error('诗卡选句无效')
  return c
}

export function cardSize(c) {
  const [w, h] = c.ratio.split(':').map(Number)
  const unit = 2160 / Math.max(w, h)
  return [w * unit, h * unit]
}
export function drawLetters(c, block, row, glyph, seal) {
  const { rows, step, vertical, unit, length, left, top, blockW, blockH } = block
  const origin = vertical ? left + blockW : top
  const coord = (u, v) => vertical ? [origin - v * unit, top + u * unit] : [left + u * unit, origin + v * unit]
  for (const r of rows) {
    const title = r.kind === 'title'
    const meta = r.kind === 'author' || r.kind === 'sign'
    const size = r.font * unit
    row(title, meta, size)
    let start = (length - r.length) * (meta ? 1 : vertical ? 0 : .5)
    for (const ch of r.letters) {
      const [x, y] = coord(start + step * r.font / 2, r.center)
      const punct = vertical && '。，、；：'.includes(ch)
      glyph(ch, x + (punct ? size * .46 : 0), y - (punct ? size * .5 : 0))
      start += step * r.font
    }
    if (r.seal) {
      const [x, y] = coord(length - r.seal / 2, r.center)
      seal(x, y, r.seal * unit)
    }
  }
  if (c.placement !== 'signed' && c.seal.trim() && c.sealStyle !== 'off') {
    const [w, h] = cardSize(c)
    const m = Math.min(w, h), size = m * .067 * c.stamp / 100
    const gap = m * .056 + size / 2
    seal(c.placement === 'left' ? gap : w - gap, h - gap, size)
  }
}

export function stampLetters(c, print) {
  const letters = [...c.seal.trim()]
  if (letters.length === 1) print(letters[0], 0, 0, 246, 246)
  if (letters.length === 2) letters.forEach((ch, i) => print(ch, 0, i * 134 - 67, 232, 120))
  if (letters.length === 3) {
    print(letters[0], 66, 0, 121, 248)
    print(letters[1], -66, -66, 120, 120)
    print(letters[2], -66, 66, 120, 120)
  }
  if (letters.length === 4) letters.forEach((ch, i) => print(ch, i < 2 ? 65 : -65, i % 2 ? 65 : -65, 121, 121))
}

function verseRows(c, vertical, along, across, size, step) {
  const text = inscription(c)
  const phrases = verseLines(text)
  const compact = vertical && !c.excerpt.length && phrases.length > 8 && !!matchPoem(text)
  const wrap = Math.max(vertical ? 8 : 16, Math.floor(along / size / step))
  const strip = (s) => c.punctuation ? s : s.replace(/[，。、；！？,.!?;：:]/gu, '')
  if (compact) {
    const lines = []
    const target = Math.ceil(Math.sqrt(strip(text).length * along * c.spacing / (100 * step * across)))
    for (const part of phrases) {
      const prev = lines.at(-1)
      if (prev && strip(prev + part).length <= target &&
          (strip(prev).length < target * .6 || !/[。！？]$/.test(prev))) {
        lines[lines.length - 1] += part
      } else lines.push(part)
    }
    return lines.map(strip)
  }
  const lines = vertical || c.excerpt.length ? phrases : text.split(/(?<=[。！？!?])|[\r\n]+/u)
  const result = []
  for (const line of lines) {
    const letters = [...strip(line.trim())]
    while (letters.length > wrap) {
      const half = Math.ceil(letters.length / Math.ceil(letters.length / wrap))
      const stops = letters.slice(0, wrap).flatMap((ch, i) => /[，、；,:;：]/u.test(ch) ? [i + 1] : [])
      let cut = stops.sort((a, b) => Math.abs(a - half) - Math.abs(b - half))[0] || half
      while (cut < letters.length && /[，。、；！？,.!?;：:]/u.test(letters[cut])) cut++
      result.push(letters.splice(0, cut).join(''))
    }
    result.push(letters.join(''))
  }
  return result
}

export function typeset(c) {
  const [width, height] = cardSize(c)
  const vertical = c.direction === 'vertical'
  let [x, y, w, h] = layouts[c.layout].box
  const wide = width > height
  if (wide && ['moon', 'album'].includes(c.layout)) [x, y, w, h] = [.53, .1, .4, .8]
  if (wide && c.layout === 'scroll') [x, y, w, h] = [.07, .08, .6, .62]
  const box = [x * width, y * height, w * width, h * height]
  const along = box[vertical ? 3 : 2], across = box[vertical ? 2 : 3]
  const step = vertical ? 1.16 : 1.08
  const size = Math.min(width, height) * .055
  const rows = []
  const row = (value, font, kind, seal = 0) => {
    const letters = [...value]
    const length = letters.length * step * font + (letters.length && seal ? .5 : 0) + seal
    if (length) rows.push({ letters, font, kind, length, seal, depth: Math.max(font, seal) })
  }
  function metadata(s, scale, kind, seal = 0) {
    const limit = Math.max(8, along / size)
    const text = s.trim().replace(/\s*·\s*/g, '·')
    row(text, Math.min(scale, (limit - seal - .5) / (step * Math.max(1, [...text].length))), kind, seal)
  }
  metadata(c.title, 1.36, 'title')
  for (const line of verseRows(c, vertical, along, across, size, step)) row(line, 1, 'verse')
  if (!rows.some((r) => r.kind === 'verse')) throw Error('请为诗卡填写正文或调整选句')
  const seal = c.seal.trim() && c.sealStyle !== 'off' && c.placement === 'signed' ? 1.17 * c.stamp / 100 : 0
  const date = c.date.trim(), signature = c.signature.trim()
  const signed = [date, signature].filter(Boolean).join('　')
  metadata(c.author, .72, 'author', signed ? 0 : seal)
  if (vertical && date && signature && signed.length > 11) {
    metadata(date, .66, 'sign')
    metadata(signature, .7, 'sign', seal)
  } else if (signed) metadata(signed, .68, 'sign', seal)
  const length = Math.max(...rows.map((r) => r.length))
  let depth = 0
  for (const [i, r] of rows.entries()) {
    if (i) depth += c.spacing / 100 - 1 + (rows[i - 1].kind === 'title' || rows[i - 1].kind === 'verse' && r.kind !== 'verse' ? .34 : 0)
    r.center = depth + r.depth / 2
    depth += r.depth
  }
  const base = Math.min(size, across / depth, along / length)
  const unit = Math.min(base * c.size / 100, (vertical ? height : width) * .92 / length,
    (vertical ? width : height) * .92 / depth)
  const blockW = unit * (vertical ? depth : length), blockH = unit * (vertical ? length : depth)
  const bound = (pos, n, extent) => Math.max(.04 * extent, Math.min(pos, .96 * extent - n))
  const left = bound(box[0] + (box[2] - blockW) / 2 + c.x * width / 100, blockW, width)
  const top = bound(box[1] + (box[3] - blockH) / 2 + c.y * height / 100, blockH, height)
  return { rows, step, unit, length, vertical, left, top, blockW, blockH }
}
