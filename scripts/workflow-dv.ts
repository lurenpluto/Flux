import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { mkdir, writeFile } from 'node:fs/promises'
import { buckyos, TaskManagerClient, WorkflowClient } from '/opt/buckyos/libexec/buckyos-tool/dist/node.mjs'
import { authenticate } from './deploy-ood.mjs'

const report = [] as string[]
const log = (...values) => {
  const line = [new Date().toISOString(), ...values].join(' ')
  console.log(line)
  report.push(line)
}
const safe = (e) =>
  String(e?.code || e?.message || 'unknown').replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[redacted]').slice(0, 160)
const rpc = (name, token) =>
  new buckyos.kRPCClient('http://127.0.0.1:3180/kapi/' + name, token, null, {
    fetcher: (url, init) => fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(12000) }),
  })
const target = { kind: 'service.rpc', service: 'workflow', method: 'get_capabilities', params: {} }
const once = () => ({ kind: 'once', run_at: Math.floor(Date.now() / 1000) + 9, timezone: 'UTC' })

async function main(session, probe) {
  for (const token of [null, 'invalid.jwt.token']) {
    const denied = await rpc('workflow', token).call('list_scheduled_tasks', { name: 'flux-dv' })
      .then(() => 'unexpected success', safe)
    log(token ? 'invalid' : 'anonymous', denied)
  }
  try {
    const result = await rpc('workflow', null).call('validate_scheduled_task', { schedule: once(), target })
    log('anonymous validate', result.valid)
  } catch (e) {
    log('anonymous validate', safe(e))
  }
  if (probe) return
  const token = session || await authenticate()
  const client = new WorkflowClient(rpc('workflow', token))
  const tasks = new TaskManagerClient(rpc('task-manager', token))
  const name = 'flux-dv-' + crypto.randomUUID()
  const owner = { app_id: 'system:control-panel', user_id: 'lurenpluto' }
  await rpc('workflow', token).call('get_capabilities', {})
  log('get_capabilities OK')
  const checked = await client.validateScheduledTask({ schedule: once(), target })
  log('validate', checked.valid)
  if (!checked.valid) throw Error('计划校验未通过')
  let id, task, root
  try {
    const row = await client.createScheduledTask({ name, owner, schedule: once(), target })
    id = row.schedule_id
    log('created', row.status, row.target.task_type)
    root = row.task_mirror?.root_task_id
    for (let n = 0; n < 24; n++) {
      await delay(3000)
      const current = await client.getScheduledTask(id)
      const [fire] = await client.getScheduledTaskHistory({ schedule_id: id, limit: 1 })
      const child = fire?.task_id || current.state.last_task_id
      if (child) task = await tasks.getTask(child)
      log(
        'schedule',
        current.status,
        fire?.status || '-',
        fire?.error ? safe(fire.error) : '',
        task?.schema_id,
        task?.phase,
        task?.outcome,
        task?.executor?.app_id,
        task?.revision,
      )
      if (task?.phase === 'Terminal') break
    }
    if (!task) log('未读到子任务')
    else if (task.phase !== 'Terminal') log('观察期结束，未确认执行完成', task.phase)
    else log('子任务已结束', task.outcome)
    if (task?.outcome !== 'Succeeded') process.exitCode = 1
  } finally {
    if (
      root && task?.parent_id === root && task.schema_id === 'workflow.execute_rpc/v1' &&
      /^accepted$/i.test(task.phase)
    ) {
      try {
        await tasks.cancelTask(task.task_id)
        log('cancel requested', (await tasks.getTask(task.task_id)).phase)
      } catch (e) {
        log('cancel error', safe(e))
      }
    }
    if (!id) id = (await client.listScheduledTasks({ name })).find((row) => row.name === name)?.schedule_id
    if (id) log('archive', (await client.archiveScheduledTask(id)).status)
  }
}

export async function workflowDV(session?: string, probe = false) {
  report.length = 0
  try {
    await main(session, probe)
  } catch (e) {
    log('error', safe(e))
    process.exitCode = 1
  } finally {
    await mkdir('.local', { recursive: true, mode: 0o700 })
    const output = probe ? '.local/workflow-probe.log' : '.local/workflow-dv.log'
    await writeFile(output, report.join('\n') + '\n', { mode: 0o600 })
    console.log('Workflow 验证记录', output)
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await workflowDV(undefined, process.argv.includes('--probe'))
}
