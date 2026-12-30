import { openCard } from './card-ui.js'
import { poetryUI } from './poetry-ui.js'
import { dailyUI } from './daily-ui.js'
import { aspects, scenes } from './catalog.js'
import { needsScene, restore, start, vary, visible } from './recipe.js'
import { Library } from './library.js'
import { initIcons } from './icons.js'
import { clipboardImage, connect, database, pastedImage, upload } from './platform.js'
import { $, showFields, showLibrary, showPicture, showPrompt } from './view.js'
import { openDirector } from './director-ui.js'
import { openShare } from './share.js'
import { filmStudio } from './film.js'
import { renderer } from './paint.js'
import { openSettings } from './settings.js'
import { initial } from './preferences.js'
import * as ui from './dialogs.js'

let os = {}, db, d = start(), tab = 'studio', negative = false, filter = false, series = '', snapshot = ''
let library, records = [], parent = null, busy = false, again = false, timer, problem = '', lastSync = ''
const undo = [], redo = []
const popup = $('#popup')
const settingsDialog = $('#settings')
let painter, films, daily, poetry, libraryTimer
const editing = () => modalOpen() || $('#director').open || $('#share').open || $('#paint').open || $('#film').open
const modalOpen = () => popup.open || settingsDialog.open || $('#daily-edit').open || $('#decision').open ||
  $('#poem-card').open || $('#poem-book').open
const pasteShortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘V' : 'Ctrl+V'
const byId = (id) => records.find((r) => r.id === id)
const historyRow = () => byId(snapshot)
const preparation = new WeakMap()
function inherit(next, from = d, usage) {
  poetry?.remember(from, next)
  const chain = preparation.get(from) ?? []
  preparation.set(next, usage ? [...chain, usage] : chain)
  return next
}
const warn = (e) => ui.toast(e?.message || '操作失败，请重试')
const timestamp = () => Date.now()
let latest = 0

function status() {
  if (!os.user) return
  const el = $('#account')
  const conflicts = library?.conflicts.size
  const failed = problem || library?.error || !db
  const title = !db
    ? '临时会话'
    : library.waiting
    ? '启用同步'
    : conflicts
    ? conflicts + ' 项冲突'
    : failed
    ? '同步异常'
    : busy
    ? '同步中'
    : library.pending
    ? '待同步 ' + library.pending
    : lastSync
    ? '已同步'
    : '连接中'
  const description = os.user + ' · ' + title
  if (el.title === description) return
  el.className = failed || conflicts || library?.waiting
    ? 'warning'
    : busy || library.pending
    ? 'pending'
    : 'online'
  el.title = description
  el.replaceChildren(document.createElement('span'), title)
}
function refreshPrompt() {
  showPrompt(d, negative, !!historyRow()?.star, poetry?.session(d)?.count)
}
function drawLibrary() {
  clearTimeout(libraryTimer)
  libraryTimer = undefined
  if (tab === 'daily' || tab === 'studio') return
  if (series && !records.some((r) => r.kind === 'series' && r.name === series)) series = ''
  showLibrary(tab, records, series, filter, os.user, os.usage)
}
function refresh(row, syncing = false) {
  const change = syncing && row
  const visibleChange = !change || (change.kind === tab &&
    (!series || change.name === series || byId(change.id)?.name === series))
  if (!change || change.kind === 'series' || change.kind === 'history') records = library.records
  if (!change || change.kind === 'scene') $('#scene-total').textContent = library.scenes.length || ''
  painter?.refresh()
  if (tab === 'daily') daily?.updateArtwork(row)
  if (row?.id === 'draft' && library.rows.get('draft')?.recipe === row.recipe) {
    d = row.recipe
    snapshot = row.snapshot
    parent = row.parent
    negative = false
    latest++
    undo.length = redo.length = 0
    if (tab === 'studio') render()
  }
  if (tab === 'history' || tab === 'series') {
    if (!visibleChange) return
    if (syncing) {
      status()
      libraryTimer ??= setTimeout(drawLibrary, 350)
    } else drawLibrary()
  } else if (tab === 'studio' && (!row || row.id === snapshot)) refreshPrompt()
}
function prioritize(ids) {
  if (!library) return
  library.priority = ids
  if (!busy && ids.some((id) => !library.rows.has(id))) schedule(0)
}
function schedule(delay = 550) {
  if (!os.remote || !library || library.error || library.waiting) return
  clearTimeout(timer)
  timer = setTimeout(synchronize, delay)
}
function synchronize() {
  if (busy) {
    again = true
    return busy
  }
  if (!library || library.waiting || library.error || modalOpen()) return
  busy = syncLibrary()
  if (!lastSync || library.pending || !library.migrated) status()
  return busy
}
async function syncLibrary() {
  try {
    await library.sync()
    problem = ''
    lastSync = new Date().toLocaleTimeString('zh-CN')
    if (!modalOpen()) {
      const count = records.length
      trim()
      if (count !== records.length) refresh()
    }
  } catch (e) {
    problem = e.code ? '存储请求失败（' + e.code + '）' : e.message || '请检查网络和 BuckyOS 登录状态'
  } finally {
    busy = false
    if (libraryTimer) drawLibrary()
    status()
    if (again) {
      again = false
      schedule(100)
    }
  }
}
function syncDialog() {
  const conflict = library?.conflicts.values().next().value
  if (library?.waiting) {
    return ui.migrate(os.user, async () => {
      await library.enable()
      ui.close()
      schedule(0)
    })
  }
  if (conflict) {
    return ui.conflict(conflict, async (choice) => {
      await library.resolve(conflict, choice)
      ui.close()
      status()
      schedule(0)
      ui.toast(choice === 'both' ? '已保留两份记录' : '已选择版本，将重新核对 OOD')
    })
  }
  ui.account(os, library?.error?.message || problem, lastSync, library?.pending)
}
function writeLocal(row) {
  const writing = library.edit(row)
  status()
  return writing.finally(status)
}
function notifySaved(row) {
  if (!library) return
  writeLocal(row).then(() => schedule()).catch(warn)
}
function drop(id) {
  const row = byId(id)
  if (!row) return
  records.splice(records.indexOf(row), 1)
  notifySaved({ id, kind: row.kind, deleted: true })
}
function trim() {
  if (library?.waiting) return
  for (const old of records.filter((r) => r.kind === 'history' && !r.star).slice(30)) {
    if (old.id !== snapshot && !library?.conflicts.has(old.id) && !library?.rows.get(old.id)?.pending) {
      drop(old.id)
    }
  }
}
function remember() {
  const record = {
    id: crypto.randomUUID(),
    kind: 'history',
    date: timestamp(),
    recipe: d,
    parent,
    star: false,
  }
  records.unshift(record)
  snapshot = record.id
  notifySaved(record)
  trim()
  return record
}
function draft() {
  notifySaved({ id: 'draft', kind: 'draft', recipe: d, snapshot, parent })
}
function render(changes = []) {
  $('[data-act="undo"]').disabled = !undo.length
  $('[data-act="redo"]').disabled = !redo.length
  showPicture(d)
  showFields(d, changes)
  refreshPrompt()
  poetry.render(d, snapshot)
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
  $('#daily').hidden = name !== 'daily'
  $('#library').hidden = name === 'studio' || name === 'daily'
  daily.enter(name === 'daily')
  if (name === 'studio') render()
  else if (name !== 'daily') drawLibrary()
  globalThis.scrollTo(0, 0)
}
function update(next, track = true, addHistory = true, restoreId = '', origin = parent) {
  const prev = d
  if (track) {
    if (!historyRow()) remember()
    undo.push({ d, snapshot, parent })
    if (undo.length > 25) undo.shift()
    redo.length = 0
  }
  d = next
  parent = origin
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
  opposite.push({ d, snapshot, parent })
  const last = stack.pop()
  update(last.d, false, false, last.snapshot, last.parent)
}
function tweak(patch) {
  if (poetry.session(d)) return update(inherit({ ...d, ...patch }))
  d = inherit({ ...d, ...patch })
  snapshot = ''
  draft()
  render()
}
function choose(s) {
  update({ ...start(s), format: d.format, aspect: d.aspect, lang: d.lang }, true, true, '', null)
}
function changeSource(recipe) {
  update(
    {
      ...recipe,
      format: d.format,
      lang: d.lang,
      aspect: recipe.kind === 'image' ? recipe.aspect : d.aspect,
    },
    true,
    true,
    '',
    null,
  )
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
  update(gift, true, true, '', null)
  ui.toast('今日惊喜 · ' + next.title + '，试试这个新故事')
}
function toggleStar(row) {
  row = { ...row, star: !row.star }
  records[records.findIndex((r) => r.id === row.id)] = row
  notifySaved(row)
  if (tab === 'studio') {
    draft()
    refreshPrompt()
    ui.toast(row.star ? '已收藏到历史记录' : '已取消收藏')
  } else drawLibrary()
}
function nameDraft(recipe, title) {
  if (recipe === d && d.title !== title) tweak({ title })
}
async function rename(name) {
  const previous = series
  if (busy) await busy
  await library.renameSeries(previous, name)
  series = name
  if (d.title === previous) nameDraft(d, name)
  refresh()
  status()
  schedule(0)
}
async function save(name) {
  if (!db) throw Error('浏览器存储不可用，请先导出创作包')
  const current = d
  const r = { id: crypto.randomUUID(), kind: 'series', date: timestamp(), recipe: { ...d, title: name }, name, parent }
  await writeLocal(r)
  records = library.records
  nameDraft(current, name)
  schedule(0)
}
function pull() {
  if (!db) return warn(Error('本机存档不可用，请导出后刷新'))
  if (popup.open) ui.close()
  if (library.waiting || library.conflicts.size) return syncDialog()
  library.migrated = false
  schedule(0)
}
async function image(file, pasted = false) {
  if (!file) return
  const token = ++latest
  try {
    const recipe = await upload(pasted ? new File([file], '剪贴板图片', { type: file.type }) : file)
    if (latest !== token) return
    changeSource(recipe)
    ui.toast(os.user ? '配色和画幅已提取，参考图副本将同步到 OOD' : '已在本地提取配色和画幅，未发送图片')
  } catch (e) {
    warn(e)
  }
}
const preference = (stage) => library?.rows.get('ai-' + stage)?.choice ?? initial()
function settings(stage = 'vision', after) {
  openSettings(os, stage, preference, async (k, choice) => {
    if (!db || !library) throw Error('浏览器存储不可用，暂时无法保存设置')
    const id = 'ai-' + k
    if (library.conflicts.has(id)) throw Error('这一步的设置存在冲突，请先从同步状态中选择一个版本')
    await writeLocal({ id, kind: 'ai', choice })
  }, () => {
    if (after) after()
    else ui.toast('AI 设置已保存，下次调用生效')
    schedule(0)
  })
}
function modalTask(task, seed) {
  const original = d, origin = parent
  const scene = poetry.session(d)
  const routes = poetry.routes(d)
  if (scene) {
    seed = { count: scene.count > 1 ? scene.count : undefined, name: d.title, ...seed, poetry: true, focus: poetry.focus(d) }
    if (task === 'vary' && !seed.count) task = 'polish'
  }
  ui.assistant(
    d,
    os,
    task,
    async (next, usage) => {
      if (
        original !== d &&
        !await ui.ask(
          '创作台已更新', '打开新版本', '要将这次 AI 结果作为新版本打开吗？当前配方可从历史中恢复。',
          { glyph: 'history' },
        )
      ) return false
      update(inherit(next, original, usage), true, true, '', origin)
      return true
    },
    routes?.preference ?? preference,
    routes?.settings ?? settings,
    (recipe, story, usage) => {
      if (routes) story.routes = routes
      if (scene) story.poetry = true
      if (!painter) throw Error('生图面板不可用，请先复制分镜提示词')
      const applied = preparation.get(original) ?? []
      painter.open(recipe, origin, story.options.name || story.board.title,
        usage ? [...applied, usage] : applied, story)
    },
    seed,
  )
}
function saved() {
  refresh()
  status()
  schedule(0)
}
function card(input) {
  openCard({ os, library, preference, settings, saved, ...input })
}
function showWork(r) {
  ui.artwork(r, os, () => {
    if ($('#paint').open) $('#paint').close()
    update({ ...r.recipe, title: r.name }, true, true, '', r.rev?.obj_id ?? null)
  }, (original) => card({ recipe: r.recipe, row: r, original }))
}
function share(name, ids, initialCaption) {
  if (!os.share || !library) return ui.toast('请登录 BuckyOS 后分享已同步的原图')
  if (popup.open) popup.close()
  openShare({ os, library, name, ids, initialCaption, sync: synchronize, preference, settings })
}
const actions = {
  archive: (b) => daily.archive(b, series),
  daily: (b) => daily.create(b.dataset.id),
  share: (b) => {
    const id = b.dataset.id
    share(id ? byId(id)?.name : series, id ? [id] : undefined)
  },
  director: () => openDirector({ name: series, records, library, os, sync: synchronize, copy: ui.copy }),
  film: () => films.open(tab === 'series' ? { series } : { recipe: d, parent }),
  paint: () => poetry.session(d)?.count > 1 ? modalTask('vary') : painter.open(d, parent, d.title, preparation.get(d)),
  settings: () => settings(),
  studio: () => navigate('studio'),
  gallery: () => navigate('gallery'),
  today: surprise,
  upload: () => $('#file').click(),
  paste: async () => image(await clipboardImage(pasteShortcut), true),
  idea: () => ui.idea(d, changeSource),
  undo: () => travel(undo, redo),
  redo: () => travel(redo, undo),
  expand: () => ui.expand(d),
  account: syncDialog,
  object: (b) => ui.objectDetails(byId(b.dataset.id)),
  save: () => ui.seriesName(d.title, records, 'save', save),
  target: () => ui.seriesName(d.title, records, 'target', (name) => nameDraft(d, name)),
  rename: () => ui.seriesName(series, records, 'rename', rename),
  roll: (b) => update(inherit((poetry.session(d) ? poetry.roll : vary)(d, b.dataset.key))),
  lock: (b) => {
    const k = b.dataset.key
    const locks = d.locks.includes(k) ? d.locks.filter((v) => v !== k) : [...d.locks, k]
    tweak({ locks })
    $('#fields [data-act="lock"][data-key="' + k + '"]').focus({ preventScroll: true })
  },
  ai: (b) => modalTask(b.dataset.task),
  alternate: (b) => modalTask(b.dataset.task),
  polish: () => modalTask('polish'),
  reopen: () => ui.reopen(),
  edit: () => ui.editPrompt(d, (n) => update(inherit(n))),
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
    return ui.remove(r, os.user, () => {
      drop(r.id)
      drawLibrary()
    })
  },
  export: () => ui.exportWork(d),
  recover: () => ui.pickup(os, painter),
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
  if ((open || b.dataset.id) && b.closest('#library') && !byId(open || b.dataset.id)) {
    drawLibrary()
    return ui.toast('这条记录已在其他设备移除')
  }
  if (next) navigate(next)
  else if (scene) choose(scenes.find((s) => s.id === scene))
  else if (field === 'story' && poetry.session(d)) poetry.start(null, true, true)
  else if (field) ui.field(d, field, (n) => update(inherit(n)))
  else if (format) tweak({ format })
  else if (level) tweak({ level: Number(level) })
  else if (lang) {
    negative = lang === 'negative'
    if (!negative && lang !== d.lang) tweak({ lang })
    else refreshPrompt()
  } else if (color) {
    await ui.copy(color)
    ui.toast('已复制 ' + color)
  } else if (open) {
    const r = byId(open)
    if (r.video) return films.play(r)
    if (r.picture) return showWork(r)
    update(
      r.kind === 'series' ? { ...r.recipe, title: r.name } : r.recipe,
      true,
      r.kind !== 'history',
      r.kind === 'history' ? open : '',
      r.kind === 'series' ? r.rev?.obj_id ?? null : r.parent ?? null,
    )
  } else if (name) navigate('series', name)
  else if (Object.hasOwn(actions, act)) await actions[act](b)
}

async function boot() {
  initIcons()
  const paste = $('[data-act="paste"]')
  paste.querySelector('kbd').textContent = pasteShortcut
  paste.title = '粘贴图片 · ' + pasteShortcut
  $('#aspect').innerHTML = aspects.map((a) => `<option>${a}</option>`).join('')
  try {
    os = await connect()
  } catch {
    os = { error: true }
  }
  if (os.error) {
    $('#account').className = 'warning'
    $('#account').replaceChildren(document.createElement('span'), '连接异常')
  } else if (os.login) $('#account').replaceChildren(document.createElement('span'), '登录 BuckyOS')
  try {
    db = await database(os.scope)
    library = new Library(db, os, await db.all(), (row) => refresh(row, !!busy), modalOpen)
    records = library.records
    const active = library.rows.get('draft')
    if (active) {
      d = active.recipe
      snapshot = active.snapshot
      parent = active.parent ?? null
    }
  } catch (e) {
    db = null
    problem = e.message
    ui.toast('本机存档不可用，当前为临时会话，请导出创作包')
  }
  poetry = poetryUI({
    os, library, preference, settings, current: () => d,
    apply: (next) => update(next, true, true, '', null),
    change: (next) => update(inherit(next)),
    saved, card, dailyPoem: (id) => daily.poetry(id),
    sync: syncDialog,
  })
  poetry.restoreSession(d, snapshot)
  try {
    painter = await renderer({
      routes: poetry.routes,
      os,
      db,
      library,
      preference,
      settings,
      showWork,
      share,
      nameDraft,
      planStory: (seed) => modalTask('vary', seed),
      viewSeries: (name) => navigate('series', name),
      refresh: () => {
        refresh()
        status()
        schedule(0)
      },
    })
  } catch (e) {
    warn(e)
    $('[data-act="paint"]').disabled = true
  }
  try {
    films = await filmStudio({
      os, db, library, preference, settings,
      viewSeries: (name) => navigate('series', name),
      refresh: () => {
        refresh()
        status()
        schedule(0)
      },
    })
  } catch (e) {
    warn(e)
    $('[data-act="film"]').disabled = true
  }
  daily = dailyUI({
    os, library, preference, navigate, synchronize, prioritize, share,
    toast: ui.toast, copy: ui.copy, newScene: poetry.newScene,
  })
  $('#loading').hidden = true
  navigate(daily.deepLink ? 'daily' : 'studio')
  status()
  if (library && os.remote) {
    if (library.waiting) syncDialog()
    else schedule(0)
    const resume = () => {
      if (!document.hidden) schedule(120)
    }
    for (const event of ['online', 'focus']) globalThis.addEventListener(event, resume)
    document.addEventListener('visibilitychange', resume)
    for (const el of [settingsDialog, popup, $('#poem-book'), $('#poem-card')]) el.addEventListener('close', () => schedule(200))
    setInterval(() => {
      if (!document.hidden && !busy) schedule(0)
    }, 20000)
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button')
    if (b && !b.disabled) handle(b).catch(warn)
  })
  $('#aspect').onchange = (e) => tweak({ aspect: e.target.value })
  $('#ref').onchange = (e) => {
    if (!e.target.checked && needsScene(d)) {
      e.target.checked = true
      ui.field(d, 'scene', (next) => update(inherit({ ...next, ref: needsScene(next) })))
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
      update(next, true, true, '', null)
      ui.toast('已导入配方')
    } catch (e) {
      ui.toast(e instanceof SyntaxError ? '文件不是有效 JSON' : e.message)
    }
  }
  globalThis.addEventListener('paste', (e) => {
    if (
      editing() || tab !== 'studio' ||
      e.target.closest?.('textarea,input:not([type=checkbox]),[contenteditable]')
    ) return
    const file = pastedImage(e.clipboardData)
    if (file) {
      e.preventDefault()
      image(file, true)
    } else if (
      e.clipboardData?.types.includes('text/html') || e.clipboardData?.types.includes('text/uri-list')
    ) {
      ui.toast('请在网页上选择「复制图片」，再粘贴到创作台')
    }
  })
  globalThis.addEventListener('dragover', (e) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    if (!editing() && tab === 'studio') $('#picture').classList.add('over')
  })
  globalThis.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget) $('#picture').classList.remove('over')
  })
  globalThis.addEventListener('drop', (e) => {
    e.preventDefault()
    $('#picture').classList.remove('over')
    if (!editing()) image(e.dataTransfer.files[0])
  })
  globalThis.addEventListener('keydown', (e) => {
    if (!editing() && tab === 'studio' && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      if (e.shiftKey) actions.redo()
      else actions.undo()
    }
  })
}
boot().catch(() => $('#loading').textContent = '画室启动失败，请刷新重试。')
