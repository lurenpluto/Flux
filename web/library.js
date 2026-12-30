import { validate } from './objects.js'

const same = (a, b) => a?.version === b?.version && a?.obj_id === b?.obj_id

export class Library {
  rows = new Map()
  conflicts = new Map()
  priority = []
  migrated = false
  error = null
  constructor(db, os, saved = [], refresh = () => {}, blocked = () => false) {
    this.db = db
    this.os = os
    this.refresh = refresh
    this.blocked = blocked
    for (const item of saved) {
      const row = validate(item.id === 'draft' ? { ...item, kind: 'draft' } : item)
      this.rows.set(row.id, row)
    }
    this.waiting = !!os.remote && saved.some((r) => r.deferred || (!r.stamp && !r.cloud))
  }
  get pending() {
    return [...this.rows.values()].filter((r) => r.pending).length
  }
  get scenes() {
    return [...this.rows.values()].filter((r) => r.kind === 'scene' && !r.deleted)
      .sort((a, b) => b.date - a.date || a.id.localeCompare(b.id))
  }
  get records() {
    return [...this.rows.values()].filter((r) => (r.kind === 'history' || r.kind === 'series') && !r.deleted)
      .sort((a, b) => b.date - a.date || a.id.localeCompare(b.id))
  }
  async store(row) {
    if (this.error) throw this.error
    const before = this.rows.get(row.id)
    const after = { ...row, stamp: crypto.randomUUID() }
    this.rows.set(row.id, after)
    try {
      await this.db.replace(before, after)
      return after
    } catch (e) {
      this.error = e
      throw e
    }
  }
  async enable() {
    for (const row of this.rows.values()) {
      if (!row.stamp || row.deferred) {
        await this.store({ ...row, pending: true, deferred: false, legacy: !!row.cloud })
      }
    }
    this.waiting = false
  }
  edit(value) {
    const before = this.rows.get(value.id)
    const row = {
      ...value,
      rev: before?.rev,
      attempt: before?.attempt,
      pending: !!this.os.remote,
      deferred: this.waiting,
    }
    return this.store(row)
  }
  async saveScene(value, previous) {
    if (previous && (this.rows.get(previous.id) !== previous || this.conflicts.has(previous.id) || previous.deleted)) {
      throw Error('场景已变化或存在冲突，请重新打开后选择版本')
    }
    const id = previous?.id ?? 'scene-' + crypto.randomUUID()
    if (!value && !previous) throw Error('没有可移除的场景')
    if (value && this.scenes.some((r) => r.name === value.name && r.id !== id)) throw Error('已有同名场景，请更换名称')
    const row = value ? { id, kind: 'scene', name: value.name, date: Date.now(), template: value.template, photo: value.photo }
      : { id, kind: 'scene', deleted: true }
    return this.edit(validate(row))
  }
  async renameSeries(previous, name) {
    if (this.error) throw this.error
    if (typeof name !== 'string' || !name.trim() || name.length > 48) throw Error('请填写 1 到 48 字的系列名')
    name = name.trim()
    const saved = this.records.filter((row) => row.kind === 'series')
    const rows = saved.filter((row) => row.name === previous)
    if (!rows.length) throw Error('系列已变化，请刷新后再试')
    if (name === previous) return
    if (saved.some((row) => row.name === name)) throw Error('同名系列已存在，请换个名称')
    if (this.waiting || rows.some((row) => this.conflicts.has(row.id))) throw Error('请先处理待迁移的记录或同步冲突')
    const changes = rows.map((row) => [row, {
      ...row, name, stamp: crypto.randomUUID(), pending: !!this.os.remote,
    }])
    await this.db.replaceMany(changes)
    for (const [, next] of changes) this.rows.set(next.id, next)
  }
  async resolve(conflict, choice) {
    const { local, remote } = conflict
    const id = local.id
    const check = () => {
      if (this.conflicts.get(id) !== conflict || this.rows.get(id) !== local) {
        throw Error('记录已更新，请重新查看冲突')
      }
    }
    check()
    if (choice === 'both') {
      if (local.kind === 'ai') throw Error('请选择一份 AI 设置')
      if (local.deleted || remote.deleted) throw Error('已移除的版本无法另存')
      if (local.kind === 'scene') {
        let suffix = 1
        const base = local.name.slice(0, 34) + ' · 本机副本'
        let name = base
        while (this.scenes.some((r) => r.name === name) || remote.name === name) name = base + ' ' + ++suffix
        await this.saveScene({ ...local, name })
      } else {
        const copy = local.kind === 'series'
          ? { ...local }
          : { kind: 'history', star: true, parent: local.parent, recipe: local.recipe }
        await this.edit({ ...copy, id: crypto.randomUUID(), date: Date.now() })
      }
      check()
    }
    await this.store(choice === 'local' ? { ...local, rev: remote.rev, attempt: null } : remote)
    this.conflicts.delete(id)
    this.refresh(choice === 'local' ? null : remote)
  }
  async sync() {
    if (this.waiting || !this.os.remote) return
    if (this.error) throw this.error
    const api = this.os.remote
    const heads = await api.heads()
    let failure
    if (!this.migrated) {
      await this.enable()
      failure = await this.os.pull(new Set([...heads.keys(), ...this.rows.keys()]), async (row) => {
        if (this.rows.has(row.id)) return
        await this.edit(row)
        this.refresh()
      })
      this.migrated = !failure
    }
    const ids = new Set(['draft', ...this.rows.keys(), ...heads.keys()])
    const reads = new Set()
    let stopped = false
    const reconcile = async (id, reading = false) => {
      try {
        await this.reconcile(id, heads.get(id))
      } catch (e) {
        if (e.code === 'precondition_failed') {
          try {
            const current = (await api.heads()).get(id)
            if (reading && this.rows.get(id)?.pending) return
            await this.reconcile(id, current)
          } catch (retryError) {
            stopped = true
            failure = retryError
          }
        } else {
          failure ??= e
          if (e.name === 'TypeError' || e.name === 'TimeoutError' || e.code === 'permission_denied' || e.halt) {
            stopped = true
          }
        }
      }
    }
    for (const id of ids) {
      if (this.error) throw this.error
      if (stopped) break
      const row = this.rows.get(id)
      if (id !== 'draft' && !row?.pending && heads.has(id) && !same(row?.rev, heads.get(id))) reads.add(id)
      else await reconcile(id)
    }
    const remaining = reads.values()
    const download = async () => {
      while (reads.size && !stopped && !this.error && !this.blocked()) {
        const id = this.priority.find((key) => reads.has(key)) ?? remaining.next().value
        reads.delete(id)
        if (!this.rows.get(id)?.pending) await reconcile(id, true)
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, reads.size) }, download))
    if (this.error) throw this.error
    if (failure) throw failure
  }
  async reconcile(id, head) {
    const api = this.os.remote
    let row = this.rows.get(id)
    if (!row && !head) return
    if (!head && row?.rev) throw Error('OOD 中缺少原记录，已暂停覆盖，请检查存储')
    const unchanged = () => this.rows.get(id) === row && !this.blocked()
    const previous = this.conflicts.get(id)
    if (previous && previous.local === row && same(previous.remote.rev, head)) return
    this.conflicts.delete(id)
    if (!row?.pending || (row.legacy && head)) {
      if (same(row?.rev, head)) return
      if (this.blocked()) return
      const next = await api.read(id, head)
      if (!unchanged()) return
      const saving = this.store(next)
      this.refresh(next)
      await saving
      return
    }
    const payload = await api.prepare(row)
    if (!unchanged()) return
    if (head?.obj_id === payload.obj_id) {
      await this.ack(row, head, payload)
      return
    }
    const recovered = head && head.obj_id === row.attempt
    if (!same(row.rev, head) && !recovered) {
      const remote = await api.read(id, head)
      if (unchanged()) this.conflicts.set(id, { local: row, remote })
      return
    }
    row = await this.store({ ...row, rev: head, attempt: payload.obj_id })
    if (!unchanged()) return
    const rev = await api.write(row, payload, head)
    const latest = this.rows.get(id)
    if (latest === row) await this.ack(row, rev, payload)
    else if (latest?.attempt === payload.obj_id) await this.store({ ...latest, rev, attempt: null })
  }
  async ack(row, rev, { file, base }) {
    if (row.card) row = { ...row, base }
    if (file) row = { ...row, file, original: undefined }
    const author = ['series', 'scene'].includes(row.kind) && !row.deleted ? this.os.remote.author : undefined
    const saved = await this.store({ ...row, pending: false, attempt: null, legacy: false, author, rev })
    this.refresh(saved.kind === 'draft' ? undefined : saved)
    if ((row.picture || row.video) && file && !row.deleted) {
      const day = new Date(row.date).toISOString().slice(0, 10)
      try {
        await this.os.remote.archiveMedia({ ...row, rev }, day)
      } catch (e) {
        if (e.halt) throw e
        throw Error('作品已同步，文件目录未更新。可在「我的系列」中点击「整理作品目录」。')
      }
    }
  }
}
