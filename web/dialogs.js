import { dimensions, formats } from './catalog.js'
import { applyAnswer, brief, bundle, choices, fromIdea, generate, handoff, scope, source } from './recipe.js'
import { $, button, esc } from './view.js'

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

export function modal(title, body, full = false) {
  $('#popupTitle').textContent = title
  $('#body').innerHTML = body
  $('#error').hidden = true
  dialog.className = full ? 'full' : ''
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
}
const footer = (contents) => '<div class="modal-actions">' + contents + '</div>'
const confirm = (title) => footer(button('close', '取消') + button('submit', title, 'primary'))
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

export async function copy(text) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const el = document.createElement('textarea')
    el.value = text
    el.style.position = 'fixed'
    el.style.opacity = 0
    ;(dialog.open ? dialog : document.body).append(el)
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
      '</div><p>先在本地组合配方，之后可以继续用 AI 扩展细节。</p>' + confirm('创建配方'),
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
  modal(
    '编辑' + dimensions[k],
    '<div class="tags">' +
      list.map((v, i) =>
        `<button data-pick="${i}" aria-pressed="${v.zh === value.zh}">${
          esc(v.zh.split(/[，。]/)[0].slice(0, 14))
        }</button>`
      ).join('') + '</div>' +
      area('zh', '中文描述', value.zh) + area('en', '英文描述（选填）', value.en) + confirm('应用修改'),
  )
  const zh = $('#zh'), en = $('#en')
  let matched = value
  for (const el of document.querySelectorAll('[data-pick]')) {
    el.onclick = () => {
      matched = list[el.dataset.pick]
      zh.value = matched.zh
      en.value = matched.en
      for (const b of document.querySelectorAll('[data-pick]')) {
        b.setAttribute('aria-pressed', String(b === el))
      }
    }
  }
  zh.oninput = () => {
    if (en.value === matched.en) en.value = ''
    if (zh.value === matched.zh && !en.value) en.value = matched.en
    for (const b of document.querySelectorAll('[data-pick]')) {
      b.setAttribute('aria-pressed', String(list[b.dataset.pick].zh === zh.value))
    }
  }
  on('submit', () => {
    if (!zh.value.trim()) throw Error('请填写中文描述')
    const v = { zh: zh.value.trim(), en: en.value.trim() }
    close()
    if (v.zh !== value.zh || v.en !== value.en) accept({ ...d, fields: { ...d.fields, [k]: v }, edits: {} })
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

export function saveSeries(d, records, user, save) {
  const names = [...new Set(records.filter((x) => x.kind === 'series').map((x) => x.name))]
  modal(
    '保存到系列',
    `<label class="stack">系列名称<input id="name" maxlength="48" value="${
      esc(d.title)
    }" list="names"><datalist id="names">${
      names.map((n) => `<option value="${esc(n)}"></option>`).join('')
    }</datalist></label>
    <div class="tags">${
      names.slice(0, 6).map((n) => `<button data-name="${esc(n)}">${esc(n)}</button>`).join('')
    }</div>
    <p>同名系列会新增一个版本，保留参考、配方和提示词。</p>
    ${
      user
        ? '<label class="switch"><input type="checkbox" id="backup" checked>同时备份到我的 BuckyOS 应用桶（含参考图副本）</label>'
        : ''
    }
    ${confirm('保存版本')}`,
  )
  $('#name').select()
  for (const b of document.querySelectorAll('[data-name]')) {
    b.onclick = () => $('#name').value = b.dataset.name
  }
  on('submit', async () => {
    const name = $('#name').value.trim()
    if (!name) throw Error('请填写系列名')
    const backup = !!$('#backup')?.checked
    close()
    await save(name, backup)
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

export function assistant(d, os, accept, external = false, task = 'analyze') {
  modal(
    external ? '交给外部模型' : 'AI 辅助创作',
    `
    <label class="stack">创作阶段<select id="task">
      <option value="analyze">理解风格 · ${source(d) ? '分析参考图' : '拆解想法'}</option>
      <option value="vary">创意衍生 · 保留锁定项</option>
      <option value="polish">润色提示词 · 中英文</option>
    </select></label>
    <div id="stage"></div>
    <details ${external || !os.user ? 'open' : ''}><summary>外部模型任务说明</summary>
      <textarea aria-label="任务说明" readonly rows="5" id="instruction"></textarea>
    </details>
    <div class="group" id="transfer"></div>
    ${area('reply', '返回结果（JSON）', '', 4, 40000)}
    ${footer(button('submit', '检查结果并应用', 'ink', 'check'))}`,
  )
  const select = $('#task')
  select.value = task
  const reply = $('#reply')
  reply.placeholder = '粘贴外部模型的回答，或使用 BuckyOS AI 填充…'
  function stage() {
    const image = task === 'analyze' && source(d)
    $('#stage').innerHTML = `<p>${image ? '识图时需要同时提供参考图。' : ''}${
      task === 'analyze' ? '分析将重新提取所有配方项。' : ''
    }${
      !os.user
        ? '当前可复制说明，在外部模型中完成任务后将 JSON 粘贴回来。'
        : '点击调用后，' + (image ? '参考图和任务说明' : '文字任务') +
          '将经 AICC 发送到已配置的模型，可能产生费用。'
    }</p>`
    $('#instruction').value = handoff(d, task)
    $('#transfer').innerHTML = button('brief', '复制任务说明', 'small', 'copy') +
      (image ? button('download', '参考图', 'small', 'out') : '') +
      (os.user ? button('run', '调用 BuckyOS AI', 'small primary', 'spark') : '')
    on('brief', async () => {
      await copy($('#instruction').value)
      $('#body [data-act="brief"]').textContent = '已复制'
    })
    if (image) on('download', () => reference(d))
    if (os.user) {
      on('run', async () => {
        const el = $('#body [data-act="run"]')
        select.disabled = true
        reply.readOnly = true
        $('#error').hidden = true
        el.textContent = '正在请求模型…'
        try {
          reply.value = await os.run(d, task)
          if (reply.isConnected) reply.focus()
        } catch (e) {
          if (el.isConnected) toast('AI 请求失败，仍可复制任务到外部模型。' + String(e.message).slice(0, 160))
        } finally {
          el.textContent = '调用 BuckyOS AI'
          select.disabled = false
          reply.readOnly = false
        }
      })
    }
  }
  stage()
  select.onchange = () => {
    if (reply.value.trim() && !globalThis.confirm('切换阶段会清空尚未应用的返回结果，继续吗？')) {
      select.value = task
      return
    }
    task = select.value
    reply.value = ''
    $('#error').hidden = true
    stage()
  }
  on('submit', () => {
    const next = applyAnswer(d, reply.value, task)
    close()
    accept(next)
    toast('已应用结果，可撤销或从历史记录恢复')
  })
}

export function account(os) {
  modal(
    '创作与存储',
    `<p>${
      os.user
        ? '已连接 BuckyOS · ' + esc(os.user) + '。保存系列时可选备份，其他设备在「我的系列」中取回版本。'
        : '当前为本地创作。即使没有接入模型，也可以整理配方、导出创作包或交给外部模型。'
    }</p>
    <p>草稿、收藏和历史保存在此浏览器。最近 30 个普通版本自动保留，已收藏版本单独保存。清理浏览器数据前请导出创作包。</p>
    <p>参考图保留最长边 1440 像素的副本。选择 AI 辅助后，只有在点击调用时才向 AICC 提交任务。</p>
    ${os.error ? '<p>暂时无法连接 BuckyOS，刷新后重试。</p>' : ''}
    ${os.login ? button('login', '登录 BuckyOS', 'ink') : ''}
    ${button('import', '导入创作包', '', 'upload')}`,
  )
  if (os.login) on('login', () => os.login())
}

export function remove(r, accept) {
  modal(
    '移除本机记录',
    '<p>移除「' + esc(r.name || r.recipe.title) + '」的这个版本？' +
      (r.cloud ? 'BuckyOS 备份仍保留，可再次取回。' : '') + '</p>' + confirm('移除'),
  )
  on('submit', () => {
    close()
    accept()
  })
}
