import { aspects, scenes } from './catalog.js'
import { needsScene, restore, start, vary, visible } from './recipe.js'
import { initIcons } from './icons.js'
import { connect, database, upload } from './platform.js'
import { $, showFields, showLibrary, showPicture, showPrompt } from './view.js'
import * as ui from './dialogs.js'

let os = {}, db, d = start(), tab = 'studio', negative = false, filter = false, series = '', snapshot = ''
const records = [], undo = [], redo = []
const popup = $('#popup')
const byId = (id) => records.find((r) => r.id === id)
const historyRow = () => byId(snapshot)
const warn = (e) => ui.toast(e?.message || '操作失败，请重试')
const timestamp = () => Date.now()
let latest = 0

function notifySaved(record) {
  if (!db) return
  db.put(record).catch(() => ui.toast('本机空间不足或存储不可用，请导出创作包'))
}
function drop(id) {
  const index = records.findIndex((r) => r.id === id)
  if (index >= 0) records.splice(index, 1)
  db?.remove(id).catch(warn)
}
function trim() {
  for (const old of records.filter((r) => r.kind === 'history' && !r.star).slice(30)) {
    if (old.id !== snapshot) drop(old.id)
  }
}
function remember() {
  const record = { id: crypto.randomUUID(), kind: 'history', date: timestamp(), recipe: d, star: false }
  records.unshift(record)
  snapshot = record.id
  notifySaved(record)
  trim()
  return record
}
function draft() {
  notifySaved({ id: 'draft', recipe: d, snapshot })
}
function render(changes = []) {
  $('[data-act="undo"]').disabled = !undo.length
  $('[data-act="redo"]').disabled = !redo.length
  showPicture(d)
  showFields(d, changes)
  showPrompt(d, negative, !!historyRow()?.star)
  const previous = $('.insight')
  previous?.remove()
  if (d.insight) {
    const p = document.createElement('p')
    p.className = 'insight'
    p.textContent = d.insight
    $('.workspace').after(p)
  }
}
function navigate(name, group = '') {
  tab = name
  series = group
  for (const b of document.querySelectorAll('[data-tab]')) {
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page')
    else b.removeAttribute('aria-current')
  }
  $('#studio').hidden = name !== 'studio'
  $('#library').hidden = name === 'studio'
  if (name !== 'studio') showLibrary(tab, records, series, filter, os.user)
  else render()
  globalThis.scrollTo(0, 0)
}
function update(next, track = true, addHistory = true, restoreId = '') {
  const prev = d
  if (track) {
    if (!historyRow()) remember()
    undo.push({ d, snapshot })
    if (undo.length > 25) undo.shift()
    redo.length = 0
  }
  d = next
  negative = false
  snapshot = restoreId
  if (addHistory) remember()
  draft()
  latest++
  if (tab !== 'studio') navigate('studio')
  else render(visible(d).filter((k) => d.fields[k].zh !== prev.fields[k].zh))
}
function travel(stack, opposite) {
  if (!stack.length) return
  opposite.push({ d, snapshot })
  const last = stack.pop()
  update(last.d, false, false, last.snapshot)
}
function tweak(patch) {
  d = { ...d, ...patch }
  snapshot = ''
  draft()
  render()
}
function choose(s) {
  update({ ...start(s), format: d.format, aspect: d.aspect, lang: d.lang })
}
function changeSource(recipe) {
  update({
    ...recipe,
    format: d.format,
    lang: d.lang,
    aspect: recipe.kind === 'image' ? recipe.aspect : d.aspect,
  })
}
function surprise() {
  const now = new Date()
  const day = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000
  let offset = Number(sessionStorage.getItem('flux-today-' + day) || 0)
  let next = scenes[(day + offset) % scenes.length]
  if (next.id === d.id) {
    offset++
    next = scenes[(day + offset) % scenes.length]
  }
  sessionStorage.setItem('flux-today-' + day, String(offset + 1))
  let seed = (day * 37 + offset * 53) >>> 0
  const draw = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
  const gift = vary({ ...start(next), format: d.format, lang: d.lang, aspect: d.aspect }, '', draw)
  update(gift)
  ui.toast('今日惊喜 · ' + next.title + '，试试这个新故事')
}
function toggleStar(row) {
  row.star = !row.star
  notifySaved(row)
  if (tab === 'studio') {
    draft()
    showPrompt(d, negative, row.star)
    ui.toast(row.star ? '已收藏到历史记录' : '已取消收藏')
  } else showLibrary(tab, records, series, filter, os.user)
}
async function save(name, backup) {
  const r = { id: crypto.randomUUID(), kind: 'series', date: timestamp(), recipe: d, name }
  if (!db && !backup) throw Error('浏览器存储不可用，请先导出创作包')
  if (db) await db.put(r)
  records.unshift(r)
  if (backup) {
    try {
      await os.save(r)
      r.cloud = true
      notifySaved(r)
    } catch {
      ui.toast(db ? '已保存到本机，BuckyOS 备份失败，请检查登录或配额' : '保存失败，请导出创作包')
      return
    }
  }
  ui.toast(backup ? '已保存并备份到 BuckyOS' : '已保存到「' + name + '」')
}
async function pull(button) {
  button.disabled = true
  let count = 0
  try {
    await os.pull(new Set(records.map((r) => r.id)), async (r) => {
      if (!db) throw Error('浏览器存储不可用')
      await db.put(r)
      records.push(r)
      count++
    })
    ui.toast(count ? '已取回 ' + count + ' 个系列版本' : '没有新版本')
  } catch {
    ui.toast('云端读取未完成，已取回 ' + count + ' 个版本，请检查登录状态后重试')
  } finally {
    records.sort((a, b) => b.date - a.date)
    if (tab === 'series') showLibrary(tab, records, series, filter, os.user)
  }
}
async function image(file) {
  if (!file) return
  const token = ++latest
  try {
    const recipe = await upload(file)
    if (latest !== token) return
    changeSource(recipe)
    ui.toast('已在本地提取配色和画幅，未发送图片')
  } catch (e) {
    warn(e)
  }
}
function modalTask(external) {
  const task = d.kind === 'scene' ? 'vary' : 'analyze'
  ui.assistant(d, os, (next) => update(next), external, task)
}
const actions = {
  studio: () => navigate('studio'),
  gallery: () => navigate('gallery'),
  today: surprise,
  upload: () => $('#file').click(),
  idea: () => ui.idea(d, changeSource),
  undo: () => travel(undo, redo),
  redo: () => travel(redo, undo),
  expand: () => ui.expand(d),
  account: () => ui.account(os),
  save: () => ui.saveSeries(d, records, os.user, save),
  shuffle: () => update(vary(d)),
  roll: (b) => update(vary(d, b.dataset.key)),
  lock: (b) => {
    const k = b.dataset.key
    const locks = d.locks.includes(k) ? d.locks.filter((v) => v !== k) : [...d.locks, k]
    tweak({ locks })
    $('#fields [data-act="lock"][data-key="' + k + '"]').focus({ preventScroll: true })
  },
  ai: () => modalTask(false),
  external: () => modalTask(true),
  edit: () => ui.editPrompt(d, (n) => update(n)),
  copy: async () => {
    await ui.copy($('#prompt').textContent)
    if (!historyRow()) {
      remember()
      draft()
    }
    ui.toast(negative ? '已复制负面提示词' : d.ref ? '已复制，使用时请同时上传参考图' : '已复制提示词')
  },
  star: () => toggleStar(historyRow() || remember()),
  bookmark: (b) => toggleStar(byId(b.dataset.id)),
  remove: (b) => {
    const r = byId(b.dataset.id)
    ui.remove(r, () => {
      drop(r.id)
      if (series && !records.some((t) => t.kind === 'series' && t.name === series)) series = ''
      showLibrary(tab, records, series, filter, os.user)
    })
  },
  export: () => ui.exportWork(d),
  import: () => $('#json').click(),
  all: () => {
    filter = false
    navigate('history')
  },
  favs: () => {
    filter = true
    navigate('history')
  },
  pull,
  back: () => navigate('series'),
  close: () => ui.close(),
}
async function handle(b) {
  const { act, tab: next, field, format, level, lang, scene, color, open, series: name } = b.dataset
  if (next) navigate(next)
  else if (scene) choose(scenes.find((s) => s.id === scene))
  else if (field) ui.field(d, field, (n) => update(n))
  else if (format) tweak({ format })
  else if (level) tweak({ level: Number(level) })
  else if (lang) {
    negative = lang === 'negative'
    if (!negative && lang !== d.lang) tweak({ lang })
    else showPrompt(d, negative, historyRow()?.star)
  } else if (color) {
    await ui.copy(color)
    ui.toast('已复制 ' + color)
  } else if (open) {
    const r = byId(open)
    update(r.recipe, true, r.kind !== 'history', r.kind === 'history' ? open : '')
  } else if (name) navigate('series', name)
  else if (Object.hasOwn(actions, act)) await actions[act](b)
}

async function boot() {
  initIcons()
  $('#aspect').innerHTML = aspects.map((a) => `<option>${a}</option>`).join('')
  try {
    os = await connect()
  } catch {
    os = { error: true }
  }
  if (os.user) {
    $('#account').className = 'online'
    $('#account').replaceChildren(document.createElement('span'), os.user)
  } else if (os.login) $('#account').replaceChildren(document.createElement('span'), '登录 BuckyOS')
  try {
    db = await database(os.scope)
    const rows = await db.all()
    for (const r of rows) {
      r.recipe = restore(r.recipe)
      if (r.id === 'draft') {
        d = r.recipe
        snapshot = r.snapshot
      } else records.push(r)
    }
    records.sort((a, b) => b.date - a.date)
  } catch {
    db = null
    ui.toast('本机存档不可用，当前为临时会话，请导出创作包')
  }
  $('#loading').hidden = true
  navigate('studio')
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button')
    if (b && !b.disabled) handle(b).catch(warn)
  })
  $('#aspect').onchange = (e) => tweak({ aspect: e.target.value })
  $('#ref').onchange = (e) => {
    if (!e.target.checked && needsScene(d)) {
      e.target.checked = true
      ui.field(d, 'scene', (next) => update({ ...next, ref: needsScene(next) }))
      ui.toast('独立使用需要一段具体的场景描述，也可先用 AI 识图。')
      return
    }
    tweak({ ref: e.target.checked })
  }
  $('#file').onchange = (e) => {
    image(e.target.files[0])
    e.target.value = ''
  }
  $('#json').onchange = async (e) => {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    try {
      if (file.size > 6 * 1024 * 1024) throw Error('文件过大，请选择 Flux 导出的 JSON')
      const doc = JSON.parse(await file.text())
      const next = restore(doc.recipe || doc)
      ui.close()
      update(next)
      ui.toast('已导入配方')
    } catch (e) {
      ui.toast(e instanceof SyntaxError ? '文件不是有效 JSON' : e.message)
    }
  }
  globalThis.addEventListener('paste', (e) => {
    if (!popup.open && tab === 'studio' && e.clipboardData.files.length) {
      e.preventDefault()
      image(e.clipboardData.files[0])
    }
  })
  globalThis.addEventListener('dragover', (e) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    if (!popup.open && tab === 'studio') $('#picture').classList.add('over')
  })
  globalThis.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget) $('#picture').classList.remove('over')
  })
  globalThis.addEventListener('drop', (e) => {
    e.preventDefault()
    $('#picture').classList.remove('over')
    if (!popup.open) image(e.dataTransfer.files[0])
  })
  globalThis.addEventListener('keydown', (e) => {
    if (!popup.open && tab === 'studio' && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      if (e.shiftKey) actions.redo()
      else actions.undo()
    }
  })
}
boot().catch(() => $('#loading').textContent = '画室启动失败，请刷新重试。')
