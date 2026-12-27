import { generate, restore, scope, source, subject } from './recipe.js'
import { validateChoice } from './preferences.js'
import { readStory, shotRecipe, still } from './story.js'

export const paintStage = (d) => d.ref ? 'remix' : 'render'
export function frameNotes(d, n) {
  const en = d.lang === 'en'
  const frames = en
    ? [
      'An opening moment, introduce the subject in its surroundings.',
      'The next moment. Let a small movement hint that something is about to change.',
      'A turning point. Draw attention to a telling detail in the scene.',
      'A quiet ending. Echo the opening motif, with a subtle trace of what happened.',
    ]
    : [
      '初见。交代主体和周围环境的关系，故事刚刚开始。',
      '靠近。延续上一刻，让一个细小的动作预示变化。',
      '转折。突出场景里一个关键细节，让故事发生微妙变化。',
      '余韵。呼应开场的视觉意象，留下故事发生过的痕迹。',
    ]
  return n === 1 ? [''] : [...frames.slice(0, n - 1), frames.at(-1)]
}
export function paintPrompt(d, base, note, skill) {
  const parts = [base.trim()]
  if (note.trim()) {
    parts.push(
      d.lang === 'en'
        ? 'A single illustration from a series. Keep the subject, style and locked elements consistent. No panels or captions. ' +
          note.trim()
        : '同系列中的独立一幅图。保持主体、画风和锁定元素一致，不分格，不加标题。' + note.trim(),
    )
  }
  const positive = parts.join('\n')
  const prompt = skill ? positive + '\n' + skill.text : positive
  return { positive, prompt }
}
export function framePrompts(d, base, notes, skill, board) {
  return board
    ? board.shots.map((shot) => paintPrompt(d, still(d, board, shot), '', skill))
    : notes.map((note) => paintPrompt(d, base, note, skill))
}

export function plan(d, { name, base, notes, choice, parent, negative, board, scene = false }) {
  const recipe = structuredClone(restore(d))
  validateChoice(choice)
  if (!name.trim() || name.trim().length > 48) throw Error('请输入 1 到 48 字的系列名称')
  if (recipe.format !== 'image' || !board && !base?.trim() || recipe.ref && !source(recipe)) {
    throw Error('请确认图片配方、参考图和提示词')
  }
  if (board) board = readStory(board, board.shots?.length)
  else if (!Array.isArray(notes) || notes.length < 1 || notes.length > 4) throw Error('每次可生成 1 到 4 张图片')
  const items = framePrompts(recipe, base, notes, choice.skill, board).map(({ positive, prompt }) => {
    if (positive.length > 12000) throw Error('每张提示词含分镜限 12000 字符，请精简后重试')
    return { id: crypto.randomUUID(), key: crypto.randomUUID(), positive, prompt, sent: false, done: false }
  })
  return {
    schema: scene ? 4 : board ? 3 : 2,
    ...(board ? { board } : {}),
    id: crypto.randomUUID(),
    name: name.trim(),
    recipe: board ? recipe : { ...recipe, title: name.trim() },
    parent: parent ?? null,
    choice: structuredClone(choice),
    negative: negative ? generate(recipe, 'negative') : '',
    items,
  }
}

export function restoreBatch(batch) {
  if (![1, 2, 3, 4].includes(batch.schema)) throw Error('无法读取本机生图任务，请更新 Flux')
  validateChoice(batch.choice)
  for (const item of batch.items) if (item.choice) validateChoice(item.choice)
  if (batch.schema === 4 && !subject(restore(batch.recipe))) throw Error('本机场景生图任务缺少原文')
  if (batch.schema === 3 || batch.schema === 4 && batch.board) {
    const board = readStory(batch.board, batch.items.length)
    if (batch.items.some((item, i) => item.positive !== still(batch.recipe, board, board.shots[i]))) {
      throw Error('本机分镜与生图任务不匹配')
    }
    return { ...batch, board }
  }
  return batch.schema === 4 ? batch : { ...batch, schema: 2 }
}

export function prepareFrame(batch, item, choice) {
  if (item.sent || item.done) return
  validateChoice(choice)
  item.choice = structuredClone(choice)
  item.prompt = paintPrompt(batch.recipe, item.positive, '', choice.skill).prompt
}

export function artwork(batch, item, result) {
  const { choice, name, parent, items, board } = batch
  const index = items.indexOf(item)
  const recipe = board ? shotRecipe(batch.recipe, board, index) : batch.recipe
  const { original, cover, width, height } = result
  return {
    id: item.id,
    kind: 'series',
    name,
    date: Date.now(),
    parent,
    recipe: { ...recipe, edits: { ...recipe.edits, [scope(recipe)]: item.positive } },
    cover,
    original,
    picture: {
      batch: batch.id,
      index: index + 1,
      total: items.length,
      width,
      height,
      mime: original.type,
      prompt: item.prompt,
      negative: batch.negative,
      actual: item.actual || null,
      selected: item.selected || null,
      taskId: item.taskId || null,
      skill: (item.choice ?? choice).skill?.name ?? null,
    },
  }
}

export async function runFrame(batch, item, { os, db, library, refresh }, report) {
  const save = () => db.keepRender(batch)
  if (item.done || library.rows.has(item.id)) throw Error('此项已有记录，不会重复生成')
  delete item.error
  let diagnostic
  await save()
  try {
    const result = await os.paint(batch, item, report, save)
    report({ phase: '保存到我的系列' })
    const record = artwork(batch, item, result)
    if (library.rows.has(record.id)) throw Error('此项已在另一页面保存')
    await library.edit(record)
    item.done = true
    refresh()
  } catch (e) {
    item.error = String(e.message || '图片生成失败').slice(0, 240)
    item.failed = !!e.terminal || !item.sent
    diagnostic = e.diagnostic
  }
  await save()
  return diagnostic
}
