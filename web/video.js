import { aspects } from './catalog.js'
import { restore, scope } from './recipe.js'
import { validateChoice } from './preferences.js'

export const modes = { text: '文字生视频', single: '图片动态化', story: '故事短片', pair: '首尾帧过渡' }
export const durations = [4, 5, 6, 8, 10, 12, 15]
export const modeFor = (n, pair) => n === 0 ? 'text' : n === 1 ? 'single' : pair && n === 2 ? 'pair' : 'story'

export function shotOf(row) {
  const d = row.recipe
  const field = (key) => d.fields[key][d.lang] || d.fields[key].zh
  const script = d.edits[scope({ ...d, format: 'video' })]
  const part = script?.split(/\n\n\d+(?:\.\d+)?–\d+(?:\.\d+)?s · /)[row.picture.index]
  const body = part?.split('\n')
  return {
    id: row.id, work: row.rev?.obj_id, file: row.file?.obj_id, title: d.title,
    scene: body?.[0] || field('scene'),
    motion: body?.slice(1).join('\n') || field('motion'),
  }
}

export function timeline(shots, seconds) {
  const at = (i) => Math.round(i * seconds * 10 / shots.length) / 10
  return shots.map((shot, i) => ({ ...shot, start: at(i), end: at(i + 1) }))
}

export function direction(shots, seconds, mode, notes, lang) {
  const en = lang === 'en'
  const safe = (text) => text.trim().replaceAll('@', '@@')
  if (!shots.length) return safe(notes)
  const shared = safe(notes)
  if (mode === 'pair') return [
    shared, en ? 'Move continuously from @{shot1} to @{shot2}.' : '从首帧 @{shot1} 自然过渡到尾帧 @{shot2}。',
    safe(shots[0].motion), safe(shots[1].motion),
  ].filter(Boolean).join('\n')
  return [
    shared,
    en ? 'Keep the characters and style consistent. One full-frame scene at a time. No text.' :
      '保持角色外观与画风一致。按顺序连续推进，每次只呈现一个画面，不拼图，无字幕。',
    ...timeline(shots, seconds).map((s, i) =>
      s.start + '–' + s.end + 's · @{shot' + (i + 1) + '} ' + safe(s.scene) + '\n' + safe(s.motion)),
  ].filter(Boolean).join('\n\n')
}

export function videoPlan(d, { name, shots, pair, notes, seconds, aspect, edge, audio, choice, parent, compressed }) {
  const recipe = restore({ ...d, format: 'video', aspect })
  const mode = modeFor(shots.length || Number(d.ref), pair)
  const positive = direction(shots, seconds, mode, notes, d.lang)
  if (!name.trim() || name.trim().length > 48) throw Error('请填写系列名称，最多 48 个字符')
  if (!positive || positive.length > 12000) throw Error('请将视频提示词控制在 1 至 12000 字符')
  if (shots.some((s) => !s.work || !s.file)) throw Error('分镜尚未同步到 OOD，完成同步后再生成')
  const input = {
    mode, shots: timeline(shots, seconds), notes, seconds, aspect, edge, audio, compressed: !!compressed,
    prompt: positive + (choice.skill ? '\n' + choice.skill.text.replaceAll('@', '@@') : ''),
  }
  validateVideoInput(input)
  validateChoice(choice)
  return {
    schema: 'flux.video-task.v1', id: crypto.randomUUID(), key: crypto.randomUUID(),
    name: name.trim(), sent: false, parent: shots[0]?.work ?? parent ?? null,
    recipe: { ...recipe, edits: { ...recipe.edits, [scope(recipe)]: positive } },
    input, choice: structuredClone(choice),
  }
}

export function validateVideoInput(v) {
  const shots = v?.shots
  if (!Array.isArray(shots) || shots.length > 4 || !Object.hasOwn(modes, v.mode) ||
    shots.length && modeFor(shots.length, v.mode === 'pair') !== v.mode ||
    !shots.length && !['text', 'single'].includes(v.mode) ||
    !aspects.includes(v.aspect) || !durations.includes(v.seconds) || ![0, 720, 1080].includes(v.edge) ||
    !['auto', 'none', 'generate'].includes(v.audio) || typeof v.compressed !== 'boolean' ||
    typeof v.notes !== 'string' || v.notes.length > 12000 ||
    typeof v.prompt !== 'string' || !v.prompt.trim() || v.prompt.length > 60000 ||
    new Set(shots.map((s) => s.id)).size !== shots.length ||
    shots.some((s, i) => !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s.id) ||
      !/^jobj:[a-f0-9]{64}$/.test(s.work) || !/^cyfile:[a-f0-9]{64}$/.test(s.file) ||
      ![s.id, s.title, s.scene, s.motion].every((str) => typeof str === 'string' && str.length <= 12000) ||
      s.start !== (i ? shots[i - 1].end : 0) || !Number.isFinite(s.end) || s.end <= s.start ||
      (i === shots.length - 1 && s.end !== v.seconds))) throw Error('视频参数或分镜引用无效')
}

export function videoRequest(input, resources) {
  const { mode, seconds, aspect, edge, audio, prompt, shots } = input
  const refs = mode === 'story'
  const n = mode === 'text' ? 0 : shots.length || 1
  if (resources.length !== n) throw Error('缺少视频参考素材')
  return {
    prompt,
    conditions: resources.map((resource, i) => ({
      id: 'shot' + (i + 1), resource,
      ...(refs ? { type: 'reference_image' } : { type: 'keyframe', position: i ? 'end' : 'start' }),
    })),
    output: {
      duration_seconds: seconds, aspect_ratio: aspect,
      ...(edge ? { size: { short_edge: edge } } : {}),
      ...(audio === 'auto' ? {} : { audio }),
    },
  }
}

export const noVideoModels = '当前账号没有可用的视频模型。请在 BuckyOS AI 中心接入支持视频生成的模型，或检查模型权限。'

export function capabilities(video) {
  if (!video) return '模型未提供能力明细，以路由预检为准'
  const spec = video.output
  const time = spec?.durations
  const positions = video.keyframes?.positions || []
  const pictures = video.references?.image?.max
  return [
    video.text_to_video !== false && '文字',
    positions.includes('start') && !video.keyframes.require_all && '单图',
    positions.includes('start') && positions.includes('end') && '首尾帧',
    pictures && '最多 ' + Math.min(pictures, video.references.max_total ?? Infinity) + ' 张参考图',
    time?.values?.length ? time.values.join(' / ') + ' 秒' :
      time?.min && time?.max ? time.min + '–' + time.max + ' 秒' : '',
    spec?.aspect_ratios?.join('、'),
    spec?.audio === 'always' && '始终有声',
    spec?.audio === 'never' && '无声',
  ].filter(Boolean).join(' · ')
}

export function supportsVideo(contract, need) {
  if (!contract || !need) return
  const { output, keyframes = [], reference_images: count = 0 } = need
  const spec = contract.output
  const duration = spec?.durations
  if (!keyframes.length && !count && contract.text_to_video === false) throw Error('此模型需要参考素材')
  if (keyframes.some((pos) => !contract.keyframes?.positions?.includes(pos)) ||
    contract.keyframes?.require_all && keyframes.length && keyframes.length !== contract.keyframes.positions.length) {
    throw Error('指定模型不支持所选首尾帧，请换用其他视频模型')
  }
  if (count && count > Math.min(contract.references?.image?.max ?? 0, contract.references?.max_total ?? Infinity)) throw Error('指定模型不支持 ' + count + ' 张参考图')
  if (output && duration && (duration.values?.length && !duration.values.includes(output.duration_seconds) ||
    output.duration_seconds < duration.min || output.duration_seconds > duration.max)) {
    throw Error('指定模型不支持该时长，请调整视频秒数')
  }
  if (spec?.aspect_ratios?.length && !(keyframes.length && spec.keyframe_aspect_ratio === 'input') &&
      output?.aspect_ratio && !spec.aspect_ratios.includes(output.aspect_ratio)) throw Error('指定模型不支持该画幅')
  if (output?.audio && (spec?.audio === 'always' && output.audio === 'none' ||
    spec?.audio === 'never' && output.audio === 'generate' || spec?.audio === 'unknown')) {
    throw Error('指定模型不支持该声音设置，请选择自动')
  }
}

export function videoWork(job, result) {
  const { original, cover, width, height, duration } = result
  const { id, name, recipe, parent, input, taskId, actual, selected, choice, usage, cost } = job
  const { mode, model, group, policy, skill } = choice
  return {
    id, kind: 'series', date: Date.now(), name, recipe, parent, original, cover,
    video: {
      ...input, mime: original.type, width, height, duration, taskId: taskId || null,
      actual: actual || null, selected: selected || null, skill: skill?.name ?? null,
      route: { mode, policy, ...(model ? { model } : {}), ...(group ? { group } : {}) },
      ...(usage ? { usage } : {}), ...(cost ? { cost } : {}),
    },
  }
}
