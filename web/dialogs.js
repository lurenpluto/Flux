import { sceneRules, sceneSummary } from './scenes.js'
import { dimensions, formats, levels } from './catalog.js'
import {
  applyAnswer, brief, bundle, choices, fromIdea, generate, handoff, illustrate, parseAnswer, scope, source, subject,
  suggestedTitle, variationHint,
} from './recipe.js'
import { describe, stageFor, stages, withSkill } from './preferences.js'
import { icon } from './icons.js'
import { extensions, receipts } from './media.js'
import { $, button, callDetails, esc, showUsage } from './view.js'
import { usageLabel } from './usage.js'
import { poemBoard, readStory, still, storyBrief, storyExample, storySource, videoScript } from './story.js'

const dialog = $('#popup')
let timer
export function toast(text) {
  if (dialog.open) {
    $('#error').textContent = text
    $('#error').hidden = false
    return
  }
  const el = $('#toast')
  el.textContent = text
  el.hidden = false
  clearTimeout(timer)
  timer = setTimeout(() => el.hidden = true, 3100)
}
export function close() {
  dialog.close()
}

export async function ask(title, action, message, { glyph, detail, note, danger = false } = {}) {
  const box = $('#decision')
  if (box.open || box.onclose) return false
  box.classList.toggle('danger', danger)
  $('#decision-title').innerHTML = icon(glyph) + esc(title)
  $('#decision-message').textContent = message
  for (const [id, text] of [['detail', detail], ['note', note]]) {
    const line = $('#decision-' + id)
    line.hidden = !text
    line.textContent = text ?? ''
  }
  box.querySelector('[value=accept]').textContent = action
  box.returnValue = ''
  box.showModal()
  return new Promise((resolve) => {
    box.onclose = () => {
      box.onclose = null
      resolve(box.returnValue === 'accept')
    }
  })
}

export function modal(title, body, full = false) {
  $('#popupTitle').textContent = title
  $('#body').innerHTML = body
  $('#error').hidden = true
  dialog.className = full ? 'full' : ''
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
}
const footer = (contents) => '<div class="modal-actions">' + contents + '</div>'
const submitActions = (title) => footer(button('close', '取消') + button('submit', title, 'primary'))
const area = (id, label, value = '', rows = 3, limit = 1200) =>
  `<label class="stack">${label}<textarea id="${id}" rows="${rows}" maxlength="${limit}">${
    esc(value)
  }</textarea></label>`
function on(id, action) {
  const el = $('#body [data-act="' + id + '"]')
  el.onclick = async () => {
    el.disabled = true
    try {
      await action()
    } catch (e) {
      toast(e.message)
    } finally {
      el.disabled = false
    }
  }
}

export async function copy(text, container = dialog.open ? dialog : document.body) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const el = document.createElement('textarea')
    el.value = text
    el.style.position = 'fixed'
    el.style.opacity = 0
    container.append(el)
    el.select()
    const ok = document.execCommand('copy')
    el.remove()
    if (!ok) throw Error('浏览器限制复制，请选中文字后手动复制')
  }
}
export function download(url, name) {
  const a = document.createElement('a')
  a.href = url
  a.download = name.replace(/[\\/:*?"<>|]/g, '_')
  a.click()
}
function file(data, type, name) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  download(url, name)
  setTimeout(() => URL.revokeObjectURL(url), 15000)
}
function reference(d) {
  download(source(d), d.title + (d.kind === 'image' ? '.jpg' : '.webp'))
}
export function expand(d) {
  modal(
    d.title,
    `<img src="${source(d)}" alt="完整参考图">${footer(button('download', '保存参考图', '', 'out'))}`,
    true,
  )
  on('download', () => reference(d))
}

export function idea(d, accept) {
  const examples = ['一间开在月球上的旧书店', '雨后的赛博朋克城市，像素画', '一座水彩灯塔，天空飞过一群海鸥']
  modal(
    '从文字开始',
    area('idea', '想画什么？', d.kind === 'text' ? d.idea : '', 4, 1000) +
      '<div class="tags">' + examples.map((s, i) => `<button data-example="${i}">${s}</button>`).join('') +
      '</div><p>先在本地组合配方，之后可以继续用 AI 扩展细节。</p>' + submitActions('创建配方'),
  )
  const input = $('#idea')
  input.placeholder = '描述画面、场景或想表达的情绪…'
  input.focus()
  for (const el of document.querySelectorAll('[data-example]')) {
    el.onclick = () => input.value = examples[el.dataset.example]
  }
  on('submit', () => {
    const result = fromIdea(input.value)
    close()
    accept(result)
  })
}

export function field(d, k, accept) {
  const list = choices(k)
  const value = d.fields[k]
  const story = k === 'story'
  modal(
    story ? '故事与诗文' : '编辑' + dimensions[k],
    (story ? '<details class="story-presets"><summary>从内置故事中选择</summary>' : '') +
      '<div class="tags">' +
      list.map((v, i) =>
        `<button data-pick="${i}" aria-pressed="${v.zh === value.zh}">${
          esc(v.zh.split(/[，。]/)[0].slice(0, 14))
        }</button>`
      ).join('') + '</div>' + (story ? '</details>' : '') +
      area('description', story ? '故事、诗句或短文' : '描述', value.zh, 5) +
      (story ? `<label class="switch"><input id="as-subject" type="checkbox" ${subject(d) ? 'checked' : ''}>按原文作画</label>
        <p id="subject-guide"></p>` : '') + submitActions('应用修改'),
  )
  const input = $('#description')
  const picks = [...document.querySelectorAll('[data-pick]')]
  const fixed = $('#as-subject')
  let explicit = false
  function describeMode() {
    $('#subject-guide').textContent = fixed.checked
      ? '锁定原文和画风，重置其余配方与提示词。AI 将围绕原文设计画面。最多 1000 字，可撤销。'
      : '作为普通故事参与衍生。手写诗文时可勾选「按原文作画」，让 AI 沿用画风、重构场景。'
  }
  if (fixed) {
    describeMode()
    fixed.onchange = () => {
      explicit = true
      describeMode()
    }
  }
  input.oninput = () => {
    if (fixed && !explicit) {
      fixed.checked = input.value.trim() === value.zh ? !!subject(d) : !list.some((v) => v.zh === input.value.trim())
      describeMode()
    }
    for (const b of picks) {
      b.setAttribute('aria-pressed', String(list[b.dataset.pick].zh === input.value.trim()))
    }
  }
  for (const el of picks) {
    el.onclick = () => {
      input.value = list[el.dataset.pick].zh
      input.oninput()
      input.focus()
    }
  }
  on('submit', () => {
    const text = input.value.trim()
    if (!text) throw Error('请填写描述')
    if (text === value.zh && (!fixed || fixed.checked === !!subject(d))) return close()
    const v = list.find((item) => item.zh === text) ?? { zh: text, en: '' }
    const next = fixed?.checked ? illustrate(d, text) : {
      ...d, fields: { ...d.fields, [k]: v }, edits: {},
      ...(story && subject(d) ? { locks: d.locks.filter((key) => key !== 'story'), idea: d.kind === 'text' ? text : '' } : {}),
    }
    close()
    accept(next)
  })
}

export function editPrompt(d, accept) {
  const id = scope(d)
  modal(
    '编辑提示词',
    area(
      'manual',
      formats[d.format] + ' · ' + d.aspect + ' · ' + (d.lang === 'zh' ? '中文' : 'English'),
      generate(d),
      9,
      12000,
    ) +
      '<p>保存到当前媒介、画幅、语言和参考模式。修改配方后会重新组合，之前的版本可从历史记录中找回。</p>' +
      footer(
        (d.edits[id] ? button('original', '恢复组合版') : '') + button('submit', '保存提示词', 'primary'),
      ),
  )
  const change = (text) => {
    const edits = { ...d.edits }
    if (text) edits[id] = text
    else delete edits[id]
    close()
    accept({ ...d, edits })
  }
  if (d.edits[id]) on('original', () => change(''))
  on('submit', () => {
    const text = $('#manual').value.trim()
    if (!text) throw Error('提示词不能为空')
    change(text)
  })
}

export function seriesName(title, records, mode, apply) {
  const rows = records.filter((x) => x.kind === 'series')
  const names = [...new Set(rows.map((x) => x.name))]
  const rename = mode === 'rename'
  const prompt = rename
    ? '将更新当前系列的 ' + rows.filter((x) => x.name === title).length +
      ' 个版本。同步后会按新名归档，旧归档保留。已分享的内容、进行中的任务和持续创作计划不变。'
    : mode === 'save'
    ? '只保存一份配方、参考图和提示词，不调用模型。生成图片时，每张成功的作品会自动带上配方，无需提前保存。'
    : '用于当前草稿与下一次保存。这里不会创建系列，也不会改动已保存的作品。'
  modal(
    rename ? '重命名系列' : mode === 'save' ? '保存配方到我的系列' : '选择作品系列',
    `<label class="stack">系列名称<input id="name" maxlength="48" value="${esc(title)}" ${rename ? '' : 'list="names"'}></label>
    ${rename ? '' : `<datalist id="names">${names.map((n) => `<option value="${esc(n)}"></option>`).join('')}</datalist>
    <div class="tags">${names.slice(0, 6).map((n) => `<button data-name="${esc(n)}">${esc(n)}</button>`).join('')}</div>`}
    <p>${esc(prompt)}</p>
    ${submitActions(rename ? '确认改名' : mode === 'save' ? '保存配方' : '使用此名称')}`,
  )
  const input = $('#name')
  input.select()
  for (const b of document.querySelectorAll('[data-name]')) b.onclick = () => input.value = b.dataset.name
  on('submit', async () => {
    const name = suggestedTitle(input.value)
    if (!name) throw Error('请填写 1 到 48 字的系列名')
    if (name === title && mode !== 'save') return close()
    if (rename && names.includes(name)) throw Error('同名系列已存在，请换个名称')
    await apply(name)
    close()
    toast((rename ? '系列已改名为' : mode === 'save' ? '配方已保存到' : '新作品将保存到') + '「' + name + '」')
  })
}

export function exportWork(d) {
  modal(
    '导出创作',
    `<p>文本稿用于继续创作。JSON 包含初始想法、取色、配方、锁定项、三种媒介的双语提示词和 AI 任务说明，可重新导入 Flux。上传图片随包保存为缩放副本。</p>
    ${button('fullbrief', '复制详细配方与双语提示词', '', 'copy')}
    ${button('txt', '下载配方和提示词 · TXT', '', 'out')}
    ${button('recipe', '下载完整创作包 · JSON', 'ink', 'out')}
    ${source(d) ? button('download', '单独下载参考图', '', 'image') : ''}
    ${button('import', '导入已有创作包', '', 'upload')}`,
  )
  on('recipe', () => file(JSON.stringify(bundle(d), null, 2), 'application/json', d.title + '.flux.json'))
  on('fullbrief', async () => {
    await copy(brief(d))
    $('#body [data-act="fullbrief"]').textContent = '已复制详细配方'
  })
  on(
    'txt',
    () =>
      file(brief(d) + '\n\n继续衍生\n\n' + handoff(d, 'vary'), 'text/plain;charset=utf-8', d.title + '.txt'),
  )
  if (source(d)) on('download', () => reference(d))
}

const dock = $('#aiDock')
let active
export function reopen() {
  if (!active) return
  modal('BuckyOS AI', '')
  $('#body').append(active.panel)
  active.trace?.restoreScroll()
  dock.hidden = true
}
dialog.addEventListener('close', () => {
  dock.hidden = !active || dialog.open
})

function outputPreview(next, task) {
  if (task === 'polish') return `<p class="polished">${esc(generate(next))}</p>`
  const name = task === 'analyze' && next.kind === 'image' && !subject(next)
    ? `<label class="stack">系列名 · 可修改<input id="ai-title" maxlength="48" value="${esc(next.title)}"></label>`
    : ''
  return name + (next.insight ? `<p class="insight-line">${esc(next.insight)}</p>` : '') +
    '<dl class="ai-fields">' +
    Object.entries(dimensions).map(([k, label]) => `<dt>${label}</dt><dd>${esc(next.fields[k].zh)}</dd>`)
      .join('') +
    '</dl>'
}

function storyEditor(el, d, board, reply) {
  el.innerHTML = `
    <div class="board-head"><strong>${esc(board.title)}</strong><span>${board.shots.length} 镜 · ${d.aspect}</span></div>
    <details class="board-shared"><summary>共用设定 · 角色与画风</summary>
      ${area('continuity', '所有画面都会使用这段描述', board.continuity)}
    </details>
    ${board.shots.map((shot, i) => `<details class="shot">
      <summary><b>0${i + 1}</b><span><strong>${esc(shot.title)}</strong><small>${esc(shot.image)}</small></span>${icon('down')}</summary>
      ${area('still-' + i, '画面提示词', shot.image, 3)}
      ${area('motion-' + i, '动作与运镜 · 只用于视频', shot.motion, 2)}
    </details>`).join('')}
    <div class="group">${button('copy-stills', '复制图片提示词', 'small', 'copy')}${
      button('copy-video', '复制 8 秒视频提示词', 'small', 'video')
    }</div>`
  const rows = [...el.querySelectorAll('.shot')]
  for (const row of rows) {
    row.querySelector('textarea').oninput = (e) => row.querySelector('small').textContent = e.target.value
  }
  const edited = () => ({
    title: board.title,
    continuity: el.querySelector('#continuity').value,
    shots: rows.map((row, i) => ({
      title: board.shots[i].title,
      image: row.querySelector('#still-' + i).value,
      motion: row.querySelector('#motion-' + i).value,
    })),
  })
  const read = () => readStory(edited(), rows.length)
  el.oninput = () => {
    $('#error').hidden = true
    reply.value = JSON.stringify(edited(), null, 2)
  }
  for (const b of el.querySelectorAll('button')) {
    b.onclick = async () => {
      try {
        const value = read()
        const video = b.dataset.act === 'copy-video'
        await copy(video ? videoScript(d, value) : value.shots.map((shot, i) =>
          (i + 1) + ' · ' + shot.title + '\n' + still(d, value, shot)
        ).join('\n\n'))
        const original = b.innerHTML
        b.textContent = '已复制'
        b.disabled = true
        setTimeout(() => {
          b.innerHTML = original
          b.disabled = false
        }, 1500)
      } catch (e) {
        toast(e.message)
      }
    }
  }
  return read
}

export function assistant(d, os, task, accept, preference, settings, openBoard, seed) {
  if (active) return reopen()
  const poetry = !!seed?.poetry || task === 'poem'
  let series = !!seed?.count
  const draft = { poetry, outline: seed?.outline ?? (subject(d) || d.idea), count: seed?.count ?? 4 }
  const options = { name: seed?.name, negative: seed?.negative }
  const titles = poetry
    ? { poem: '解诗', vary: '诗画组图', polish: '润色提示词' }
    : { analyze: source(d) ? '识图' : '拆解想法', vary: '创意衍生', polish: '润色提示词' }
  const root = document.createElement('div')
  root.className = 'ai-panel'
  const get = (selector) => root.querySelector(selector)
  const action = (id) => get('[data-act="' + id + '"]')
  const job = { panel: root }
  modal('BuckyOS AI', '')
  $('#body').append(root)
  async function finish(next, usage) {
    if (!await accept(next, usage)) return
    active = null
    close()
    toast('已应用结果，可从历史记录恢复原稿')
  }
  function draw() {
    const story = task === 'vary' && series ? draft : null
    const title = story && !poetry ? '故事分镜' : titles[task]
    root.classList.toggle('story-panel', !!story)
    const picture = task === 'analyze' && source(d)
    const stage = stageFor(task, picture)
    const route = stages[stage].logical
    let choice = preference(stage)
    const locks = d.locks.map((k) => dimensions[k]).join('、')
    const description = story
      ? d.aspect + ' · ' + (d.lang === 'zh' ? '中文' : 'English') + (d.ref ? ' · 生图时附参考图' : '') +
        (locks ? ' · 保留' + locks : '')
      : task === 'poem'
      ? '从原诗提炼意象、时令与情感，安排构图和光色。保留' + locks + '。'
      : task === 'analyze'
      ? (picture ? '提取画风、构图和光色，推荐系列名。应用后仍是草稿。' : '把文字想法扩展成完整配方。')
      : task === 'vary'
      ? '衍生幅度 · ' + levels[d.level] + (locks ? '　保留' + locks : '　无锁定项') + '。' +
        variationHint(d) + '。'
      : subject(d) ? '保留原文和画风，把意象润色成可直接绘制的画面描述。' : '根据当前配方润色' + formats[d.format] + '提示词。'
    root.innerHTML = `
      <div class="seg ai-steps" aria-label="创作阶段">${
      Object.entries(titles).map(([key, label]) =>
        `<button data-step="${key}" aria-pressed="${key === task}">${label}</button>`
      ).join('')
    }</div>
      <div class="ai-source">
        ${source(d) ? `<img src="${source(d)}" alt="">` : ''}
        <div><strong>${story && !source(d) ? '文字配方' : esc(d.title)}</strong><p>${esc(description)}</p></div>
      </div>
      ${subject(d) && !story ? `<div class="subject-excerpt"><b>按原文作画</b>${esc(subject(d))}</div>` : ''}
      ${task === 'vary' ? `<div ${poetry ? 'hidden' : ''} class="seg story-switch" aria-label="衍生方式">
        <button data-variation="single" aria-pressed="${!story}">单张创意</button>
        <button data-variation="series" aria-pressed="${!!story}">${icon('gallery')}故事系列</button>
      </div>` : ''}
      ${story ? `<div class="story-setup">
        <div class="line"><label for="story-outline">${subject(d) ? '按原文顺序分镜' : '故事经过'}</label><button class="btn small" data-example ${poetry ? 'hidden' : ''}>填入示例</button></div>
        <textarea id="story-outline" ${poetry ? 'readonly' : ''} rows="4" maxlength="1000" placeholder="谁在什么地方？发生了什么变化？最后留下了什么？">${esc(story.outline)}</textarea>
        <div class="line"><span>${poetry ? '组画幅数' : '分镜数量'}</span><div class="seg" aria-label="分镜数量">${[2, 3, 4].map((n) =>
          `<button data-shots="${n}" aria-pressed="${n === story.count}">${n} 张</button>`
        ).join('')}</div></div>
      </div>` : ''}
      ${poetry && story ? '<button class="btn small" data-group-local>按原句排画 · 不调用解诗模型</button>' : ''}
      <button class="ai-plan" data-config>${icon('settings')}<span></span><b>设置</b>${icon('next')}</button>
      <section class="ai-status">
        <div class="line"><strong class="ai-state" role="status">BuckyOS AICC</strong><span class="elapsed"></span></div>
        <div class="ai-model">${route}</div>
        <p class="ai-meta">${
      os.user
        ? story ? (poetry ? 'AI 编排调用一次文字模型，可能计费。确认组画后再生图。' : '先调用一次文字模型，可能产生费用。确认分镜后再生图。')
        : (picture ? '发送压缩参考图和任务说明' : '仅发送文字任务') + '，调用可能产生费用。'
        : '需要登录 BuckyOS 才能使用系统模型。'
    }</p>
        <p class="ai-sample" hidden></p>
      </section>
      <p class="ai-error" role="alert" hidden></p>
      <div class="ai-output" hidden></div>
      <div class="ai-actions">${
      os.user
        ? button('run', story ? (poetry ? 'AI 编排组画' : '生成故事分镜') : '开始' + title, 'primary', 'spark')
        : os.login
        ? button('login', '登录 BuckyOS', 'primary')
        : ''
    }</div>
      <details class="handoff" ${!os.user && !os.login ? 'open' : ''}>
        <summary>高级 · 交给外部模型</summary>
        <p>${
      picture ? '请把参考图与任务说明一起交给外部模型。' : '复制任务说明，在自己的模型中继续创作。'
    }</p>
        <textarea aria-label="任务说明" readonly rows="4" id="instruction"></textarea>
        <div class="group">${button('brief', '复制任务说明', 'small', 'copy')}${
      picture ? button('download', '保存参考图', 'small', 'out') : ''
    }</div>
        ${area('reply', '返回结果（JSON）', '', 4, 40000)}
        ${footer(button('submit', story ? '检查并预览分镜' : '检查结果并应用', 'ink', 'check'))}
      </details>`
    const reply = get('#reply')
    const config = get('[data-config]')
    const showChoice = () => {
      choice = preference(stage)
      const summary = describe(choice)
      config.querySelector('span').textContent = summary
      config.title = summary
      if (!active) {
        get('.ai-model').textContent = choice.mode === 'model' ? '指定模型 · ' + choice.model : route
      }
      updateBrief()
    }
    function updateBrief() {
      get('#instruction').value = withSkill(story ? storyBrief(d, story) : handoff(d, task), choice.skill)
      action('brief').textContent = '复制任务说明'
    }
    const outline = get('#story-outline')
    if (story) {
      outline.oninput = () => {
        $('#error').hidden = true
        outline.setCustomValidity('')
        story.outline = outline.value
        updateBrief()
      }
      get('[data-example]').onclick = async () => {
        if (outline.value.trim() && !await ask(
          '替换故事内容？', '使用示例', '将用「茶杯里的云鲸」替换你写的故事。', { glyph: 'story' },
        )) return
        outline.value = storyExample
        outline.oninput()
      }
      for (const b of root.querySelectorAll('[data-shots]')) {
        b.onclick = () => {
          story.count = Number(b.dataset.shots)
          for (const el of root.querySelectorAll('[data-shots]')) el.setAttribute('aria-pressed', String(el === b))
          updateBrief()
        }
      }
    }
    showChoice()
    config.onclick = () => settings(stage, showChoice)
    const stageButtons = root.querySelectorAll('[data-step], [data-variation], [data-group-local]')
    for (const b of stageButtons) {
      if (b.hasAttribute('data-group-local')) continue
      b.onclick = async () => {
        if (b.getAttribute('aria-pressed') === 'true') return
        if (reply.value.trim() && !await ask(
          '切换创作阶段？', '切换阶段', '切换后会清空尚未应用的结果。', { glyph: 'roll' },
        )) return
        active = null
        if (b.dataset.step) {
          task = b.dataset.step
          if (poetry) series = task === 'vary'
        }
        else series = b.dataset.variation === 'series'
        $('#error').hidden = true
        draw()
      }
    }
    function checkOutline() {
      if (story && !story.outline.trim()) {
        outline.focus()
        outline.setCustomValidity('先写下故事经过，或填入示例')
        outline.reportValidity()
        throw Error(outline.validationMessage)
      }
    }
    on('brief', async () => {
      checkOutline()
      await copy(get('#instruction').value)
      action('brief').textContent = '已复制'
    })
    if (picture) on('download', () => reference(d))
    if (os.login) on('login', () => os.login())
    on('submit', () => {
      $('#error').hidden = true
      if (story) {
        checkOutline()
        review(readStory(parseAnswer(reply.value), story.count))
      } else return finish(applyAnswer(d, reply.value, task, undefined, seed?.focus))
    })
    const controls = get('.ai-actions')
    const status = get('.ai-status')
    const state = get('.ai-state')
    const elapsed = get('.elapsed')
    const model = get('.ai-model')
    const info = get('.ai-meta')
    let trace
    const preview = get('.ai-output')
    const failure = get('.ai-error')
    const sample = get('.ai-sample')
    const advanced = get('.handoff')
    let data = {}
    const discard = () => {
      active = null
      close()
    }
    const local = get('[data-group-local]')
    if (local) local.onclick = () => {
      try {
        review(null)
      } catch (e) {
        toast(e.message)
      }
    }
    function review(board) {
      const manual = !board
      if (poetry) board = poemBoard(d, story.count, board)
      if (local) local.hidden = true
      active = job
      get('.ai-source').hidden = true
      get('.story-switch').hidden = true
      get('.story-setup').hidden = true
      config.hidden = true
      failure.hidden = true
      advanced.open = false
      state.textContent = poetry ? '组画已就绪 · 每幅均可修改' : '分镜已就绪 · 点开每镜可修改'
      if (!data.query) {
        model.textContent = manual ? '原诗分组 · 未调用模型' : '外部模型'
        info.textContent = '可复制整组提示词或继续生图'
      }
      dock.classList.add('ready')
      dock.querySelector('span').textContent = poetry ? '诗画组图 · 已就绪' : '故事分镜 · 已就绪'
      preview.hidden = false
      const source = storySource(d, story.outline)
      const read = storyEditor(preview, source, board, reply)
      controls.innerHTML = button('discard', poetry ? '重新编排' : '重写故事') +
        button('apply', '下一步 · 确认生图', 'primary', 'next')
      action('discard').onclick = async () => {
        if (!await ask(
          poetry ? '重新编排组画？' : '重新编辑故事？', poetry ? '重新编排' : '重写故事',
          '当前分镜和对分镜的修改都会清空。', { glyph: 'story', danger: true },
        )) return
        active = null
        $('#error').hidden = true
        draw()
      }
      action('apply').onclick = () => {
        try {
          $('#error').hidden = true
          openBoard(source, { board: read(), options, submitted: discard }, data.query ? data.usage ?? {} : null)
        } catch (e) {
          toast(e.message)
        }
      }
      if (dialog.open && root.isConnected) dialog.scrollTop = 0
    }
    if (!os.user) return
    async function run(resume = false) {
      try {
        checkOutline()
      } catch (e) {
        toast(e.message)
        return
      }
      if (!resume && reply.value.trim() && !await ask(
        '替换当前结果？', '重新调用', '调用 AI 会替换尚未应用的结果，可能产生费用。', { glyph: 'spark' },
      )) return
      active = job
      config.disabled = true
      const start = Date.now()
      if (!resume) {
        data = {}
        trace?.el.remove()
        trace = callDetails(copy)
        job.trace = trace
        status.append(trace.el)
      }
      $('#error').hidden = true
      for (const el of [sample, preview, failure, advanced]) el.hidden = true
      advanced.open = false
      status.classList.add('processing')
      for (const b of stageButtons) b.disabled = true
      for (const b of root.querySelectorAll('.story-setup button, .story-setup textarea')) b.disabled = true
      controls.innerHTML = button('minimize', '收起，后台等待', '', 'down')
      action('minimize').onclick = close
      dock.classList.remove('ready')
      const seconds = () => Math.floor((Date.now() - start) / 1000)
      const tick = () => {
        elapsed.textContent = seconds() + ' 秒'
        dock.querySelector('span').textContent = title + ' · ' + state.textContent + ' · ' +
          elapsed.textContent
      }
      function report(patch) {
        trace.report(patch)
        Object.assign(data, patch)
        state.textContent = data.phase
        model.textContent = data.actual
          ? '实际模型 · ' + data.actual + (data.fallback ? '（已切换）' : '')
          : data.selected
          ? (choice.mode === 'model' ? '指定模型 · ' : '预选模型 · ') + data.selected
          : route + ' · 由 AICC 选择模型'
        const usage = (data.usage || data.ended && data.query) ? usageLabel([data.usage]) : ''
        info.textContent = [route, data.image, usage].filter(Boolean).join(' · ')
        if (!data.ended) {
          info.textContent += data.trackingUnavailable
            ? ' · 暂无实时任务状态，等待完整响应'
            : ' · 可收起面板，保持页面打开'
        } else if (!data.actual) info.textContent += ' · 未获得实际模型名称'
        if (patch.snippet) {
          sample.hidden = false
          sample.textContent = '最新输出片段 · ' + patch.snippet
        }
        tick()
      }
      if (!resume) trace.report({ step: title + ' · ' + describe(choice) +
        (choice.group ? ' · v' + choice.group.version : '') })
      report({ phase: resume ? '读取已有任务' : '准备调用', ended: false })
      const timer = setInterval(tick, 1000)
      let raw = ''
      try {
        raw = resume ? await os.resume(data.taskId, report, data.query) : await os.run(d, task, report, choice, story)
        reply.value = raw
        let repaired
        const next = story ? readStory(parseAnswer(raw), story.count) : applyAnswer(d, raw, task, (fixed) => {
          repaired = fixed
        }, seed?.focus)
        if (repaired) reply.value = repaired
        report({ phase: repaired ? '结果已就绪 · 已在本地补全 JSON 末尾括号' : '结果已就绪', ended: true })
        if (story) return review(next)
        preview.innerHTML = outputPreview(next, task)
        preview.hidden = false
        dock.classList.add('ready')
        controls.innerHTML = button('discard', '放弃结果') +
          button('apply', task === 'poem' ? '应用画意' : task === 'polish' ? '应用润色' : '应用配方', 'primary', 'check')
        action('apply').onclick = () => {
          const name = get('#ai-title')
          if (!name) return finish(next, data.usage ?? {})
          const title = suggestedTitle(name.value)
          if (!title) {
            name.focus()
            return toast('请填写 1 到 48 字的系列名')
          }
          return finish({ ...next, title }, data.usage ?? {})
        }
      } catch (e) {
        const canResume = !raw && data.taskId && !e.terminal
        report({ phase: raw ? '输出需要调整' : canResume ? '等待中断' : '调用未完成', ended: true })
        failure.hidden = false
        failure.textContent = String(e.message || '请检查登录和 AI 配置').slice(0, 240)
        trace.report({ error: failure.textContent })
        if (raw) {
          failure.textContent += '。可在下方修正返回结果后直接应用。'
          advanced.open = true
        }
        controls.innerHTML = button('discard', '关闭') +
          (canResume
            ? button('resume', '继续查看', 'primary', 'roll')
            : button('run', '重新调用', 'primary', 'roll'))
        if (!canResume) config.disabled = false
        if (canResume) action('resume').onclick = () => run(true)
        else action('run').onclick = () => run()
      } finally {
        if (!story || preview.hidden) action('discard').onclick = discard
        for (const b of root.querySelectorAll('.story-setup button, .story-setup textarea')) {
          b.disabled = !!action('resume')
        }
        clearInterval(timer)
        tick()
        sample.hidden = true
        status.classList.remove('processing')
        advanced.hidden = false
        for (const b of stageButtons) b.disabled = false
      }
    }
    action('run').onclick = () => run()
  }
  draw()
}

export function account(os, problem, lastSync, pending) {
  modal(
    '创作与存储',
    `<p>${
      os.user
        ? 'BuckyOS · ' + esc(os.user) +
          '。系列、草稿、历史、收藏、参考图副本和 AI 设置会自动同步到 OOD。移除记录对所有设备生效。'
        : '当前为本地创作。草稿、收藏、历史和系列只保存在此浏览器，清理浏览器数据前请先导出。'
    }</p>
    ${
      os.user
        ? `<div class="record-info">${
          problem
            ? esc(problem) + '。请检查账号、网络和存储空间。'
            : lastSync
            ? '上次同步完成于 ' + esc(lastSync)
            : '等待首次同步'
        }
      <p>${pending ?? 0} 条本机改动待同步</p>${
          button('pull', problem ? '重试同步' : '立即同步', 'ink', 'roll')
        } ${button('audit', '校验 OOD 数据', '', 'check')}
      <p id="audit" role="status">校验会重新读取记录及参考图，不会写入数据。</p></div>`
        : ''
    }
    <p>保留最近 30 个普通历史版本，收藏单独保存。参考图保留最长边 1440 像素的副本。调用 AI 时才向 AICC 提交任务。</p>
    ${os.error ? '<p>暂时无法连接 BuckyOS，刷新后重试。</p>' : ''}
    ${os.login ? button('login', '登录 BuckyOS', 'ink') : ''}
    ${button('import', '导入创作包', '', 'upload')}`,
  )
  if (os.remote) {
    on('audit', async () => {
      const message = $('#audit')
      let key = '', index = 0
      message.textContent = '正在读取 OOD 索引…'
      try {
        const counts = await os.remote.audit((id, total) => {
          key = id
          message.textContent = `正在校验 ${++index} / ${total}`
          return dialog.open && message.isConnected
        })
        if (counts) {
          message.textContent =
            `校验通过 · 系列版本 ${counts.series}，历史 ${counts.history}，草稿 ${counts.draft}，场景 ${counts.scene}，AI 设置 ${counts.ai}，移除标记 ${counts.deleted}。`
        }
      } catch (e) {
        message.textContent = '校验未完成 · ' + (key || 'OOD 索引') + ' · ' + (e.code || e.message)
      }
    })
  }
  if (os.login) on('login', () => os.login())
}

export function migrate(user, enable) {
  modal(
    '同步这台设备的创作',
    `<p>检测到旧版仅保存在本机的记录。启用后，现有系列、草稿、历史、收藏、参考图副本和 AI 设置会同步到 ${
      esc(user)
    } 的 OOD。</p>
    <p>其他设备上的新版本会自动合并，遇到不同草稿时由你选择。以后移除记录也会同步。</p>
    <p>如果暂不开启，可以通过右上角「启用同步」继续。</p>
    ${footer(button('close', '暂时仅本机') + button('submit', '启用同步', 'primary', 'roll'))}`,
  )
  on('submit', enable)
}

export function conflict({ local, remote }, resolve) {
  function preview(title, row) {
    if (row.deleted) return `<div class="record-info"><strong>${title}</strong><p>已移除</p></div>`
    if (row.kind === 'ai') {
      const c = row.choice
      return `<div class="record-info"><strong>${title} · ${stages[row.id.slice(3)].title}</strong>
      <p>${esc(describe(c))} ${c.group ? ' · v' + c.group.version : ''}</p>
      ${
        c.skill
          ? '<details><summary>查看 Skill 正文</summary>' + esc(c.skill.text) + '</details>'
          : ''
      }</div>`
    }
    if (row.kind === 'scene') {
      const t = row.template
      return `<div class="record-info"><strong>${title} · ${esc(row.name)}</strong><p>${sceneSummary(t)}</p>
        <p>${sceneRules(t).map((r) => r.name + ' · ' + r.items.join('、')).join(' / ')}</p>
        ${row.photo ? '<img width="80" src="' + row.photo + '" alt="风格参考">' : ''}
        <details><summary>查看完整场景规则</summary>${esc(JSON.stringify(t, null, 2))}</details></div>`
    }
    const d = row.recipe
    const excerpt = generate(d)
    return `<div class="record-info"><strong>${title} · ${esc(row.name || d.title)}</strong>
      <p>${row.kind === 'history' ? (row.star ? '已收藏 · ' : '未收藏 · ') : ''}${esc(formats[d.format])} · ${
      esc(d.aspect)
    } · ${d.lang === 'zh' ? '中文' : '英文'}</p>
      ${
      esc(excerpt.length > 54 ? excerpt.slice(0, 54) + '…' : excerpt)
    }<details><summary>查看完整配方</summary>${esc(brief(d))}</details></div>`
  }
  const both = local.kind !== 'ai' && !local.deleted && !remote.deleted
  modal(
    local.kind === 'scene' ? '两台设备都改了创作场景' : local.kind === 'ai'
      ? '两台设备都改了 AI 设置'
      : local.kind === 'draft'
      ? '两台设备都改了草稿'
      : '记录有冲突',
    `<p>本机和 OOD 有不同的改动。关闭窗口可以稍后处理，其他记录继续同步。</p>
    ${preview('本机', local)}${preview('OOD', remote)}
    ${
      both
        ? '<p>保留两份会采用 OOD 版本，并把本机版本另存为' +
          (local.kind === 'scene' ? '独立的场景副本' : local.kind === 'series' ? '新的系列版本' : '收藏的历史记录') + '。</p>'
        : ''
    }
    ${
      footer(
        button('local', local.deleted ? '确认移除' : '采用本机') +
          button('remote', remote.deleted ? '接受移除' : '采用 OOD') +
          (both ? button('both', '保留两份', 'primary') : ''),
      )
    }`,
  )
  for (const choice of both ? ['local', 'remote', 'both'] : ['local', 'remote']) {
    on(choice, () => resolve(choice))
  }
}

export function pickup(os, painter) {
  modal(
    '找回图片',
    `<p>选择本机的 Flux 图片回执文件，从 AICC 临时目录读取原图。不会调用模型。</p>
    <button class="btn primary" id="select-receipt">${icon('upload')}选择回执文件</button>
    <input type="file" id="receipt" accept=".json,application/json" hidden>
    <div class="paint-grid" id="recovered"></div>
    ${footer(button('close', '关闭'))}`,
  )
  const file = $('#receipt'), select = $('#select-receipt'), grid = $('#recovered')
  const urls = []
  const dispose = () => {
    for (const url of urls.splice(0)) URL.revokeObjectURL(url)
  }
  dialog.addEventListener('close', dispose, { once: true })
  select.onclick = () => file.click()
  file.onchange = async () => {
    const input = file.files[0]
    if (!input) return
    file.value = ''
    select.disabled = true
    $('#error').hidden = true
    dispose()
    grid.replaceChildren()
    try {
      if (input.size > 16384) throw Error('图片回执文件过大')
      const entries = receipts(JSON.parse(await input.text()))
      grid.dataset.total = entries.length
      for (const { taskId, objectId } of entries) {
        if (!dialog.open || !grid.isConnected) return
        const cell = document.createElement('article')
        cell.className = 'paint-cell'
        cell.innerHTML = `<div class="view-art">正在取回…</div><code>${
          esc(taskId)
        }</code><p></p><div class="group"></div>`
        grid.append(cell)
        const view = cell.querySelector('.view-art'), group = cell.querySelector('.group')
        const status = cell.querySelector('p')
        try {
          const blob = await os.pickup(objectId)
          if (!dialog.open || !grid.isConnected) return
          const url = URL.createObjectURL(blob)
          urls.push(url)
          const image = new Image()
          image.src = url
          image.alt = 'AICC 返回原图'
          await image.decode()
          view.replaceChildren(image)
          const match = painter?.match(taskId, objectId)
          status.textContent = match
            ? '与「' + match + '」的未完成任务匹配'
            : '未匹配本机待取回任务，可单独下载原图。'
          group.innerHTML = `<button class="btn small" data-download>下载原图</button>${
            match ? '<button class="btn small primary" data-save>保存到系列</button>' : ''
          }`
          group.querySelector('[data-download]').onclick = () =>
            download(url, 'Flux-' + taskId + '.' + extensions[blob.type])
          if (match) {
            group.querySelector('[data-save]').onclick = () => {
              if (!painter.match(taskId, objectId)) return toast('生图任务已变化，请重新检查')
              close()
              painter.pickup(taskId, objectId)
            }
          }
        } catch (e) {
          view.textContent = '未取回'
          status.textContent = e.message
        }
      }
    } catch (e) {
      if (dialog.open && grid.isConnected) {
        toast(e instanceof SyntaxError ? '请选择 Flux 图片回执 JSON 文件' : e.message)
      }
    } finally {
      select.disabled = false
    }
  }
}

export function artwork(row, os, apply, makeCard) {
  const p = row.picture
  const video = row.recipe.edits[scope({ ...row.recipe, format: 'video' })]
  const name = row.name + (p.total > 1 ? ' · ' + p.index + ' / ' + p.total : '')
  modal(
    name,
    `
    <div class="art-layout">
      <div class="art-view"><img src="${row.cover}" alt="${esc(name)}"></div>
      <section class="art-info">
        <h3>${esc(row.card?.title || row.recipe.title)}</h3>
        <p>${p.width} × ${p.height} · ${esc(extensions[p.mime].toUpperCase())} · ${
      row.card ? '诗词卡片 · 本机排版' : row.recipe.ref ? '参考图生图' : '文字生图'
    }</p>
        <p id="art-state" role="status">正在读取原图…</p>
        <section class="usage-panel" hidden></section>
        <dl class="ai-fields">
          ${row.card ? '<dt>作者</dt><dd>' + esc(row.card.author || '未题') + '</dd>' :
            '<dt>模型</dt><dd>' + esc(p.actual || (p.selected ? '预选 · ' + p.selected : '未收到实际模型名')) + '</dd>'}
          ${p.skill ? `<dt>Skill</dt><dd>${esc(p.skill)}</dd>` : ''}
          <dt>创建</dt><dd>${new Date(row.date).toLocaleString('zh-CN')}</dd>
        </dl>
        <div class="line"><strong>${row.card ? '诗卡题字' : '生成提示词'}</strong>${button('copy-used', '复制', 'small', 'copy')}</div>
        <p class="art-prompt">${esc(p.prompt)}</p>
        ${video ? `<details class="shot-video"><summary>短视频提示词 · 8 秒</summary>
          <p>${esc(video)}</p>${button('copy-motion', '复制视频提示词', 'small', 'copy')}</details>` : ''}
        ${p.negative ? `<details><summary>负面提示词</summary><p>${esc(p.negative)}</p></details>` : ''}
        <details><summary>创作配方</summary><dl class="ai-fields">
          ${
      Object.entries(dimensions).map(([key, label]) =>
        `<dt>${label}</dt><dd>${esc(row.recipe.fields[key].zh)}</dd>`
      ).join('')
    }
        </dl></details>
        <details><summary>来源与对象 ID</summary>
          <div class="record-info">${row.card ? '' : '任务 ID<code>' + esc(p.taskId || '未回报') + '</code>'}
          作品 ID<code>${esc(row.rev?.obj_id || '待同步')}</code>
          原图 ID<code>${esc(row.file?.obj_id || '待同步')}</code>
          ${row.parent ? '源作品 ID<code>' + esc(row.parent) + '</code>' : ''}</div>
        </details>
      </section>
    </div>
    ${
      footer(
        button('share', '分享到 HomeStation', '', 'share') +
        button('original', '下载原图', '', 'out') +
        button('make-card', row.card ? '重新排版' : '做诗卡', '', 'type') + button('reuse', '用配方继续创作', 'primary', 'studio'),
      )
    }`,
  )
  dialog.className = 'art-dialog'
  $('#body [data-act="share"]').dataset.id = row.id
  showUsage($('.art-info .usage-panel'), os.usage, [row])
  const cardButton = $('[data-act="make-card"]')
  cardButton.disabled = true
  const img = $('.art-view img'), state = $('#art-state'), save = $('[data-act="original"]')
  let url
  const release = () => {
    if (url) URL.revokeObjectURL(url)
  }
  dialog.addEventListener('close', release, { once: true })
  async function load() {
    save.disabled = true
    state.textContent = '正在读取原图…'
    try {
      const blob = row.original ?? await os.remote.original(row.file)
      if (!dialog.open || !img.isConnected) return
      url = URL.createObjectURL(blob)
      cardButton.onclick = () => makeCard(blob)
      cardButton.disabled = false
      img.src = url
      state.textContent = row.original ? (os.remote ? '本机原图 · 等待同步' : '本机原图') : 'OOD 原图 · 校验通过'
      save.onclick = () => download(url, row.name + '-' + p.index + '.' + extensions[p.mime])
      save.innerHTML = icon('out') + '下载原图'
    } catch {
      state.textContent = '暂时无法读取或校验原图，当前显示缩略图。'
      save.textContent = '重新读取'
      save.onclick = load
    } finally {
      save.disabled = false
    }
  }
  load()
  if (video) on('copy-motion', async () => {
    await copy(video)
    $('[data-act="copy-motion"]').textContent = '已复制'
  })
  on('copy-used', async () => {
    await copy(p.prompt)
    $('[data-act="copy-used"]').textContent = '已复制'
  })
  on('reuse', () => {
    close()
    apply()
  })
}

export function objectDetails(row) {
  const id = row.rev.obj_id
  modal(
    '作品对象',
    `<strong>${esc(row.name)}</strong>
    <p>${esc(row.author.user)} · ${esc(row.author.zone)}<br>${new Date(row.date).toLocaleString('zh-CN')}</p>
    <div class="record-info">作品 ID<code>${esc(id)}</code></div>
     ${row.file ? '<div class="record-info">' + (row.video ? '视频' : '原图') + ' ID<code>' + esc(row.file.obj_id) + '</code></div>' : ''}
    ${row.parent ? `<div class="record-info">源作品 ID<code>${esc(row.parent)}</code></div>` : ''}
    <p>作品 ID 用于核对内容和追溯来源。此对象仅在个人桶中保存，尚未公开分享、签名或登记权属。</p>
    ${footer(button('close', '关闭') + button('copyid', '复制作品 ID', 'primary', 'copy'))}`,
  )
  on('copyid', async () => {
    await copy(id)
    close()
    toast('已复制作品 ID')
  })
}

export async function remove(r, user, accept) {
  if (await ask(
    user ? '从所有设备移除？' : '移除本机记录？',
    '移除版本',
    '将移除「' + (r.name || r.recipe.title) + '」的这个版本。',
    {
      glyph: 'bin', danger: true,
      note: user ? '同步后，其他设备也会移除这个版本。已保存的作品对象和素材仍会保留。' : '',
    },
  )) accept()
}
