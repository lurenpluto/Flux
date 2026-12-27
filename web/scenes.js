import { aspects, dimensions, pair } from './catalog.js'
import { validateChoice } from './preferences.js'
import { fromIdea, fromImage, illustrate, restore, subject } from './recipe.js'
import { poemPhrases } from './story.js'

export const sceneFields = ['style', 'composition', 'light', 'mood']
export const sceneStages = ['idea', 'vary', 'polish', 'render', 'remix']
export const modes = { fixed: '固定', input: '每次输入', free: '自由变化' }
export const poemStyles = [
  ['彩墨', '彩墨山水，矿物色层层晕染，保留宣纸肌理'],
  ['水墨', '写意水墨，墨色浓淡相生，远景以留白表现'],
  ['木刻', '套色木刻版画，明快色块与清晰有力的刀痕'],
  ['工笔', '工笔重彩，细线勾勒，绢本设色，层次严谨'],
  ['水彩', '透明水彩绘本，轻盈叠色，边缘保留水痕'],
  ['油画', '印象派油画，丰富的厚涂笔触和细腻的环境色'],
]
const palette = {
  style: poemStyles.map(([, zh]) => zh),
  composition: ['留白集中在远处，近景引导视线进入画面', '以疏密对比形成主次，画面重心偏一侧', '以层叠景深组织意象，突出主体轮廓'],
  light: ['遵循诗中时令，用冷暖变化表现远近', '忠于原诗的光源，低饱和色调中保留一处亮色', '依诗中时辰设色，明暗交界柔和'],
  mood: ['以景寄情，用空间的开合表达诗意', '提炼原文情绪，克制用色，保留余韵', '通过细微的自然变化传达诗的情感'],
}
export const isScene = (id) => typeof id === 'string' && /^scene-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)
const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) &&
  Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k))
const valid = (v, n) => typeof v === 'string' && !!v.trim() && v.length <= n && !v.includes('\0')

export function checkScene(row) {
  if (row.kind !== 'scene' || !isScene(row.id)) throw Error('创作场景的标识无效')
  if (row.deleted === true) return row
  if (!valid(row.name, 48) || !Number.isSafeInteger(row.date) || row.date < 0) throw Error('场景名称或时间无效')
  checkTemplate(row.template, row.photo)
  return row
}

function checkTemplate(t, photo) {
  if (!exact(t, ['type', 'aspect', 'lang', 'count', 'level', 'rules', 'ai']) ||
    t.type !== 'poetry' || !aspects.includes(t.aspect) || !['zh', 'en'].includes(t.lang) ||
    ![1, 2, 3, 4].includes(t.count) || ![0, 1, 2, 3].includes(t.level) ||
    !exact(t.rules, sceneFields) || t.ai !== null && !exact(t.ai, sceneStages) ||
    photo !== '' && (!valid(photo, 4000000) || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(photo) ||
      t.rules.style?.mode !== 'fixed')) throw Error('创作场景内容无效')
  for (const k of sceneFields) {
    const rule = t.rules[k]
    if (typeof rule?.mode !== 'string' || !Object.hasOwn(modes, rule.mode) || !exact(rule, rule.mode === 'fixed' ? ['mode', 'text'] : ['mode']) ||
      rule.mode === 'fixed' && !valid(rule.text, 1200)) throw Error('请检查场景中的' + dimensions[k])
  }
  if (t.ai) for (const k of sceneStages) validateChoice(t.ai[k])
}

export function sceneSummary(t) {
  return [t.aspect, t.count === 1 ? '整首一幅' : t.count + ' 幅组画',
    t.ai ? '场景 AI 设置' : '全局 AI 设置'].join(' · ')
}
export function sceneRules(t) {
  return Object.entries(modes).map(([mode, name]) => ({
    name, items: [...(mode === 'input' ? ['原诗'] : []),
      ...sceneFields.filter((k) => t.rules[k].mode === mode).map((k) => dimensions[k])],
  })).filter((v) => v.items.length)
}
export function sceneFrom(d, count = 1, previous) {
  const rules = Object.fromEntries(sceneFields.map((k) => {
    const mode = !d.locks.includes(k) ? 'free' : previous?.rules[k].mode === 'input' ? 'input' : 'fixed'
    return [k, mode === 'fixed' ? { mode, text: d.fields[k].zh } : { mode }]
  }))
  return { type: 'poetry', aspect: d.aspect, count, lang: d.lang, level: d.level, rules, ai: previous?.ai ?? null }
}

export function defaultPoetry(d) {
  const style = d.photo || subject(d) ? d.fields.style.zh : poemStyles[0][1]
  return {
    ...sceneFrom(d),
    rules: { style: { mode: 'fixed', text: style }, composition: { mode: 'free' }, light: { mode: 'free' }, mood: { mode: 'free' } },
  }
}
export function chooseVisual(key, avoid = '', random = Math.random) {
  const items = palette[key].filter((p) => p !== avoid)
  return pair(items[Math.floor(random() * items.length)])
}
export function poemLines(text) {
  const rows = text.trim().split(/[\r\n]+/).map((s) => s.trim()).filter(Boolean)
  const phrases = poemPhrases(text)
  if (rows.length > 1 && !phrases.every((s) => /^(?:\p{Script=Han}{5}|\p{Script=Han}{7})$/u.test(s))) return rows
  return phrases
}
export function poemFocus(d, line) {
  const scene = line ? pair('主景取自「' + line + '」，以其意象为画面重心，其余诗意融入远近景',
    'Center the composition on the imagery of “' + line + '”. Let the rest of the poem inform the setting.')
    : pair('通读全诗，以关键意象构成一个连贯的画面', 'Compose a coherent scene from the central imagery of the entire poem')
  return { ...d, fields: { ...d.fields, scene }, edits: {}, insight: '' }
}

export function composePoem(t, { text, title, photo = '', inputs = {} }, random) {
  const original = text.trim()
  const lines = poemLines(original)
  if (!lines.length) throw Error('请先输入诗文')
  const name = title.trim() || lines[0].slice(0, 24)
  if (!valid(name, 48)) throw Error('请填写诗文和有效的诗题')
  checkTemplate(t, photo)
  const base = photo ? fromImage(photo, [], t.aspect, name) : fromIdea(original)
  const d = illustrate({ ...base, id: '', colors: [], title: name, lang: t.lang, level: t.level, aspect: t.aspect }, original)
  d.locks = ['story']
  for (const k of sceneFields) {
    const rule = t.rules[k]
    if (rule.mode === 'free') d.fields[k] = chooseVisual(k, '', random)
    else {
      const text = rule.mode === 'input' ? inputs[k]?.trim() : rule.text
      if (!valid(text, 1200)) throw Error('这次需要填写「' + dimensions[k] + '」')
      d.fields[k] = pair(text)
      d.locks.push(k)
    }
  }
  return restore(poemFocus(d))
}
