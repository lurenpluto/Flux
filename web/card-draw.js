import { cardSize, faces, inks, typeset } from './card.js'

function surface(w, h) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  return canvas
}
function random(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
}
function circle(ctx, x, y, radius) {
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, Math.PI * 2)
}
function ricePaper() {
  const canvas = surface(512, 512)
  const ctx = canvas.getContext('2d')
  const rng = random(42)
  ctx.fillStyle = '#a1875f23'
  for (let i = 0; i < 2800; i++) {
    ctx.fillRect(rng() * 512, rng() * 512, 1 + rng(), 1)
  }
  ctx.strokeStyle = '#ac844225'
  for (let i = 0; i < 350; i++) {
    const x = rng() * 512, y = rng() * 512
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + 25 * rng() - 12, y + rng() * 8 - 4)
    ctx.stroke()
  }
  return canvas
}

function mountains() {
  const canvas = surface(2160, 1620)
  const ctx = canvas.getContext('2d')
  const rng = random(1702)
  ctx.scale(2, 2)
  const sky = ctx.createLinearGradient(0, 0, 0, 810)
  sky.addColorStop(0, '#e0dfd1')
  sky.addColorStop(.51, '#f7e7ce')
  sky.addColorStop(1, '#b2c3b9')
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, 1080, 810)
  circle(ctx, 426, 320, 67)
  ctx.fillStyle = '#d96643'
  ctx.fill()
  function ridge(index, line, tint) {
    const level = 400 + index * 94
    const points = []
    function divide(x, a, w, b, noise) {
      if (w < 1) return points.push([x, a])
      const y = (a + b) / 2 + (rng() - .5) * noise
      divide(x, a, w / 2, y, noise * .6)
      divide(x + w / 2, y, w / 2, b, noise * .6)
    }
    for (let i = 1; i < line.length; i++) {
      const w = 1080 / (line.length - 1)
      divide((i - 1) * w, line[i - 1], w, line[i], 80)
    }
    for (let pass = 0; pass < 5; pass++) {
      ctx.beginPath()
      ctx.moveTo(0, 810)
      for (const [x, y] of points) ctx.lineTo(x, y + pass * 3 + rng() * 2)
      ctx.lineTo(1080, 810)
      const wash = ctx.createLinearGradient(0, level - 130, 0, level + 115)
      wash.addColorStop(0, tint + '55')
      wash.addColorStop(1, tint + '00')
      ctx.fillStyle = wash
      ctx.fill()
    }
    ctx.fillStyle = tint + '40'
    for (const [x, y] of points) {
      if (rng() < .7) continue
      for (let i = 0; i < 6; i++) {
        ctx.fillRect(x + rng() * 4, y + rng() ** 2 * 28, .3 + rng() * 3, .4 + rng() * 1.8)
      }
    }
  }
  ridge(0, [262, 180, 345, 302, 375, 395, 305, 345, 197, 272, 182], '#8c9e93')
  ridge(1, [312, 288, 362, 468, 445, 497, 442, 382, 335, 240, 353], '#677f79')
  ridge(2, [352, 412, 454, 540, 592, 570, 559, 502, 421, 490, 398], '#425f5b')
  ridge(3, [667, 519, 544, 575, 652, 682, 692, 641, 590, 531, 555], '#2a4645')
  ridge(4, [620, 661, 685, 764, 786, 800, 733, 746, 682, 628, 578], '#162f30')
  ctx.fillStyle = '#3b4541'
  for (const [x, y, k] of [[565, 246, 1], [605, 268, .7], [623, 231, .55], [583, 292, .45], [646, 251, .42]]) {
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(k, k)
    ctx.beginPath()
    ctx.moveTo(-19, 2)
    ctx.quadraticCurveTo(-5, 0, 0, 5)
    ctx.quadraticCurveTo(5, -6, 17, -9)
    ctx.quadraticCurveTo(4, 0, 2, 10)
    ctx.quadraticCurveTo(-4, 5, -19, 2)
    ctx.fill()
    ctx.restore()
  }
  return canvas
}

function background(canvas, c, image, paper) {
  const { width: w, height: h } = canvas
  const ctx = canvas.getContext('2d')
  const wide = w > h, m = Math.min(w, h)
  ctx.fillStyle = '#f6f0df'
  ctx.fillRect(0, 0, w, h)
  if (c.layout === 'moon' || c.layout === 'album') {
    ctx.fillStyle = ctx.createPattern(paper, 'repeat')
    ctx.fillRect(0, 0, w, h)
  }
  function paint(x, y, width, height) {
    const z = Math.max(width / image.width, height / image.height) * c.zoom / 100
    const dw = image.width * z, dh = image.height * z
    ctx.save()
    ctx.beginPath()
    ctx.rect(x, y, width, height)
    ctx.clip()
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, x + (width - dw) * c.panX / 100, y + (height - dh) * c.panY / 100, dw, dh)
    ctx.restore()
  }
  ctx.lineWidth = m * .0012
  ctx.strokeStyle = '#ac8759ac'
  if (c.layout === 'moon') {
    const cx = w * (wide ? .27 : .5), cy = h * (wide ? .5 : .292)
    const r = Math.min(w * (wide ? .208 : .38), h * (wide ? .38 : .225))
    ctx.save()
    circle(ctx, cx, cy, r)
    ctx.clip()
    paint(cx - r, cy - r, 2 * r, 2 * r)
    ctx.restore()
    for (const gap of [.009, .019]) {
      circle(ctx, cx, cy, r + gap * m)
      ctx.stroke()
    }
  } else if (c.layout === 'album') {
    const pad = .055 * m
    const iw = wide ? w * .49 - pad : w - pad * 2
    const ih = wide ? h - pad * 2 : h * .48 - pad
    paint(pad, pad, iw, ih)
    ctx.strokeRect(pad * .8, pad * .8, iw + pad * .4, ih + pad * .4)
  } else if (c.layout === 'scroll') {
    paint(0, wide ? 0 : h * .37, w, wide ? h : h * .63)
    const g = ctx.createLinearGradient(0, 0, wide ? w * .88 : 0, wide ? 0 : h * .75)
    g.addColorStop(wide ? .32 : .58, '#f6f0df')
    g.addColorStop(.76, '#f6f0dfe3')
    g.addColorStop(1, '#f6f0df00')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = ctx.createPattern(paper, 'repeat')
    ctx.fillRect(0, 0, w, h)
  } else paint(0, 0, w, h)
}

function stamp(c) {
  const size = 280
  const tile = surface(size, size)
  const ctx = tile.getContext('2d')
  const red = c.sealStyle === 'red', round = c.shape === 'round'
  const letters = [...c.seal.trim()]
  const rng = random(98)
  ctx.fillStyle = ctx.strokeStyle = '#b33824'
  ctx.lineWidth = 15
  ctx.beginPath()
  if (round) circle(ctx, 140, 140, 130)
  else ctx.roundRect(10, 10, 260, 260, 15)
  if (red) {
    ctx.fillStyle = '#fff1cebd'
    ctx.fill()
    ctx.stroke()
  } else ctx.fill()
  ctx.fillStyle = red ? '#b33824' : '#fff4df'
  ctx.font = 'bold 100px ' + faces.song[1]
  const scale = round ? .69 : red ? .82 : .89
  ctx.translate(140, 140)
  ctx.scale(scale, scale)
  function print(ch, x, y, w, h) {
    const a = ctx.measureText(ch)
    const width = a.actualBoundingBoxLeft + a.actualBoundingBoxRight || 100
    const height = a.actualBoundingBoxAscent + a.actualBoundingBoxDescent || 100
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(w / width, h / height)
    ctx.fillText(ch, a.actualBoundingBoxLeft - width / 2, a.actualBoundingBoxAscent - height / 2)
    ctx.restore()
  }
  if (letters.length === 1) print(letters[0], 0, 0, 246, 246)
  if (letters.length === 2) letters.forEach((ch, i) => print(ch, 0, i * 134 - 67, 232, 120))
  if (letters.length === 3) {
    print(letters[0], 66, 0, 121, 248)
    print(letters[1], -66, -66, 120, 120)
    print(letters[2], -66, 66, 120, 120)
  }
  if (letters.length === 4) letters.forEach((ch, i) => print(ch, i < 2 ? 65 : -65, i % 2 ? 65 : -65, 121, 121))
  ctx.resetTransform()
  ctx.globalCompositeOperation = 'destination-out'
  for (let i = 0; i < 3200; i++) {
    const x = rng() * size, y = rng() * size
    ctx.globalAlpha = rng()
    ctx.fillRect(x, y, 1 + rng() * 3, 1 + rng() * 2)
  }
  return tile
}

function impress(ctx, c, x, y, size) {
  ctx.save()
  ctx.globalAlpha = 1
  ctx.translate(x, y)
  ctx.rotate(-.036)
  ctx.drawImage(stamp(c), -size / 2, -size / 2, size, size)
  ctx.restore()
}

function lettering(ctx, c, block) {
  const { rows, step, vertical, unit, length, left, top, blockW, blockH } = block
  const dark = c.ink === 'white' || c.ink === 'gold'
  const cx = left + blockW / 2, cy = top + blockH / 2
  ctx.save()
  ctx.translate(cx, cy)
  ctx.scale(blockW / 2 + unit * 2, blockH / 2 + unit * 2)
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1.65)
  const color = dark ? '#111c20' : '#f6f0df'
  g.addColorStop(.45, color)
  g.addColorStop(1, color + '00')
  ctx.globalAlpha = c.wash / 100 * (dark || c.layout === 'full' ? 1 : .4)
  ctx.fillStyle = g
  ctx.fillRect(-2, -2, 4, 4)
  ctx.restore()
  const origin = vertical ? left + blockW : top
  const coord = (u, v) => vertical ? [origin - v * unit, top + u * unit] : [left + u * unit, origin + v * unit]
  ctx.fillStyle = inks[c.ink]
  ctx.textAlign = 'center'
  for (const r of rows) {
    const title = r.kind === 'title'
    const meta = r.kind === 'author' || r.kind === 'sign'
    const size = r.font * unit
    ctx.font = (title ? 'bold ' : '') + size + 'px ' + faces[c.font][1]
    const metrics = ctx.measureText('山')
    const baseline = (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2
    let start = (length - r.length) * (meta ? 1 : vertical ? 0 : .5)
    ctx.globalAlpha = meta ? .88 : 1
    for (const ch of r.letters) {
      const [x, y] = coord(start + step * r.font / 2, r.center)
      const punct = vertical && '。，、；：'.includes(ch)
      ctx.fillText(ch, x + (punct ? size * .46 : 0), y + baseline - (punct ? size * .5 : 0), size)
      start += step * r.font
    }
    if (r.seal) {
      const [x, y] = coord(length - r.seal / 2, r.center)
      impress(ctx, c, x, y, r.seal * unit)
    }
  }
}

export function cardRenderer(canvas) {
  const layer = surface(1, 1)
  const ctx = canvas.getContext('2d')
  let paper, painting, last, cached
  return (card, image) => {
    const [w, h] = cardSize(card)
    const key = [card.layout, card.ratio, card.zoom, card.panX, card.panY].join()
    if (key !== last || image !== cached) {
      canvas.width = layer.width = w
      canvas.height = layer.height = h
      background(layer, card, image ?? (painting ??= mountains()), paper ??= ricePaper())
      last = key
      cached = image
    }
    ctx.drawImage(layer, 0, 0)
    if (!card.text.trim()) return
    const block = typeset(card)
    ctx.save()
    lettering(ctx, card, block)
    ctx.restore()
    if (card.placement !== 'signed' && card.seal.trim() && card.sealStyle !== 'off') {
      const m = Math.min(w, h), size = m * .067 * card.stamp / 100
      const gap = m * .056 + size / 2
      impress(ctx, card, card.placement === 'left' ? gap : w - gap, h - gap, size)
    }
    return block
  }
}
