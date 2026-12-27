import { aspects, dimensions, extra, formats, levels, pair, scenes, variationDirections } from './catalog.js'

export const keys = Object.keys(dimensions)
export const visible = (d) => keys.filter((k) => k !== 'motion' || d.format !== 'image')
export const source = (d) =>
  d.kind === 'image' ? d.photo : d.kind === 'scene' ? './scenes/' + d.id + '.webp' : ''
export const label = (d) => d.fields.scene.zh.split(/[，。；,]/)[0].slice(0, 24)
export const scope = (d, lang = d.lang) => [d.format, d.aspect, d.ref ? 'ref' : 'solo', lang].join('/')
export const active = (d) => scenes.find((s) => s.id === d.id)

export function start(s = scenes[0]) {
  return {
    schema: 1,
    kind: 'scene',
    id: s.id,
    title: s.title,
    photo: '',
    idea: '',
    colors: [...s.colors],
    fields: structuredClone(s.fields),
    locks: ['style', 'light'],
    level: 1,
    format: 'image',
    aspect: '9:16',
    ref: false,
    lang: 'zh',
    edits: {},
    insight: '',
  }
}

const neutral = {
  style: pair(
    '手绘插画，笔触自然，材质细节清晰',
    'Hand-painted illustration with natural brushwork and distinct materials',
  ),
  scene: pair('描绘参考图的主体与周边环境', 'Depict the subject and surroundings in the reference image'),
  composition: pair(
    '明确视觉重心，前景、中景与远景层次分明',
    'A clear focal point with distinct foreground, middle distance and background',
  ),
  light: extra.light[0],
  mood: extra.mood[0],
  story: pair('用一处微小细节暗示刚刚发生的故事', 'Let one subtle detail suggest what has just happened'),
  motion: extra.motion[0],
}
function identifyScene(text) {
  return [
    /圣诞|雪夜|平安夜|christmas/i,
    /海边|海岸|灯塔|lighthouse/i,
    /江南|水乡|元宵|canal/i,
    /森林|树林|书屋|forest/i,
    /列车|火车|电车|train/i,
    /未来城市|赛博|霓虹|cyberpunk/i,
  ].findIndex((r) => r.test(text))
}

export function fromIdea(idea) {
  const text = idea.trim()
  if (!text) throw Error('请先写下你的想法')
  const idx = identifyScene(text)
  const d = start(scenes[idx])
  d.kind = 'text'
  d.idea = text
  d.title = text.slice(0, 20)
  if (idx < 0) {
    d.id = ''
    d.fields = { ...neutral }
    d.colors = []
  }
  const style = [
    /油画|oil paint/i,
    /水粉|gouache/i,
    /水彩|watercolou?r/i,
    /毛毡|felt/i,
    /日漫|赛璐璐|anime/i,
    /像素|pixel/i,
  ].findIndex((r) => r.test(text))
  if (style >= 0) d.fields.style = scenes[style].fields.style
  if (/摄影|写实|photo/i.test(text)) d.fields.style = extra.style[1]
  if (/剪纸/.test(text)) d.fields.style = extra.style[0]
  d.fields.scene = pair(text, /[一-鿿]/.test(text) ? '' : text)
  d.locks = ['scene']
  return d
}

export function needsScene(d) {
  return d.kind === 'image' && d.fields.scene.zh === neutral.scene.zh
}
export function fromImage(
  photo,
  colors,
  aspect,
  title,
  lighting = pair('保持明暗层次', 'Keep distinct light and dark values'),
) {
  const d = start()
  const palette = colors.join(' · ')
  return {
    ...d,
    kind: 'image',
    photo,
    title: title.length > 22 || !title ? '图片灵感' : title,
    colors,
    id: '',
    ref: true,
    aspect,
    locks: ['scene', 'light'],
    fields: {
      ...neutral,
      light: pair('配色 ' + palette + '，' + lighting.zh, lighting.en + ', using the palette ' + palette),
    },
  }
}

export function choices(field) {
  return [...scenes.map((s) => s.fields[field]), ...(extra[field] || [])]
}
function other(list, prev, rng) {
  const candidates = list.filter((x) => x.zh !== prev.zh)
  return candidates[Math.floor(rng() * candidates.length)] || prev
}
export function vary(d, only = '', rng = Math.random) {
  const free = visible(d).filter((k) => !d.locks.includes(k))
  if (!free.length || only && !free.includes(only)) return d
  const fields = { ...d.fields }
  const context =
    scenes.find((s) =>
      s.fields.scene.zh === fields.scene.zh || s.near.some((v) => v.zh === fields.scene.zh)
    ) ??
      scenes[identifyScene(fields.scene.zh)]
  const near = context?.near
  const selected = only ? [only] : [
    ['story', 'mood', 'motion', 'composition', 'light', 'scene', 'style'].filter((k) => free.includes(k))
      .slice(0, 1),
    near ? ['scene', 'story', 'motion'] : ['story', 'mood', 'motion'],
    ['scene', 'story', 'motion', 'composition'],
    free,
  ][d.level].filter((k) => free.includes(k))
  if (!selected.length) selected.push(free[0])
  const pool = scenes.filter((s) => s.fields.scene.zh !== fields.scene.zh)
  const theme = pool[Math.floor(rng() * pool.length)]
  const neighborhood = !only && d.level === 1 && near
  for (const k of selected) {
    if (k === 'scene' && neighborhood) fields.scene = other(near, fields.scene, rng)
    else if (
      !only && !neighborhood && (selected.includes('scene') || d.level === 3) &&
      theme.fields[k].zh !== fields[k].zh
    ) fields[k] = theme.fields[k]
    else if (!only && extra[k] && (neighborhood || k === 'story' || k === 'motion')) {
      fields[k] = other(extra[k], fields[k], rng)
    } else fields[k] = other(choices(k), fields[k], rng)
  }
  if (!only && selected.includes('scene') && !d.locks.includes('motion')) {
    fields.motion = neighborhood ? extra.motion[0] : theme.fields.motion
  }
  return { ...d, fields, edits: {} }
}

const negative = pair(
  '文字、签名、水印、边框、重复主体、透视错误、过曝、过度锐化',
  'text, signatures, watermarks, borders, duplicated subjects, incorrect perspective, overexposure, oversharpening',
)
export function missingEnglish(d) {
  return visible(d).some((k) => !d.fields[k].en)
}
export function generate(d, lang = d.lang) {
  const en = lang === 'en'
  if (lang === 'negative') {
    return negative[d.lang === 'en' ? 'en' : 'zh'] +
      (d.format === 'image'
        ? ''
        : d.lang === 'en'
        ? ', flicker, camera shake, morphing, jump cuts'
        : '、闪烁、镜头抖动、主体变形、跳切')
  }
  const manual = d.edits[scope(d, lang)]
  if (manual) return manual
  const [w, h] = d.aspect.split(':').map(Number)
  const shape = w === h
    ? pair('方形', 'square')
    : w < h
    ? pair('竖屏', 'portrait')
    : pair('横屏', 'landscape')
  const lead = {
    image: pair(
      '创作一幅 ' + d.aspect + ' ' + shape.zh + '作品',
      'Create a ' + d.aspect + ' ' + shape.en + ' artwork',
    ),
    loop: pair(
      '制作一段 6 秒的 ' + d.aspect + ' ' + shape.zh + '无缝循环动画',
      'Create a seamless 6-second ' + d.aspect + ' ' + shape.en + ' loop',
    ),
    video: pair(
      '制作一段 8 秒的 ' + d.aspect + ' ' + shape.zh + '单镜头短片',
      'Create an 8-second ' + d.aspect + ' ' + shape.en + ' video in one continuous take',
    ),
  }
  const pieces = [lead[d.format]]
  if (d.ref) {
    const keep = visible(d).filter((k) => d.locks.includes(k))
    const terms = {
      style: 'medium',
      scene: 'setting',
      composition: 'composition',
      light: 'light and colour',
      mood: 'mood',
      story: 'story',
      motion: 'motion',
    }
    pieces.push(
      pair(
        '随附图片仅作视觉参考，按下文重新创作' +
          (keep.length ? '，保持指定的' + keep.map((k) => dimensions[k]).join('、') : ''),
        'Use the attached image as visual guidance and reinterpret it as described below' +
          (keep.length ? ', retaining the specified ' + keep.map((k) => terms[k]).join(', ') : ''),
      ),
    )
  }
  for (const k of ['scene', 'style', 'composition', 'light', 'mood', 'story']) pieces.push(d.fields[k])
  if (d.format === 'loop') {
    pieces.push(
      pair(
        '固定镜头，保持主体轮廓和背景结构稳定，仅以下元素作小幅周期运动',
        'Lock the camera, keep silhouettes and the background stable, and animate only these elements in subtle cycles',
      ),
    )
    pieces.push(
      d.fields.motion,
      pair(
        '第 6 秒回到起始状态，首尾自然衔接，无亮度跳变',
        'Return to the initial state at second six without a visible cut or any change in exposure',
      ),
    )
  } else if (d.format === 'video') {
    pieces.push(
      pair(
        '0–2 秒从前景细节起镜，2–6 秒缓慢推向主体，跟随以下变化',
        '0–2s open on a foreground detail, then 2–6s gently push towards the subject and follow this motion',
      ),
    )
    pieces.push(
      d.fields.motion,
      pair(
        '6–8 秒放缓并停在故事的视觉焦点，保持空间和角色连续',
        '6–8s ease to a hold on the focal detail, preserving spatial and character continuity',
      ),
    )
  } else if (w < h) {
    pieces.push(
      pair(
        '上方留出简洁空间，主要细节放在中下部',
        'Keep the top uncluttered and concentrate detail in the lower two thirds',
      ),
    )
  }
  pieces.push(pair('画面无文字、签名、水印和边框', 'No lettering, signature, watermark or border'))
  const stop = en ? '. ' : '。'
  return pieces.map((p) => (p[lang] || p.zh).trim().replace(/[。.]+$/, '')).filter(Boolean).join(stop) +
    (en ? '.' : '。')
}

const plain = (v, max = 1200) => typeof v === 'string' && v.trim() && v.length <= max
export function readFields(value, requireEn = false) {
  return Object.fromEntries(keys.map((k) => {
    const v = value?.[k]
    if (!plain(v?.zh) || typeof v.en !== 'string' || v.en.length > 1200 || (requireEn && !v.en.trim())) {
      throw Error('请检查「' + dimensions[k] + '」的 zh 和 en 字段')
    }
    return [k, pair(v.zh.trim(), v.en.trim())]
  }))
}

export function restore(o) {
  if (
    o?.schema !== 1 || typeof o.format !== 'string' || !['image', 'text', 'scene'].includes(o.kind) ||
    !plain(o.title, 80) ||
    !aspects.includes(o.aspect) || !Object.hasOwn(formats, o.format) || !['zh', 'en'].includes(o.lang) ||
    typeof o.ref !== 'boolean' || !Array.isArray(o.locks) || o.locks.some((k) => !keys.includes(k)) ||
    !Number.isInteger(o.level) || !levels[o.level] || !Array.isArray(o.colors) || o.colors.length > 6 ||
    o.colors.some((c) => typeof c !== 'string' || !/^#[\da-f]{6}$/i.test(c)) ||
    typeof o.idea !== 'string' || o.idea.length > 1000 || typeof o.insight !== 'string' ||
    o.insight.length > 2000 ||
    (o.id !== '' && !active(o)) || (o.kind === 'scene' && !active(o)) ||
    (o.kind === 'image'
      ? (!plain(o.photo, 4000000) || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(o.photo))
      : o.photo !== '') ||
    (o.kind === 'text' && o.ref) || !o.edits || typeof o.edits !== 'object' || Array.isArray(o.edits)
  ) throw Error('不是有效的 Flux v1 配方')
  const d = start()
  for (const k of Object.keys(d)) {
    if (!Object.hasOwn(o, k)) throw Error('缺少配方属性 ' + k)
    d[k] = o[k]
  }
  d.fields = readFields(o.fields)
  if (needsScene(d) && !d.ref) throw Error('参考图配方缺少独立场景描述')
  for (const [id, text] of Object.entries(o.edits)) {
    if (!/^(image|loop|video)\/\d+:\d+\/(ref|solo)\/(zh|en)$/.test(id) || !plain(text, 12000)) {
      throw Error('无效的提示词版本')
    }
  }
  return d
}

export function recipeFormat() {
  const object = (properties) => ({
    type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
  })
  const text = { type: 'string' }
  const description = object({ zh: text, en: text })
  const fields = object(Object.fromEntries(keys.map((key) => [key, description])))
  return {
    type: 'json_schema',
    json_schema: { name: 'flux_recipe', strict: true, schema: object({ insight: text, fields }) },
  }
}

export function handoff(d, task, extraFields) {
  const format = formats[d.format] + ' · ' + d.aspect
  const fields = JSON.stringify(d.fields, null, 2)
  const seed = '题名 ' + d.title + '，用途 ' + format + (d.idea ? '，原始想法 ' + d.idea : '')
  if (task === 'polish') {
    return '你是一名视觉导演。请根据配方润色这份' + format +
      '提示词，保持锁定项，消除冲突，给出完整可直接使用的中文和英文版本。只返回 JSON 对象 {"zh":"…","en":"…"}。\n' +
      seed + '\n配方\n' + fields + '\n锁定 ' + d.locks.join(', ') + '\n中文\n' + generate(d, 'zh') +
      '\nEnglish\n' + generate(d, 'en')
  }
  const analyze = task === 'analyze'
  return '你是一名艺术指导。' +
    (analyze
      ? (source(d)
        ? '分析我随附的参考图。观察物体、材质、前中远景、光源和色彩，不要照抄示例。'
        : '把下面的原始想法扩展成可绘制的完整场景。')
      : '基于当前配方产生一个新创意。变化幅度为' + levels[d.level] + '。' + variationDirections[d.level] +
        '。保留这些锁定字段 ' +
        d.locks.join(', ') + '。锁定项若缺少英文，只补上对应翻译。替换相关元素，避免材质或时空冲突。') +
    '\n' + seed +
    '\n返回严格 JSON，形如 ' + JSON.stringify({
      insight: '最值得保留的三个视觉特征',
      fields: Object.fromEntries(keys.map((key) => [key, { zh: '…', en: '…' }])),
      ...extraFields,
    }) + '。fields 必须完整包含 ' +
    keys.map((k) => k + '（' + dimensions[k] + '）').join('、') +
    '。每项 zh 和 en 分别用一至两句具体的中文、英文描述，不用标题或标签。scene 要体现空间层次，motion 描述可动元素。确保所有括号闭合，不要解释或输出代码块。' +
    (analyze ? (d.colors.length ? '\n参考配色 ' + d.colors.join(' ') : '') : '\n当前配方\n' + fields)
}

export function parseAnswer(raw, onRepair) {
  const answer = raw.trim().replace(/^\x60{3}(?:json)?/i, '').replace(/\x60{3}$/, '')
  try {
    return JSON.parse(answer)
  } catch {
    if (answer.startsWith('{') && answer.endsWith('}')) {
      const fixed = answer + '}'
      let parsed
      try {
        parsed = JSON.parse(fixed)
      } catch {}
      if (parsed?.fields) {
        readFields(parsed.fields, true)
        onRepair?.(fixed)
        return parsed
      }
    }
    throw Error('返回的 JSON 不完整或格式有误，请检查字段内容和末尾括号')
  }
}

export function applyAnswer(d, raw, task, onRepair) {
  const parsed = parseAnswer(raw, onRepair)
  if (task === 'polish') {
    if (!plain(parsed?.zh, 12000) || !plain(parsed?.en, 12000)) throw Error('需要完整的 zh 和 en 提示词')
    return { ...d, edits: { ...d.edits, [scope(d, 'zh')]: parsed.zh, [scope(d, 'en')]: parsed.en } }
  }
  const fields = readFields(parsed?.fields, true)
  if (task === 'vary') {
    for (const k of d.locks) fields[k] = pair(d.fields[k].zh, d.fields[k].en || fields[k].en)
  }
  const insight = plain(parsed?.insight, 2000) ? parsed.insight : ''
  return { ...d, fields, insight, edits: {} }
}

export function brief(d) {
  return [
    d.title,
    d.idea,
    d.insight,
    formats[d.format] + ' · ' + d.aspect + (d.ref ? ' · 需附参考图' : ' · 纯文字模式'),
    d.colors.length ? '原图色板 ' + d.colors.join('  ') : '',
    '变化幅度 ' + levels[d.level],
    ...keys.map((k) =>
      dimensions[k] + (d.locks.includes(k) ? '（锁定）' : '') + '  ' + d.fields[k].zh +
      (d.fields[k].en ? ' / ' + d.fields[k].en : '')
    ),
    '中文提示词',
    generate(d, 'zh'),
    'English',
    generate(d, 'en'),
    '负面提示词',
    generate({ ...d, lang: 'zh' }, 'negative'),
    generate({ ...d, lang: 'en' }, 'negative'),
  ].filter(Boolean).join('\n\n')
}

export function bundle(d) {
  const prompts = {}
  for (const format of Object.keys(formats)) {
    const item = { ...d, format }
    const positive = (ref) => ({ zh: generate({ ...item, ref }, 'zh'), en: generate({ ...item, ref }, 'en') })
    prompts[format] = {
      standalone: needsScene(d) ? null : positive(false),
      ...(source(d) ? { reference: positive(true) } : {}),
      negative: {
        zh: generate({ ...item, lang: 'zh' }, 'negative'),
        en: generate({ ...item, lang: 'en' }, 'negative'),
      },
    }
  }
  return {
    recipe: d,
    prompts,
    analysis: handoff(d, 'analyze'),
    variation: handoff(d, 'vary'),
    refinement: handoff(d, 'polish'),
  }
}
