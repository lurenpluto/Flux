import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import {
  answerNotify,
  buckyos,
  MsgCenterClient,
  TaskManagerClient,
} from '/opt/buckyos/libexec/buckyos-tool/dist/node.mjs'
import { authenticate } from './deploy-ood.mjs'
import { notice } from '../service/runner.js'
import { readVote, routes } from '../web/serial.js'

const probe = process.argv.includes('--probe')
const output = '.local/notify-' + (probe ? 'probe' : 'dv') + '.log'
const lines: string[] = []
async function log(...fields) {
  const line = [new Date().toISOString(), ...fields].join(' ')
  console.log(line)
  lines.push(line)
  await writeFile(output, lines.join('\n') + '\n', { mode: 0o600 })
}
const rpc = (name, token) =>
  new buckyos.kRPCClient('http://127.0.0.1:3180/kapi/' + name, token, null, {
    fetcher: (url, init) => fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(12000) }),
  })
function code(e) {
  const message = String(e?.message ?? '')
  for (
    const [pattern, label] of [
      [/authentication-required/i, 'AUTH_REQUIRED'],
      [/invalid session token/i, 'INVALID_SESSION'],
      [/NOTIFY_DISABLED/i, 'NOTIFY_DISABLED'],
      [/NOTIFY_NOT_DECLARED/i, 'NOTIFY_NOT_DECLARED'],
      [/no permission|permission denied/i, 'PERMISSION_DENIED'],
      [/invalid password/i, 'AUTH_FAILED'],
      [/no such|not found/i, 'NOT_FOUND'],
      [/timed out/i, 'TIMEOUT'],
      [/过期/, 'EXPIRED'],
    ] as const
  ) if (pattern.test(message)) return label
  return String(e?.code || e?.data?.code || e?.name || 'error').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 44)
}
const messages = (token) => new MsgCenterClient(rpc('msg-center', token))
const id = 'flux-test-' + crypto.randomUUID()
async function main() {
  await mkdir('.local', { recursive: true, mode: 0o700 })
  for (const token of [null, 'invalid.jwt.token']) {
    try {
      await messages(token).notifyGet(id)
      throw Error('unexpected result')
    } catch (e) {
      if (code(e) !== (token ? 'INVALID_SESSION' : 'AUTH_REQUIRED')) throw e
      await log(token ? 'invalid' : 'anonymous', 'notify.get rejected', code(e))
    }
  }
  if (probe) return
  await log('login', 'Flux user via node gateway')
  const { token, owner, zone } = await authenticate({ fluxUser: true })
  const box = messages(token)
  const tasks = new TaskManagerClient(rpc('task-manager', token))
  const sample = (answer: boolean) => ({
    id: crypto.randomUUID(),
    state: 'done',
    image: { id: crypto.randomUUID() },
    askUntil: Date.now() + (answer ? 120000 : 12000),
    episode: {
      number: answer ? 1 : 2,
      title: answer ? '回答' : '过期',
      body: answer
        ? '小猫下一步去哪？可在消息中心任选一项。30 秒内未回答时，测试脚本会代选第一项。'
        : '请勿回答，这道测试题将自行过期。',
      options: ['跟着云鲸上屋顶', '打开窗边的来信'],
    },
  })
  const plan = { name: 'Flux · 互动测试' }
  const open = new Set<string>()
  try {
    const run = sample(true)
    const request = notice(plan, run, owner, zone)
    await log('notify.send input')
    const first = await box.notifySend(request)
    open.add(first.notify_id)
    await log('created', first.kind, first.status, 'task', !!first.task_id)
    assert(first.kind === 'input' && first.to_user === owner && first.task_id)
    assert.equal((await box.notifySend(request)).notify_id, first.notify_id)
    await log('deduplicated', '请在消息中心回答「Flux · 互动测试」第 1 章')
    let view = await box.notifyGet(first.notify_id)
    for (let i = 0; i < 15 && ['open', 'read'].includes(view.status); i++) {
      await delay(2000)
      view = await box.notifyGet(first.notify_id)
    }
    if (view.status !== 'answered') {
      await log('SDK answer')
      await answerNotify(box, tasks, first.notify_id, { option: 'a' }, owner)
      view = await box.notifyGet(first.notify_id)
    }
    const choice = readVote(view, { ...run, ballot: { id: first.notify_id, until: run.askUntil } }, owner, zone)
    await log('read back', view.status, 'valid option', routes.includes(choice))
    assert(routes.includes(choice))
    const again = await answerNotify(box, tasks, first.notify_id, { option: choice === 'a' ? 'b' : 'a' }, owner)
    assert.equal(again.result?.values?.option, choice)
    await log('answer preserved on replay')
    open.delete(first.notify_id)
    const expiring = await box.notifySend(notice(plan, sample(false), owner, zone))
    open.add(expiring.notify_id)
    await log('expiry test', '第二条请勿回答')
    view = expiring
    for (let i = 0; i < 28 && ['open', 'read'].includes(view.status); i++) {
      await delay(2000)
      view = await box.notifyGet(expiring.notify_id)
    }
    await log('expiry', view.status)
    assert.equal(view.status, 'expired')
    open.delete(expiring.notify_id)
    await log('PASS')
  } finally {
    for (const notify of open) await box.notifyCancel(notify, 'Flux 测试结束').catch(() => {})
  }
}
main().catch(async (e) => {
  await log('FAIL', code(e))
  process.exitCode = 1
})
