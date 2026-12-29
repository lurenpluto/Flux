import { extensions } from './media.js'
import { scope } from './recipe.js'
import { direction, shotOf, timeline } from './video.js'
import { imageCount } from './station.js'

export function draftShot(row) {
  const { recipe, picture } = row
  const { title, scene, motion } = shotOf(row)
  const edit = recipe.edits[scope({ ...recipe, format: 'image' })]
  const still = row.card ? picture.prompt : edit || (picture.skill ? scene : picture.prompt)
  return { title, scene, motion, still }
}

export function commonSetting(row) {
  const d = row.recipe
  const script = d.edits[scope({ ...d, format: 'video' })]
  return script && row.picture.total > 1 && d.insight || d.fields.style[d.lang] || d.fields.style.zh
}

export const previewSeconds = (count) => Math.max(4, count * 2)

export function project(name, rows, edits, setting, includeStills = true) {
  if (!rows.length || rows.length > imageCount || new Set(rows.map((r) => r.id)).size !== rows.length) {
    throw Error('请选择 1 至 ' + imageCount + ' 幅不同的作品')
  }
  const shots = rows.map((row, i) => {
    const { id, file, picture } = row
    const { title, scene, motion, still } = edits.get(id)
    if (!title.trim() || !scene.trim() || !motion.trim()) throw Error('请补全第 ' + (i + 1) + ' 镜的镜名、画面和运镜')
    return {
      title: title.trim(), scene: scene.trim(), motion: motion.trim(),
      still: includeStills ? still.trim() : '',
      width: picture.width, height: picture.height, mime: picture.mime, file: file?.obj_id,
    }
  })
  const seconds = previewSeconds(shots.length)
  return {
    name, setting: setting.trim(), shots: timeline(shots, seconds), seconds,
    script: direction(shots, seconds, 'story', setting, 'zh'),
  }
}

const num = (i) => String(i + 1).padStart(2, '0')
const range = (s) => s.start + '–' + s.end + ' 秒'

function stage(shots) {
  const { width, height } = shots[0]
  if (width === height) return { w: 1200, h: 1200 }
  return width > height ? { w: 1600, h: 900 } : { w: 900, h: 1600 }
}

export function directorOperations({ name, setting, shots, seconds, script }) {
  const ops = []
  function add(id, type, parent, title, payload, placement) {
    ops.push({
      op: 'entity.create', entity_id: id, type_id: 'buckyos.' + type, parent_id: parent,
      order_key: 'k' + String(ops.length).padStart(3, '0') + 'a',
      ...(title && { name: title }), payload, ...(placement && { placement }),
    })
  }
  function surface(id, title) {
    add(id + '-content', 'container', 'canvas-content', title, { kind: 'folder', title, system: 'surface_content', surface_id: id })
    add(id, 'container', 'surfaces', title, { kind: 'surface', title, layout: { mode: 'free' }, content_folder_id: id + '-content' })
  }
  function block(page, type, id, title, x, y, w, h, options) {
    add('block-' + id, 'cell', page, '', { view: { type }, title, source_ref: { entity_id: id }, ...options }, { x, y, w, h })
  }
  function text(id, title, paragraphs) {
    const content = [title, ...paragraphs].filter(Boolean).map((line, i) => ({
      type: i ? 'paragraph' : 'heading', attrs: { block_id: id + '-' + i, ...(!i && { level: 2 }) },
      content: [{ type: 'text', text: line }],
    }))
    add(id, 'richtext', 'data', title, { content: { type: 'doc', content } })
  }
  surface('board', '分镜墙')
  surface('desk', '导演桌')
  const frame = stage(shots)
  const zoom = 3
  const width = frame.w / zoom, height = frame.h / zoom
  const columns = Math.min(shots.length, width < height ? 3 : 2)
  const col = Math.max(width < height ? 348 : 470, width) + 44
  const wide = Math.max(690, col * columns - 44)
  text('setting', '共用设定', [name, setting, '点右上角播放按钮，选择「本机放映」。从左上角切到「导演桌」修改分镜、比较拍法。'])
  block('board', 'richtext', 'setting', name, 48, 40, wide, 200)
  const steps = []
  const records = []
  for (const [i, shot] of shots.entries()) {
    const n = num(i), title = n + ' · ' + shot.title
    const x = 48 + i % columns * col
    const y = 284 + Math.floor(i / columns) * (height + 312)
    const cx = x + (col - 44) / 2, cy = y + height / 2
    const scale = Math.min(width / shot.width, height / shot.height) * 0.99
    const w = Math.round(shot.width * scale), h = Math.round(shot.height * scale)
    add('still' + n, 'asset-ref', 'data', '画面 ' + n, {
      object_id: shot.file, file_name: 'Flux-' + n + '.' + extensions[shot.mime],
    })
    block('board', 'asset', 'still' + n, title, Math.round(cx - w / 2), Math.round(cy - h / 2), w, h)
    text('notes' + n, title, [range(shot) + ' · ' + shot.motion, shot.still || shot.scene])
    block('board', 'richtext', 'notes' + n, '镜头笔记 ' + n, x, y + height + 16, col - 44, 232)
    add('camera' + n, 'viewport', 'shows', title, {
      title, surface_ref: { entity_id: 'board' }, center: { x: cx, y: cy }, zoom, notes: shot.motion, caption: title,
    })
    steps.push({ id: 'step' + n, target: { kind: 'viewport', entity_id: 'camera' + n }, transition: 'fade' })
    records.push({ record_id: 'shot' + n, values: { shot: title, time: range(shot), scene: shot.scene, motion: shot.motion } })
  }
  const premiere = name + ' · 分镜试映'
  add('premiere', 'show-path', 'shows', premiere, { title: premiere, stage: frame, purpose: 'presentation', background: '#191b24', steps })
  const columnsById = { shot: ['镜头', 164], time: ['时间', 84], scene: ['画面', 350], motion: ['动作与运镜', 320], note: ['修改意见', 192] }
  add('cues', 'table-source', 'data', '导演表', {
    title_field_id: 'shot', fields: Object.entries(columnsById).map(([field_id, [name]]) =>
      ({ field_id, name, type: 'text', required: field_id === 'shot' })),
  })
  ops.push({ op: 'table.insert_records', source_id: 'cues', records })
  const top = Math.max(296, 208 + shots.length * 39)
  block('desk', 'table', 'cues', '导演表 · 双击修改', 48, 40, 1150, top - 76, {
    fields: Object.entries(columnsById).map(([field_id, [, width]]) => ({ field_id, width })),
    config: { grid_style: 'striped' },
  })
  text('script', '全片提示词 · ' + seconds + ' 秒', [
    '按镜号依次附上图片。这里和分镜墙保留导入时的版本，修改导演表后可自行调整。', ...script.split(/\n+/),
  ])
  block('desk', 'richtext', 'script', '全片提示词', 48, top, 490, 780)
  function wish(id, title, prompt, inputs, output, y) {
    add(id, 'wish', 'desk-content', title, {
      title, prompt, executor: 'xllm', output_mode: 'overwrite',
      inputs: inputs.map((entity_id) => ({ entity_id, version: { mode: 'follow' } })),
      output: { container_id: 'desk-content', surface_id: 'desk', name: output },
    })
    block('desk', 'wish', id, title, 690, y, 508, 374)
  }
  wish('rewrite', '再拍一条 · 运镜提案',
    '参照「共用设定」和「导演表」，针对有修改意见的镜头，若没有则选第 ' + Math.ceil(shots.length / 2) +
      ' 镜，给出两种有差异的动作、机位和衔接方案。只输出文字，保留原稿，不调用图片或视频生成。',
    ['setting', 'cues'], '运镜提案', top)
  const pair = shots.length > 1
  wish('preview', '单镜试片 · 可能计费',
    '参考「导演表」和「共用设定」，以「画面 01」为首帧' + (pair ? '、「画面 02」为尾帧' : '') +
      '，仅生成一段 4 秒试片。按第一镜的动作和运镜，保持人物、画风和构图连续，无字幕。条件不支持时停止并说明原因。',
    ['setting', 'cues', 'still01', ...(pair ? ['still02'] : [])], '过渡试片', top + 404)
  return ops
}
