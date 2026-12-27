import { capabilities, noVideoModels } from './video.js'
import { ask } from './dialogs.js'
import { $, pressed } from './view.js'
import { icon } from './icons.js'
import {
  describe,
  initial,
  parseSkill,
  policySummary,
  sameGroup,
  planStages as stages,
  stages as globalStages,
  validateChoice,
} from './preferences.js'

const presets = [
  {
    name: '光色研究',
    text:
      '先辨认主光、环境光和反射光，再用具体的颜色、明暗和边缘变化描述空间。区分画面中可见的细节和推测，不臆测作者。',
  },
  {
    name: '系列叙事',
    text:
      '让相邻画面像同一本绘本。延续主体的外形、画材和主色关系，用一个可辨认的小物件串联故事，变化集中在当下发生的动作。',
  },
  {
    name: '镜头语言',
    text:
      '写清景别、相机高度、视线引导和景深。动态描述只安排一个镜头运动，明确主体动作、速度和结束状态，避免堆砌修饰词。',
  },
]
const modeNames = { system: '跟随系统', group: '策略组', model: '指定模型' }
const changed = (a, b) => JSON.stringify(a) !== JSON.stringify(b)
const option = (label, value) => new Option(label, String(value))

export function openSettings(os, first, read, commit, onSaved, planStages, scope = '计划') {
  const dialog = $('#settings')
  const get = (s) => dialog.querySelector(s)
  const keys = planStages ?? Object.keys(globalStages)
  const stageInfo = (k) => {
    if (['场景', '诗画计划'].includes(scope) && k === 'idea') return { ...stages[k], title: '解诗', hint: '理解原诗意象、时令和情感，设计画面。' }
    if (scope === '场景' && k === 'vary') return { ...stages[k], title: '编排组画', hint: '按原文顺序为每幅画安排景物、视角与构图。' }
    return stages[k]
  }
  const hint = scope === '本组' ? '仅调整本组后续请求，保留场景和全局设置'
    : scope === '场景' ? '仅调整当前场景，不修改全局设置' : '仅用于此计划，保存计划后生效'
  const saved = Object.fromEntries(keys.map((k) => [k, read(k)]))
  const draft = structuredClone(saved)
  const options = Object.fromEntries(keys.map((k) => [k, {}]))
  const edits = () => keys.filter((k) => changed(saved[k], draft[k]))
  let stage = first, saving = false
  dialog.innerHTML = `
    <div class="line pref-head"><h2 id="settings-title">${icon('settings')} ${planStages ? (scope === '本组' ? '本组' : '此' + scope) + '的 AI 设置' : 'AI 设置'}</h2>
      <button class="icon" data-dismiss aria-label="关闭设置">${icon('x')}</button></div>
    <div class="pref-layout">
      <aside class="pref-nav" aria-label="创作步骤">
        ${
    keys.map((k) =>
      `<button data-phase="${k}">${icon(stages[k].icon)}<span>${
        stageInfo(k).title
      }<small></small></span></button>`
    ).join('')
  }
      </aside>
      <div class="pref-page">
        <label class="stack phase-select">创作步骤<select id="phase"></select></label>
        <div id="step-editor"></div>
      </div>
    </div>
    <div class="pref-bottom">
      <div id="pref-error" role="alert" hidden></div>
      <div class="line"><small>${planStages ? hint : os.user ? '设置随账号同步到 OOD' : '设置仅保存在此浏览器'}</small>
      <div class="group">
        <button data-dismiss class="btn">取消</button><button id="pref-save" class="btn primary">${planStages ? '应用到' + scope : '保存设置'}</button>
      </div></div>
    </div>`
  const error = get('#pref-error')
  const mobile = get('#phase')
  const save = get('#pref-save')
  const buttons = [...dialog.querySelectorAll('[data-phase]')]
  const warn = (text = '') => {
    error.hidden = !text
    error.textContent = text
  }
  function update() {
    warn()
    const dirty = edits()
    for (const b of buttons) {
      const k = b.dataset.phase
      pressed(b, k === stage)
      b.classList.toggle('dirty', dirty.includes(k))
      const el = b.querySelector('small')
      const { mode, group, model, policy } = draft[k]
      el.textContent = group
        ? '策略组 · ' + group.name
        : model
        ? model.split('@')[0].split(':reasoning-')[0]
        : policy.local_only
        ? '仅本地模型'
        : policy.profile === 'fast'
        ? '速度优先'
        : policy.profile === 'quality'
        ? '质量优先'
        : modeNames[mode]
      b.title = describe(draft[k])
      mobile.options[keys.indexOf(k)].textContent = stageInfo(k).title +
        (dirty.includes(k) ? ' · 已修改' : '')
    }
    mobile.value = stage
    save.disabled = !dirty.length
  }
  async function dismiss() {
    if (saving) return
    if (edits().length && !await ask(
      '放弃 AI 设置修改？', '放弃修改', '本次未保存的模型、策略和 Skill 修改都将丢失。',
      { glyph: 'settings', danger: true },
    )) return
    dialog.close()
  }
  dialog.oncancel = (e) => {
    e.preventDefault()
    dismiss()
  }
  for (const b of dialog.querySelectorAll('[data-dismiss]')) b.onclick = dismiss
  for (const b of buttons) {
    const k = b.dataset.phase
    mobile.add(option(stageInfo(k).title, k))
    b.onclick = () => select(k)
  }
  mobile.onchange = () => select(mobile.value)
  function select(k) {
    stage = k
    const meta = stageInfo(k)
    const panel = get('#step-editor')
    panel.innerHTML = `
      <div class="pref-intro">
        <div class="line"><h3>${meta.title}</h3><code>${meta.logical}</code></div>
        <p>${meta.hint}</p>
      </div>
      <section class="route-box">
        <div class="line"><strong>模型与策略</strong><button class="text-link" id="preview-route">${
      icon('check')
    }检查路由</button></div>
        <div class="seg route-modes">${
      Object.entries(modeNames).map(([m, label]) => `<button data-mode="${m}">${label}</button>`).join('')
    }</div>
        <div id="route-fields"></div>
        <p id="route-result" role="status" hidden></p>
      </section>
      <section class="manual-box">
        <div class="line"><strong>创作 Skill</strong>
          <div class="group">
            ${
      os.user ? `<button id="from-agent" class="text-link">${icon('book')}从 Agent 导入</button>` : ''
    }
            <button id="from-file" class="text-link">${icon('upload')}导入文件</button>
            <input type="file" id="skill-file" accept=".md,.txt,text/plain,text/markdown" hidden>
          </div>
        </div>
        <div id="agent-import" hidden></div>
        <div id="skill-fields"></div>
        <p>正文会加入本步的 AI 请求。生图时，完整提示词会随作品保存。请移除凭证和隐私信息。</p>
      </section>
      <button class="reset-pref text-link" id="pref-reset">${icon('undo')}恢复这一步的默认设置</button>`
    const preview = get('#preview-route')
    const result = get('#route-result')
    let request = 0
    const choice = draft[k]
    const choose = async (mode) => {
      if (mode === choice.mode) return
      if (
        mode === 'model' && choice.policy.local_only &&
        !await ask(
          '取消「仅本地模型」限制？', '切换模式', '直接指定模型后，这一步可能将内容发送给外部模型。',
          { glyph: 'unlock' },
        )
      ) return
      const previous = options[k]
      if (choice.mode !== 'model') previous.policy = choice.policy
      if (choice.group) previous.group = choice.group
      if (choice.model) previous.model = choice.model
      delete choice.group
      delete choice.model
      choice.policy = mode === 'model' ? {} : previous.policy ?? {}
      if (mode === 'group' && previous.group) choice.group = previous.group
      if (mode === 'model' && previous.model) choice.model = previous.model
      choice.mode = mode
      route()
    }
    const invalidate = () => {
      request++
      preview.disabled = !os.user
      result.hidden = true
      update()
    }
    const route = () => {
      invalidate()
      for (const b of panel.querySelectorAll('[data-mode]')) {
        pressed(b, b.dataset.mode === choice.mode)
        b.onclick = () => choose(b.dataset.mode)
      }
      routeEditor(os, k, choice, get('#route-fields'), invalidate)
    }
    preview.onclick = async () => {
      const id = ++request
      preview.disabled = true
      result.hidden = false
      result.className = ''
      result.textContent = '正在检查，不调用模型…'
      try {
        const info = await os.preview(k, structuredClone(choice))
        if (id !== request) return
        result.textContent = (choice.mode === 'model' ? '目录可用 · ' : '预选模型 · ') + info.selected +
          '（未调用模型）'
      } catch (e) {
        if (id === request) {
          result.className = 'warning'
          result.textContent = e.message || '无法预检，请检查 BuckyOS 登录和权限'
        }
      } finally {
        if (id === request) preview.disabled = false
      }
    }
    get('#pref-reset').onclick = () => {
      options[k] = {}
      draft[k] = initial()
      select(k)
    }
    route()
    skillEditor(os, k, draft, panel, update, warn)
    get('.pref-page').scrollTop = 0
  }
  save.onclick = async () => {
    if (saving) return
    const dirty = edits()
    if (!dirty.length) return
    saving = true
    get('.pref-layout').inert = true
    save.disabled = true
    try {
      for (const k of dirty) {
        try {
          validateChoice(draft[k])
        } catch (e) {
          select(k)
          throw e
        }
      }
      for (const k of dirty) {
        await commit(k, structuredClone(draft[k]))
        saved[k] = structuredClone(draft[k])
      }
      dialog.close()
      onSaved()
    } catch (e) {
      update()
      warn(e.message || '未能保存设置')
    } finally {
      saving = false
      get('.pref-layout').inert = false
    }
  }
  select(first)
  dialog.showModal()
}

function routeEditor(os, stage, choice, root, invalidate) {
  const manual = choice.mode === 'model'
  const group = choice.mode === 'group'
  const logical = stages[stage].logical
  const fields = document.createElement('div')
  root.replaceChildren(fields)
  const get = (s) => fields.querySelector(s)
  fields.innerHTML = `
    ${
    manual || group
      ? `<div class="route-select">
      <label class="stack">${
        group
          ? 'AI 中心策略组'
          : logical === 'llm.vision'
          ? '视觉模型'
          : stage === 'video'
          ? '视频模型'
          : stage === 'render'
          ? '文生图模型'
          : stage === 'remix'
          ? '图生图模型'
          : '语言模型'
      }
        <select id="pick-route"></select></label>
      ${
        manual && !['render', 'remix', 'video'].includes(stage)
          ? '<label class="stack">推理级别<select id="pick-level"></select></label>'
          : ''
      }
      <button class="btn" id="reload-route" aria-label="刷新列表" title="刷新列表">${icon('roll')}</button>
    </div>`
      : ''
  }
    <p class="route-hint" role="status"></p>
    ${
    manual ? '' : `<details class="route-policy" ${Object.keys(choice.policy).length ? 'open' : ''}>
      <summary>高级策略<span></span></summary>
      <label class="stack">调度偏好<select id="profile">
        <option value="">系统默认</option><option value="fast">速度优先</option><option value="quality">质量优先</option>
      </select></label>
      <div class="group">
        <label><input type="checkbox" id="local_only">仅本地模型</label>
        <label><input type="checkbox" id="no_fallback">禁用不可用时的回退</label>
      </div>
      <p>偏好受 AI 中心的用途绑定和管理员策略约束。仅对这一步的请求生效。</p>
    </details>`
  }`
  const hint = get('.route-hint')
  if (!manual) {
    const summary = () => {
      const label = policySummary(choice.policy)
      get('summary span').textContent = label ? ' · ' + label : ''
    }
    summary()
    const profile = get('#profile')
    profile.value = choice.policy.profile || ''
    profile.onchange = () => {
      if (profile.value) choice.policy.profile = profile.value
      else delete choice.policy.profile
      summary()
      invalidate()
    }
    for (const flag of ['local_only', 'no_fallback']) {
      const box = get('#' + flag)
      box.checked = !!choice.policy[flag]
      box.onchange = () => {
        if (box.checked) choice.policy[flag] = true
        else delete choice.policy[flag]
        summary()
        invalidate()
      }
    }
  }
  const offline = '登录 BuckyOS 后可读取模型与策略组。'
  if (!manual && !group) {
    hint.textContent = os.user ? '使用 AI 中心为 Flux 或当前账号分配的模型。' : offline
    return
  }
  const picker = get('#pick-route'), level = get('#pick-level'), reload = get('#reload-route')
  const prefix = group ? '策略组' : '模型'
  async function load() {
    invalidate()
    const previous = group ? choice.group?.name : choice.model
    picker.disabled = reload.disabled = true
    if (level) {
      level.disabled = true
      level.replaceChildren()
    }
    hint.className = 'route-hint'
    picker.replaceChildren(option(previous || '请选择' + prefix, ''))
    picker.options[0].disabled = true
    if (!os.user) {
      hint.textContent = offline
      return
    }
    hint.textContent = '正在从 AI 中心读取…'
    try {
      const list = await os.catalog(stage, choice.mode)
      if (!fields.isConnected) return
      let selected = -1
      list.forEach((item, index) => {
        if (group ? sameGroup(choice.group, item.group) : item.variants.some((v) => v.id === choice.model)) {
          selected = index
        }
        picker.add(
          option(
            group ? item.group.name + ' · v' + item.group.version : item.name + ' · ' + item.provider,
            index,
          ),
        )
      })
      picker.options[0].textContent = '请选择' + prefix
      picker.disabled = !list.length
      picker.value = selected === -1 ? '' : String(selected)
      const set = (item, initial = false) => {
        if (group) {
          if (!initial) choice.group = item.group
          hint.textContent = logical + ' · ' + (item.configured || '组内未指定，将继承应用或个人设置。')
        } else {
          const variants = item.variants
          if (!initial) {
            choice.model = (variants.find((v) =>
              v.level === 'native'
            ) ?? variants.find((v) => v.level === 'medium') ?? variants[0]).id
          }
          if (level) {
            level.replaceChildren(...variants.map((v) => option(v.label, v.id)))
            level.value = choice.model
            level.disabled = variants.length < 2
            level.onchange = () => {
              choice.model = level.value
              invalidate()
              set(item, true)
            }
          }
          hint.textContent = '指定调用 · ' + choice.model + (stage === 'video'
            ? ' · ' + capabilities(variants.find((v) => v.id === choice.model)?.video) : '')
        }
      }
      if (selected !== -1) set(list[selected], true)
      else if (previous) {
        hint.textContent = '上次选择已变更或不可用，请重新选择 · ' + previous
        hint.className = 'route-hint warning'
      } else {
        hint.textContent = list.length
          ? (group ? '使用已有策略组，不修改系统分配。' : '只显示此步骤可用的模型，按服务区分。')
          : manual && stage === 'video' ? noVideoModels : '当前没有可选的' + prefix + '，可去 AI 中心配置后刷新。'
      }
      picker.onchange = () => {
        hint.className = 'route-hint'
        set(list[Number(picker.value)])
        invalidate()
      }
    } catch {
      hint.textContent = (previous ? '已保存 · ' + previous + '。' : '') +
        '读取列表失败，请检查 AI 中心和访问权限后刷新。'
    } finally {
      reload.disabled = false
    }
  }
  reload.onclick = load
  load()
}

function skillEditor(os, stage, draft, panel, update, warn) {
  const choice = draft[stage]
  const root = panel.querySelector('#skill-fields')
  const source = panel.querySelector('#agent-import')
  const samples = presets.map((skill) => ({ label: '内置 · ' + skill.name, skill }))
  for (const [key, other] of Object.entries(draft)) {
    const skill = other.skill
    if (key !== stage && skill?.name && skill?.text && !samples.some((s) => !changed(s.skill, skill))) {
      samples.push({ label: '复制自' + stages[key].title + ' · ' + skill.name, skill })
    }
  }
  function show() {
    const skill = choice.skill
    root.innerHTML = `<label class="stack">${
      skill ? '选择手册' : ''
    }<select id="skill" aria-label="选择创作 Skill"></select></label>
      ${
      skill
        ? `<label class="stack">Skill 名称<input id="skill-name" maxlength="80" placeholder="例如，夜景插画"></label>
        <label class="stack">手册正文<textarea id="skill-text" rows="3" maxlength="24000" placeholder="写下这一步要遵守的创作方法和偏好…"></textarea></label>`
        : ''
    }`
    root.classList.toggle('with-skill', !!skill)
    const select = root.querySelector('#skill')
    select.add(option('仅使用 Flux 的任务说明', ''))
    samples.forEach((sample, i) => select.add(option(sample.label, i)))
    select.add(option('自定义 Skill', 'custom'))
    const match = samples.findIndex((s) => !changed(s.skill, skill))
    select.value = !skill ? '' : match >= 0 ? String(match) : 'custom'
    select.onchange = () => {
      if (select.value === '') delete choice.skill
      else if (select.value === 'custom') choice.skill = { name: '', text: '' }
      else choice.skill = { ...samples[Number(select.value)].skill }
      show()
      update()
      if (choice.skill && !choice.skill.name) root.querySelector('#skill-name').focus()
    }
    if (!skill) return
    for (const field of ['name', 'text']) {
      const el = root.querySelector('#skill-' + field)
      el.value = skill[field]
      el.oninput = () => {
        skill[field] = el.value
        select.value = 'custom'
        update()
      }
    }
  }
  show()
  async function accept(skill) {
    if (!root.closest('dialog[open]')) return
    if (choice.skill?.text && !await ask(
      '替换当前 Skill？', '导入并替换', '将用「' + skill.name + '」替换这一步的 Skill 名称和正文。',
      { glyph: 'book' },
    )) return
    choice.skill = skill
    show()
    update()
    source.hidden = true
    root.querySelector('#skill-name').focus()
  }
  const input = panel.querySelector('#skill-file')
  panel.querySelector('#from-file').onclick = () => input.click()
  input.onchange = async () => {
    const file = input.files[0]
    input.value = ''
    if (!file) return
    try {
      if (file.size > 128 * 1024) throw Error('请选择 128 KB 以内的 Markdown 或纯文本手册')
      const content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      await accept(parseSkill(content, file.name.replace(/\.(md|txt)$/i, '')))
    } catch (e) {
      if (root.isConnected) warn(e.message)
    }
  }
  if (!os.user) return
  panel.querySelector('#from-agent').onclick = async () => {
    if (!source.hidden) {
      source.hidden = true
      source.replaceChildren()
      return
    }
    source.hidden = false
    source.innerHTML = `<p role="status">正在读取我的 Agent…</p>
      <label class="stack" hidden>我的 Agent<select id="my-agent"></select></label>
      <label class="stack" hidden>已启用的工作手册<select id="agent-skill"></select></label>
      <button class="btn small" hidden id="read-skill">读入正文</button>`
    const message = source.querySelector('p')
    const agent = source.querySelector('#my-agent')
    const select = source.querySelector('#agent-skill')
    const read = source.querySelector('#read-skill')
    let request = 0
    try {
      const agents = await os.agents()
      if (!agent.isConnected) return
      if (!agents.length) {
        message.textContent = '没有已就绪的个人 Agent。也可以导入 SKILL.md。'
        return
      }
      agent.parentElement.hidden = false
      agent.replaceChildren(option('请选择 Agent', ''), ...agents.map((a) => option(a.name, a.id)))
      message.textContent = '选取一份工作手册的副本，保留需要的创作规则。不会修改 Agent。'
      agent.onchange = async () => {
        const id = ++request
        select.parentElement.hidden = read.hidden = true
        if (!agent.value) {
          message.textContent = '请选择 Agent'
          return
        }
        message.textContent = '正在读取手册列表…'
        try {
          const list = await os.manuals(agent.value)
          if (!select.isConnected || id !== request) return
          if (!list.length) {
            message.textContent = '此 Agent 没有已启用的工作手册'
            return
          }
          select.replaceChildren(...list.map((m, i) => option(m.name, i)))
          select.parentElement.hidden = read.hidden = false
          select.onchange = () => {
            message.textContent = list[Number(select.value)].description || '读取后可修改手册正文。'
          }
          select.onchange()
          read.onclick = async () => {
            agent.disabled = select.disabled = read.disabled = true
            try {
              const skill = await list[Number(select.value)].read()
              if (select.isConnected) await accept(skill)
            } catch (e) {
              message.textContent = '未能导入手册。' + (e.message || '请检查读取权限。')
            } finally {
              agent.disabled = select.disabled = read.disabled = false
            }
          }
        } catch {
          if (id === request) message.textContent = '无法读取工作手册，请检查 Agent 权限或导入文件。'
        }
      }
    } catch {
      message.textContent = '无法读取 Agent 列表，请检查登录和权限，或导入文件。'
    }
  }
}
