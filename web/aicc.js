import { apiType, groupsFor, initial, modelsFor, routeOptions, sameGroup, planStages as stages } from './preferences.js'
import { recipeFormat } from './recipe.js'
import { imageUsage, tokens } from './usage.js'
import { noVideoModels, supportsVideo } from './video.js'

const phases = {
  submitted: '已提交给 AICC',
  queued: '等待调度',
  running: '模型处理中',
  succeeded: '正在接收结果',
  failed: '接收失败回执',
  cancelled: '任务已取消',
  Promised: '等待调度',
  Accepted: '任务已接收',
  Running: '模型处理中',
  Waiting: '等待服务响应',
  Paused: '任务已暂停',
  Terminal: '正在接收结果',
}
const states = {
  submitted: '已提交给 AICC',
  same_model_retry: 'AICC 已开始重试，等待模型返回',
  running: '模型处理中',
  provider_task_started: '模型服务已接收',
  provider_progress: '模型处理中',
  delta: '正在接收输出',
}

export function taskUpdate(record) {
  const info = record.phase === 'Terminal' ? undefined : record.progress?.progress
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
    ...(response.usage ? { usage: tokens(response.usage) } : {}),
  }
}

export function modelError(error) {
  const nested = error?.detail ?? error
  const details = nested?.details ?? error?.details
  const info = {}
  const safeId = (value) => typeof value === 'string' && /^[a-z0-9_.:-]{1,100}$/i.test(value) &&
    !/^(?:eyJ|sk-|ghp_|github_pat_)/i.test(value)
  const code = error?.code ?? nested?.code
  if (safeId(code)) info.code = code
  if (safeId(details?.request_id)) info.requestId = details.request_id
  if (Number.isInteger(details?.http_status) && details.http_status >= 100 && details.http_status <= 599) {
    info.http = details.http_status
  }
  if (typeof nested?.retriable === 'boolean') info.retriable = nested.retriable
  const raw = error?.message ?? nested?.message
  if (typeof raw === 'string') {
    const sensitive = /\b(?:request[_ -]?body|payload|messages?|prompt|content|headers?|authorization|cookie|credential|password|secret|api[-_ ]?key|(?:access|session|refresh)?[_ -]?token|bearer|data:image)\b\s*[:= "'\t]/i
    const message = raw.split(/[\r\n{\[]/, 1)[0].split(sensitive, 1)[0]
      .replace(/\b(?:[a-z]+:\/\/|www\.|sk-|ghp_|github_pat_|eyJ)\S+|[a-z0-9_/+=-]{40,}|[\w.+-]+@[\w.-]+\.[a-z]+/gi, '[已隐藏]')
      .replace(/\s+/g, ' ').trim().slice(0, 360)
    if (message) info.message = message
  }
  return info
}

export const modelTimeout = (info) => /time[d ]*out|超时/i.test(info?.message || '')

export function diagnosticText(info) {
  if (!info) return ''
  return [
    info.message,
    info.code,
    info.http ? 'HTTP ' + info.http : '',
    info.retriable === true ? '服务标记为可重试' : info.retriable === false ? '服务标记为不可重试' : '',
    info.requestId ? '请求 ID ' + info.requestId : '',
  ].filter(Boolean).join(' · ')
}

function failed(label, error, fallback) {
  const diagnostic = modelError(error)
  return Object.assign(Error(label + '（' + (diagnostic.code || fallback) + '）'), { terminal: true, diagnostic })
}

function textResult(response, report) {
  report({ ...detail(response), phase: '检查输出' })
  if (response.status !== 'succeeded') {
    throw failed('AICC 未完成请求', response.error, response.status)
  }
  const text = response.message?.content?.filter((part) => part.type === 'text').map((part) => part.text)
    .join('').trim()
  if (!text) throw Object.assign(Error('模型未返回可用文本，请查看任务详情。'), { terminal: true })
  return text
}

export function aicc(os, app, user, check) {
  const usage = imageUsage(os, app, user, check, timed)
  async function lookup(request) {
    const client = os.getAiccClient()
    if (!request || !client.lookupInference) return
    await check()
    const status = await timed(client.lookupInference(request), 2500)
    await check()
    if (status.state !== 'not_found' && status.task_id) return status
  }
  async function receipt(response, request, report) {
    const data = detail(response)
    if (data.usage?.total_tokens == null && request && os.getAiccClient().lookupInference) {
      report({ ...data, phase: '核对 AICC 用量' })
      try {
        const status = await lookup(request)
        if (status && (!data.taskId || data.taskId === status.task_id)) {
          data.taskId = status.task_id
          if (status.usage_status === 'reported') data.usage = tokens({ ...status.usage, ...data.usage })
        }
      } catch (e) {
        if (e.halt) throw e
        report({ usageUnavailable: true })
      }
    }
    return data
  }
  async function readTask(id) {
    await check()
    const record = await timed(os.getTaskManagerClient().getTask(id), 10000)
    await check()
    if (
      record.task_id !== id || record.schema_id !== 'aicc.compute/v1' ||
      ![app, 'app:' + app + '@' + user].includes(record.creator?.app_id) || record.creator?.user_id !== user
    ) throw Error('任务与当前 Flux 账号不匹配')
    return record
  }
  async function taskOutput(id, report, timeout) {
    const end = Date.now() + timeout
    while (Date.now() < end) {
      const record = await readTask(id)
      report(taskUpdate(record))
      if (record.phase === 'Terminal') {
        if (record.outcome !== 'Succeeded') {
          throw failed('任务未完成', record.error, record.outcome)
        }
        return record.result?.result?.output ?? record.result?.output
      }
      await new Promise((resolve) => setTimeout(resolve, 1600))
    }
    throw Error('任务仍在运行，可继续查看，无需再次提交。')
  }
  async function resume(id, report, request) {
    const result = await taskOutput(id, report, 180000)
    const response = { ...result?.value, usage: result?.usage ?? result?.value?.usage, status: 'succeeded', task_id: id }
    const data = await receipt(response, request, report)
    return textResult({ ...response, usage: data.usage }, report)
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
  async function prepare(stage, choice, report = () => {}, preview = false, need) {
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
        if (need) supportsVideo(selected.video, need)
        return { routing, selected: selected.id, stream: selected.stream, jsonSchema: selected.jsonSchema }
      }
      const item = list.find((item) => sameGroup(item.group, choice.group))
      if (!item) throw Error('策略组已变更或删除，请在 AI 设置中刷新并重新选择')
      expected = item.configured
    }
    await check()
    if (need) routing.requirements.video = need
    const required = stage === 'search' || preview || choice.mode === 'group' || !!routing.policy
    let route
    try {
      route = await timed(
        os.getAiccClient().routeResolve({
          api_type: apiType(stage),
          ...routing,
        }),
        required ? 10000 : 1500,
      )
      if (!route?.selected_exact_model) throw Error()
    } catch (e) {
      if (stage === 'video') {
        if (e.halt) throw e
        const reason = [e.code, e.message, e.data?.code, e.data?.message].join(' ')
        if (/no connected model serves video\.generate/i.test(reason)) {
          throw Error('AI 中心的「视频生成」用途尚未接入模型。请接入视频 Provider，或在视频设置中指定可用模型。')
        }
        if (/permission_denied|not_permitted|forbidden|unauthorized/i.test(reason)) {
          throw Error('当前账号无法使用视频模型，请检查 BuckyOS 登录状态和 AI 中心权限。')
        }
        if (/no_candidate_model|unsupported|no matching|capability|no eligible/i.test(reason)) {
          const list = await catalog('video', 'model').catch((error) => {
            if (error.halt) throw error
          })
          if (list && !list.length) throw Error(noVideoModels)
          const variants = list?.flatMap((item) => item.variants)
          if (need && variants?.every((v) => {
            try {
              supportsVideo(v.video, need)
              return false
            } catch {
              return true
            }
          })) throw Error('已接入视频模型，但没有模型满足本次分镜与输出要求。请查看可用模型的参考图、时长和画幅限制。')
          throw Error('视频用途或当前策略没有匹配的模型。请在视频设置中检查路由，或指定模型。')
        }
        throw Error('视频路由预检失败，暂时无法确认模型可用性。请检查 AI 中心连接后重试，尚未提交生成任务。')
      }
      if (stage === 'search') throw Error('联网寻诗需要 AI 中心的联网搜索能力，请检查研究用途或改用诗词库')
      if (required) throw Error('路由预检失败，请检查 AI 中心的模型权限、用途和策略后重试')
      report({ routeUnavailable: true })
    }
    await check()
    if (expected && route?.selected_exact_model !== expected) {
      throw Error('预检模型与策略组指定模型不符，已停止调用，请检查 AI 中心')
    }
    const enabled = (feature) =>
      route?.enabled_capabilities?.includes(feature) && !route.disabled_capabilities?.includes(feature)
    if (stage === 'search' && !enabled('web_search')) throw Error('当前 AI 路由未启用联网搜索，已停止选诗')
    return {
      routing,
      selected: route?.selected_exact_model,
      provider: route?.provider_instance_name,
      stream: enabled('streaming'),
      jsonSchema: enabled('json_schema'),
    }
  }
  async function findTask(key) {
    await check()
    const page = await timed(
      os.getTaskManagerClient().listTasks({
        creator_user_id: user,
        idempotency_key: key,
        schema_id: 'aicc.compute/v1',
        limit: 1,
      }),
      12000,
    )
    await check()
    return page.tasks?.[0]?.task_id
  }
  function track(request, report) {
    const key = request.idempotency_key
    let timer, finished = false, taskId
    let live = !!os.getAiccClient().lookupInference
    let tasks = !!os.getTaskManagerClient
    async function observe() {
      if (finished) return
      let update
      if (live) {
        try {
          const status = await lookup(request)
          if (finished) return
          if (status) {
            taskId = status.task_id
            update = {
              taskId,
              ...(phases[status.state] ? { phase: phases[status.state] } : {}),
              ...(status.usage_status === 'reported' ? { usage: tokens(status.usage) } : {}),
            }
            if (['succeeded', 'failed', 'cancelled'].includes(status.state)) return report(update)
          }
        } catch (e) {
          if (finished || e.halt) return
          live = false
        }
      }
      if (tasks && (!live || request.method.includes('chat'))) {
        try {
          taskId ??= await findTask(key)
          if (taskId && !finished) {
            const record = await readTask(taskId)
            if (finished) return
            if (record.idempotency_key === key) {
              update = { ...update, ...taskUpdate(record) }
              if (record.phase === 'Terminal') return report(update)
            } else tasks = false
          }
        } catch (e) {
          if (finished || e.halt) return
          tasks = false
        }
      }
      if (finished) return
      if (update) report(update)
      if (live || tasks) timer = setTimeout(observe, 2000)
      else report({ trackingUnavailable: true })
    }
    if (live || tasks) timer = setTimeout(observe, 1200)
    return () => {
      finished = true
      clearTimeout(timer)
    }
  }
  async function invoke(content, report, stage, choice = initial(), signal, key = crypto.randomUUID(), format) {
    signal?.throwIfAborted()
    const { routing, selected, provider, stream: canStream, jsonSchema } = await prepare(stage, choice, report)
    const client = os.getAiccClient()
    const stream = !!os.getTaskManagerClient && canStream
    const structured = jsonSchema && (stage === 'vision' || stage === 'idea' || stage === 'pick' && !!format)
    const request = {
      ...routing,
      ...(structured && routing.requirements ? { requirements: { ...routing.requirements, json_schema: true } } : {}),
      execution_mode: stream ? 'stream' : 'immediate',
      idempotency_key: key,
      messages: [{ role: 'user', content }],
      max_output_tokens: 3600,
      ...(structured ? { response_format: format ?? recipeFormat() } : {}),
    }
    await check()
    signal?.throwIfAborted()
    report({
      phase: '等待模型响应',
      selected,
      provider,
    })
    const query = { method: choice.mode === 'model' ? 'chat.completions.create' : 'helper.llm_chat', idempotency_key: key }
    report({ query, structured })
    const stopTracking = track(query, report)
    let response
    try {
      response = await timed(
        choice.mode === 'model' ? client.chatCompletionsCreate(request) : client.helperLlmChat(request),
        180000,
      )
    } finally {
      stopTracking()
    }
    await check()
    if (response.status === 'running' && response.task_id) {
      report({ ...detail(response), phase: '跟踪后台任务' })
      return resume(response.task_id, report, query)
    }
    const data = await receipt(response, query, report)
    return textResult({ ...response, task_id: data.taskId, usage: data.usage }, report)
  }
  function outputAddress(output, id) {
    return output?.artifacts?.find((a) => a.resource?.obj_id === id)?.metadata?.bucket_ref ??
      output?.extra?.materialized_artifacts?.find((a) => a.obj_id === id)?.bucket_ref
  }
  async function pictureAddress(taskId, id) {
    const record = await readTask(taskId)
    const output = record.result?.result?.output ?? record.result?.output
    return outputAddress(output, id) ?? outputAddress(output?.value, id)
  }
  async function render(item, choice, input, report, checkpoint) {
    if (item.sent && item.output) {
      await check()
      return item.output
    }
    const video = input.video
    const stage = video ? 'video' : input.ref || input.remix ? 'remix' : 'render'
    const query = {
      method: video ? choice.mode === 'model' ? 'video.generate' : 'helper.video_generate'
        : stage === 'remix' ? 'image.img2img' : choice.mode === 'model' ? 'images.generate' : 'helper.text_to_image',
      idempotency_key: item.key,
    }
    async function account(response) {
      const data = await receipt(response, query, report)
      const picture = { id: item.id, taskId: data.taskId || item.taskId }
      usage.remember(picture, data.usage)
      report({ ...data, phase: '已收到模型回执' })
      return data
    }
    let response, issue = '', info = {}
    if (!item.sent) {
      const { routing, selected, provider } = await prepare(stage, choice, report, stage === 'remix' || !!video, input.need)
      const params = {
        prompt: item.prompt,
        ...(input.negative ? { negative_prompt: input.negative } : {}),
        aspect_ratio: input.aspect,
        execution_mode: 'immediate',
        idempotency_key: item.key,
      }
      const client = os.getAiccClient()
      const request = video
        ? { ...video, ...routing, execution_mode: 'immediate', idempotency_key: item.key }
        : stage === 'remix'
        ? { ...params, exact_model: selected, images: [input.ref] }
        : { ...params, ...routing, n: 1 }
      await check()
      await checkpoint({ sent: true, selected: selected || null })
      report({ phase: video ? '正在生成视频' : '正在生成图片', selected, provider })
      await check()
      const stopTracking = track(query, report)
      try {
        response = await timed(
          video
            ? choice.mode === 'model' ? client.videoGenerate(request) : client.helperVideoGenerate(request)
            : stage === 'remix'
            ? client.imageToImage(request)
            : choice.mode === 'model'
            ? client.imagesGenerate(request)
            : client.helperTextToImage(request),
          video ? 1200000 : 600000,
        )
      } catch (e) {
        if (e?.halt) throw e
        if (video && e.code === 'http_error' && [400, 403, 413].includes(e.data?.status)) {
          throw Object.assign(Error('AICC 拒绝视频请求（HTTP ' + e.data.status + '），请检查模型及素材权限和大小'), { terminal: true })
        }
        const code = e.code === 'http_error' ? e.data?.status : e.code
        issue = /^[a-z0-9_.-]{1,70}$/i.test(String(code || ''))
          ? 'AICC 请求异常（' + code + '）。'
          : '未收到 AICC 回执。'
        report({ phase: '正在核对任务中心' })
      } finally {
        stopTracking()
      }
      await check()
      if (response) {
        const data = response.status === 'running' ? detail(response) : await account(response)
        info = { taskId: data.taskId || null, actual: data.actual || null }
        if (video || response.status !== 'succeeded') await checkpoint(info)
        if (response.status === 'failed') {
          throw failed('生成失败', response.error, 'AICC')
        }
      }
    }
    if (!response || response.status === 'running') {
      if (!item.taskId) {
        const status = await lookup(query).catch((e) => {
          if (e.halt) throw e
        })
        const id = status?.task_id ?? await findTask(item.key)
        if (!id || (await readTask(id)).idempotency_key !== item.key) {
          throw Error(issue + '尚未确认任务状态，请稍后取回，或先检查任务中心。')
        }
        await checkpoint({ taskId: id })
      }
      const output = await taskOutput(item.taskId, report, video ? 1200000 : 600000).catch((e) => {
        if (e.code === 'task_not_found' || /task_not_found/.test(e.message)) {
          if (video) throw Error('任务中心无法读取视频任务。请核对 Flux 的应用身份，保留任务 ID 稍后取回。')
          throw Error('任务中心无法读取此任务。若已有图片回执，可导入回执找回原图。')
        }
        throw e
      })
      if (!output) throw Error('任务结果暂时不可用，请稍后取回。')
      response = {
        ...output.value, task_id: item.taskId, status: 'succeeded',
        artifacts: output.artifacts ?? output.value?.artifacts,
        usage: output.usage ?? output.value?.usage,
        cost: output.cost ?? output.value?.cost,
      }
      const data = await account(response)
      if (data.actual) info.actual = data.actual
    }
    if (response.status !== 'succeeded') throw Error('AICC 未返回有效的生成状态')
    const artifacts = response.artifacts || []
    const resource = video
      ? response.videos?.[0]?.resource ?? artifacts.find((a) => a.mime?.startsWith('video/') || a.name === 'video')?.resource
      : response.images?.[0] ?? response.image ??
      artifacts.find((a) => a.mime?.startsWith('image/'))?.resource ?? artifacts[0]?.resource
    if (!resource) {
      await checkpoint(info)
      throw Object.assign(Error('模型未返回' + (video ? '视频' : '图片') + '，请检查任务详情。'), { terminal: true })
    }
    await check()
    const result = { resource }
    if (resource.kind === 'named_object') {
      const ref = outputAddress(response, resource.obj_id)
      if (ref) result.ref = ref
      info.output = { resource: { kind: 'named_object', obj_id: resource.obj_id }, ...(ref ? { ref } : {}) }
    } else if (resource.kind === 'url' && resource.url?.startsWith('obj://bucket/')) {
      info.output = { resource: { kind: 'url', url: resource.url } }
    }
    if (video) {
      const metering = usage.read({ id: item.id, taskId: info.taskId || item.taskId })
      if (metering) info.usage = metering
      const cost = response.cost ?? response.usage?.cost
      if (Number.isFinite(cost?.amount) && typeof cost.currency === 'string') {
        info.cost = { amount: cost.amount, currency: cost.currency.slice(0, 32) }
      }
    }
    await checkpoint(info)
    return result
  }
  return {
    invoke,
    resume,
    picture: render,
    video: render,
    pictureAddress,
    async failureDetails(id) {
      const task = await readTask(id)
      if (task.phase !== 'Terminal' || task.outcome === 'Succeeded' || !task.error) return
      const info = modelError(task.error)
      if (Number.isSafeInteger(task.created_at) && Number.isSafeInteger(task.completed_at) &&
        task.created_at > 0 && task.completed_at >= task.created_at) {
        info.elapsedMs = task.completed_at - task.created_at
      }
      if (task.progress?.progress?.status === 'same_model_retry') info.retried = true
      return info
    },
    usage,
    catalog,
    preview: (stage, choice, need) => prepare(stage, choice, undefined, true, need),
  }
}
