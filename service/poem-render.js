import { Buffer } from 'node:buffer'
import { checkLettering } from '../web/daily-poem.js'
import { cardSize, drawLetters, inks, stampLetters, typeset, validateCard } from '../web/card.js'

const file = (path) => Deno.readFile(new URL(path, import.meta.url))
let engine, coverage

export async function checkImprint(style, poem) {
  coverage ??= await file('fonts/coverage.bin')
  checkLettering(coverage, style, poem)
}

async function loadEngine() {
  const [{ Resvg, initWasm }, font, wasm] = await Promise.all([
    import('../vendor/index.mjs'), file('fonts/flux-song.otf'), file('../vendor/index_bg.wasm'),
  ])
  await initWasm(wasm)
  return { Resvg, font }
}

async function background(source, layout, w, h) {
  const bitmap = await createImageBitmap(source)
  const wide = w > h, m = Math.min(w, h)
  let x = 0, y = 0, width = w, height = h, clip, border = ''
  if (layout === 'moon') {
    const cx = w * (wide ? .27 : .5), cy = h * (wide ? .5 : .292)
    const r = Math.min(w * (wide ? .208 : .38), h * (wide ? .38 : .225))
    const circle = (radius) => `<circle cx="${cx}" cy="${cy}" r="${radius}"/>`
    x = cx - r
    y = cy - r
    width = height = 2 * r
    clip = circle(r)
    border = circle(r + m * .009) + circle(r + m * .019)
  } else if (layout === 'album') {
    const pad = .055 * m
    x = y = pad
    width = wide ? w * .49 - pad : w - pad * 2
    height = wide ? h - pad * 2 : h * .48 - pad
    border = `<rect x="${pad * .8}" y="${pad * .8}" width="${width + pad * .4}" height="${height + pad * .4}"/>`
  } else if (layout === 'scroll' && !wide) {
    y = h * .37
    height = h - y
  }
  const scale = Math.max(width / bitmap.width, height / bitmap.height)
  const dw = bitmap.width * scale, dh = bitmap.height * scale
  const reduce = Math.min(scale, 4096 / Math.max(bitmap.width, bitmap.height))
  let image = bitmap
  if (reduce < 1) {
    try {
      image = await createImageBitmap(bitmap, {
        resizeWidth: Math.max(1, Math.round(bitmap.width * reduce)),
        resizeHeight: Math.max(1, Math.round(bitmap.height * reduce)),
        resizeQuality: 'high',
      })
    } finally {
      bitmap.close()
    }
  }
  const canvas = new OffscreenCanvas(image.width, image.height)
  canvas.getContext('bitmaprenderer').transferFromImageBitmap(image)
  const png = await canvas.convertToBlob({ type: 'image/png' })
  if (png.type !== 'image/png') throw Error('后台无法转换原画')
  const data = Buffer.from(await png.arrayBuffer()).toString('base64')
  clip ??= `<rect x="${x}" y="${y}" width="${width}" height="${height}"/>`
  const fade = layout !== 'scroll' ? '' : `
    <linearGradient id="fade" x2="${wide ? '88%' : '0'}" y2="${wide ? '0' : '75%'}">
      <stop offset="${wide ? .32 : .58}" stop-color="#f6f0df"/>
      <stop offset=".76" stop-color="#f6f0df" stop-opacity=".89"/>
      <stop offset="1" stop-color="#f6f0df" stop-opacity="0"/>
    </linearGradient><rect width="100%" height="100%" fill="url(#fade)"/>`
  return `<rect width="100%" height="100%" fill="#f6f0df"/>
    <clipPath id="frame">${clip}</clipPath>
    <image x="${x + (width - dw) / 2}" y="${y + (height - dh) / 2}" width="${dw}" height="${dh}"
      clip-path="url(#frame)" xlink:href="data:image/png;base64,${data}"/>
    <g fill="none" stroke="#ac8759" stroke-opacity=".7" stroke-width="${m * .0012}">${border}</g>${fade}`
}

function lettering(c) {
  const block = typeset(c)
  const { unit, left, top, blockW, blockH } = block
  const dark = c.ink === 'white' || c.ink === 'gold'
  const color = dark ? '#111c20' : '#f6f0df'
  const cx = left + blockW / 2, cy = top + blockH / 2
  const rx = blockW / 2 + unit * 2, ry = blockH / 2 + unit * 2
  const opacity = c.wash / 100 * (dark || c.layout === 'full' ? 1 : .4)
  let svg = `<radialGradient id="wash"><stop offset=".45" stop-color="${color}"/>
    <stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient>
    <ellipse cx="${cx}" cy="${cy}" rx="${rx * 1.65}" ry="${ry * 1.65}" fill="url(#wash)" opacity="${opacity}"/>`
  function letter(ch) {
    const code = ch.codePointAt(0)
    if (/\s/u.test(ch)) return ''
    return '&#' + code + ';'
  }
  function seal(x, y, d) {
    const red = c.sealStyle === 'red', round = c.shape === 'round'
    const fill = red ? '#b33824' : '#fff4df'
    const scale = round ? .69 : red ? .82 : .89
    svg += `<g transform="translate(${x} ${y}) scale(${d / 280}) rotate(-5)" fill="${red ? '#fff1ce' : '#b33824'}"
      stroke="#b33824" stroke-width="${red ? 15 : 0}">
      ${round ? '<circle r="130"/>' : '<rect x="-130" y="-130" width="260" height="260" rx="15"/>'}
      <g transform="scale(${scale})" fill="${fill}" stroke="${fill}" stroke-width="4" font-size="100">`
    stampLetters(c, (ch, tx, ty, w, h) => {
      svg += `<text transform="translate(${tx} ${ty}) scale(${w / 96} ${h / 96})" y="38">${letter(ch)}</text>`
    })
    svg += '</g></g>'
  }
  let size, attrs
  drawLetters(c, block, (title, meta, s) => {
    size = s
    attrs = `font-size="${s}" fill="${inks[c.ink]}" opacity="${meta ? .88 : 1}"` +
      (title ? ` stroke="${inks[c.ink]}" stroke-width="${s * .02}"` : '')
  }, (ch, x, y) => {
    svg += `<text x="${x}" y="${y + size * .38}" ${attrs}>${letter(ch)}</text>`
  }, seal)
  return svg
}

export async function renderPoem(source, card) {
  const [w, h] = cardSize(validateCard(card))
  await checkImprint(card, card)
  const { Resvg, font } = await (engine ??= loadEngine().catch((err) => { engine = null; throw err }))
  const text = lettering(card)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"
    width="${w}" height="${h}" font-family="Flux Song" text-anchor="middle">
    ${await background(source, card.layout, w, h)}${text}</svg>`
  const renderer = new Resvg(svg, { font: { fontBuffers: [font], defaultFontFamily: 'Flux Song', loadSystemFonts: false } })
  let rendered
  try {
    rendered = renderer.render()
    return new Blob([rendered.asPng()], { type: 'image/png' })
  } finally {
    rendered?.free()
    renderer.free()
  }
}
