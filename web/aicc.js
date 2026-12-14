import { groupsFor, initial, modelsFor, routeOptions, sameGroup, stages } from './preferences.js'

const phases = {
  Promised: '等待调度',
  Accepted: '任务已接收',
  Running: '模型处理中',
  Waiting: '等待服务响应',
  Paused: '任务已暂停',
  Terminal: '正在接收结果',
}
const states = {
  submitted: '已提交给 AICC',
  same_model_retry: 'AICC 正在重试',
  running: '模型处理中',
  provider_task_started: '模型服务已接收',
  provider_progress: '模型处理中',
  delta: '正在接收输出',
}

export function taskUpdate(record) {
  const info = record.progress?.progress
  const value = info?.events?.find((event) => event.kind === 'delta')?.value
  const delta = value?.content ?? value
  const snippet = ['text', 'text_delta'].includes(delta?.type) && typeof delta.text === 'string'
    ? delta.text.trim().slice(-180)
    : ''
  return {
    taskId: record.task_id,
    phase: states[info?.status] ?? phases[record.phase] ?? '等待模型响应',
    ...(snippet ? { snippet } : {}),
  }
}

export async function timed(promise, ms) {
  let timeout
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(Error('等待超时，请先在任务中心确认执行情况，避免重复调用。')), ms)
      }),
    ])
  } finally {
    clearTimeout(timeout)
  }
}

function detail(response) {
  const trace = response.route_trace
  return {
    ...(trace?.final_model ? { actual: trace.final_model, fallback: !!trace.fallback } : {}),
    ...(response.task_id ? { taskId: response.task_id } : {}),
    ...(response.usage ? { usage: response.usage } : {}),
  }
}
function textResult(response, report) {
  report({ ...detail(response), phase: '检查输出' })
  if (response.status !== 'succeeded') {
    throw Object.assign(Error('AICC 未完成请求（' + (response.error?.code || response.status) + '）'), {
      terminal: true,
    })
  }
  const text = response.message?.content?.filter((part) => part.type === 'text').map((part) => part.text)
    .join('').trim()
  if (!text) throw Object.assign(Error('模型未返回可用文本，请查看任务详情。'), { terminal: true })
  return text
}

export function aicc(os, app, user, check) {
  async function readTask(id) {
    await check()
    const record = await timed(os.getTaskManagerClient().getTask(id), 10000)
    await check()
    if (
      record.task_id !== id || record.schema_id !== 'aicc.compute/v1' ||
      record.creator?.app_id !== app || record.creator?.user_id !== user
    ) throw Error('任务与当前 Flux 账号不匹配')
    return record
  }
  async function resume(id, report) {
    const end = Date.now() + 180000
    while (Date.now() < end) {
      const record = await readTask(id)
      report(taskUpdate(record))
      if (record.phase === 'Terminal') {
        if (record.outcome !== 'Succeeded') {
          throw Object.assign(Error('任务未完成（' + (record.error?.code || record.outcome) + '）'), {
            terminal: true,
          })
        }
        const result = record.result?.result?.output ?? record.result?.output
        return textResult(
          { ...result?.value, usage: result?.usage, status: 'succeeded', task_id: id },
          report,
        )
      }
      await new Promise((resolve) => setTimeout(resolve, 1600))
    }
    throw Error('任务仍在运行，可继续查看，无需再次提交。')
  }
  async function catalog(stage, mode) {
    await check()
    const client = os.getAiccClient()
    const data = await timed(
      mode === 'group' ? client.listRoutingGroups() : client.listModels({ view: 'use' }),
      10000,
    )
    await check()
    return mode === 'group' ? groupsFor(data, stage) : modelsFor(data, stage)
  }
  async function prepare(stage, choice, report = () => {}, preview = false) {
    const routing = routeOptions(stage, choice)
    const logical = stages[stage].logical
    const manual = choice.mode === 'model'
    report({ phase: manual ? '核对指定模型' : '查询可用模型', logical })
    let expected
    if (choice.mode !== 'system') {
      const list = await catalog(stage, choice.mode)
      if (manual) {
        const selected = list.flatMap((item) => item.variants).find((v) => v.id === choice.model)
        if (!selected) throw Error('指定模型不可用或不支持此操作，请在 AI 设置中重新选择')
        return { routing, selected: selected.id, stream: selected.stream }
      }
      const item = list.find((item) => sameGroup(item.group, choice.group))
      if (!item) throw Error('策略组已变更或删除，请在 AI 设置中刷新并重新选择')
      expected = item.configured
    }
    await check()
    const required = preview || choice.mode === 'group' || !!routing.policy
    let route
    try {
      route = await timed(
        os.getAiccClient().routeResolve({
          api_type: stage === 'render' ? 'image.txt2img' : 'llm',
          ...routing,
        }),
        required ? 10000 : 1500,
      )
      if (!route?.selected_exact_model) throw Error()
    } catch {
      if (required) throw Error('路由预检失败，请检查 AI 中心的模型权限、用途和策略后重试')
      report({ routeUnavailable: true })
    }
    await check()
    if (expected && route?.selected_exact_model !== expected) {
      throw Error('预检模型与策略组指定模型不符，已停止调用，请检查 AI 中心')
    }
    return {
      routing,
      selected: route?.selected_exact_model,
      provider: route?.provider_instance_name,
      stream: route?.enabled_capabilities?.includes('streaming') &&
        !route.disabled_capabilities?.includes('streaming'),
    }
  }
  async function invoke(content, report, stage, choice = initial()) {
    const { routing, selected, provider, stream: canStream } = await prepare(stage, choice, report)
    const client = os.getAiccClient()
    const key = crypto.randomUUID()
    const stream = !!os.getTaskManagerClient && canStream
    const request = {
      ...routing,
      execution_mode: stream ? 'stream' : 'immediate',
      idempotency_key: key,
      messages: [{ role: 'user', content }],
      max_output_tokens: 3600,
    }
    await check()
    report({
      phase: '等待模型响应',
      selected,
      provider,
    })
    let timer, finished = false, taskId
    async function observe() {
      if (finished) return
      try {
        if (!taskId) {
          await check()
          const page = await os.getTaskManagerClient().listTasks({
            creator_user_id: user,
            creator_app_id: app,
            idempotency_key: key,
            schema_id: 'aicc.compute/v1',
            limit: 1,
          })
          taskId = page.tasks[0]?.task_id
        }
        if (taskId && !finished) {
          const record = await readTask(taskId)
          if (finished || record.idempotency_key !== key) return
          report(taskUpdate(record))
          if (record.phase === 'Terminal') return
        }
        if (!finished) timer = setTimeout(observe, 1800)
      } catch {
        if (!finished) report({ trackingUnavailable: true })
      }
    }
    if (os.getTaskManagerClient) timer = setTimeout(observe, 1200)
    let response
    try {
      response = await timed(
        choice.mode === 'model' ? client.chatCompletionsCreate(request) : client.helperLlmChat(request),
        180000,
      )
    } finally {
      finished = true
      clearTimeout(timer)
    }
    await check()
    if (response.status === 'running' && response.task_id) {
      report({ ...detail(response), phase: '跟踪后台任务' })
      return resume(response.task_id, report)
    }
    return textResult(response, report)
  }
  return { invoke, resume, catalog, preview: (stage, choice) => prepare(stage, choice, undefined, true) }
}
