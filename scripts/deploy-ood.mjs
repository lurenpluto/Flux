import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const exec = promisify(execFile)
const root = fileURLToPath(new URL('../', import.meta.url))
const owner = 'lurenpluto'
const zone = 'lurenpluto.web3.buckyos.ai'
const endpoint = 'http://127.0.0.1:3180'
const did = 'did:bns:flux.' + owner
const appId = 'flux.' + owner + '.bns.did'
const instance = appId + '@' + owner
const cli = '/opt/buckyos/bin/buckyos'
const digest = (data) => 'sha256:' + createHash('sha256').update(data).digest('hex')
const json = async (file) => JSON.parse(await readFile(file, 'utf8'))
const controller = new AbortController()
const { signal } = controller

async function run(args) {
  const result = await exec(cli, args, {
    cwd: root,
    signal,
    maxBuffer: 8 * 1024 * 1024,
    env: {
      ...process.env,
      ...(args[0] === 'pikg' ? { SOURCE_DATE_EPOCH: process.env.SOURCE_DATE_EPOCH || '1797183181' } : {}),
    },
  }).catch((err) => ({ stdout: err.stdout, failed: true }))
  let response
  try {
    response = JSON.parse(result.stdout)
  } catch {
    throw Error(signal.aborted ? '已取消' : '本机 BuckyOS CLI 未返回 JSON')
  }
  if (!response.ok || result.failed) {
    const { message, code, details } = response.error || {}
    throw Object.assign(
      Error(
        (code || 'CLI') + ' ' + (message || '命令失败') +
          (details?.task_id ? ' 任务 ' + details.task_id : ''),
      ),
      { code },
    )
  }
  return response.data
}

export async function authenticate({ fluxUser = false, shareTest = false } = {}) {
  if (!process.stdin.isTTY || !process.stderr.isTTY) {
    throw Error('请在本机交互终端运行 npm run ' + (shareTest ? 'test:share' : fluxUser ? 'test:notify' : 'deploy') + '，密码将隐藏输入')
  }
  const { buckyos, VerifyHubClient } = await import('/opt/buckyos/libexec/buckyos-tool/dist/node.mjs')
  const output = new Writable({
    write(_chunk, _encoding, done) {
      done()
    },
  })
  const prompt = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 })
  prompt.once('SIGINT', () => controller.abort())
  let hash, nonce, desktopHash
  try {
    process.stderr.write('BuckyOS ' + owner + ' 登录密码（输入不显示） ')
    const password = await prompt.question('', { signal })
    if (!password) throw Error('密码不能为空')
    nonce = Date.now()
    hash = buckyos.hashPassword(owner, password, nonce)
    if (shareTest) desktopHash = buckyos.hashPassword(owner, password, nonce + 1)
  } finally {
    prompt.close()
    process.stdin.pause()
    process.stderr.write('\n')
  }
  const rpc = new buckyos.kRPCClient(endpoint + '/kapi/verify-hub', null, nonce, {
    fetcher: (url, init) =>
      fetch(url, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
      }),
  })
  const hub = new VerifyHubClient(rpc)
  if (fluxUser) {
    const result = await hub.loginByPassword({
      username: owner, password: hash, login_nonce: nonce, target: { kind: 'app', app_instance_id: instance },
    })
    if (!result.session_token || result.user_info?.user_id !== owner) throw Error('Flux 会话不匹配')
    if (shareTest) {
      const ui = await hub.loginByPassword({
        username: owner, password: desktopHash, login_nonce: nonce + 1, target: { kind: 'system', service_id: 'control-panel' },
      })
      if (!ui.session_token || ui.user_info?.user_id !== owner) throw Error('Desktop 会话不匹配')
      return { token: result.session_token, desktop: ui.session_token, owner, zone }
    }
    return { token: result.session_token, owner, zone }
  }
  const auth = await hub.sudoByPassword({
    username: owner,
    password: hash,
    login_nonce: nonce,
    expires_in_secs: 600,
    target: { kind: 'system', service_id: 'control-panel' },
  }).catch(() => {
    throw Error('无法取得管理员会话，请检查本机 Zone 与登录信息')
  })
  if (!auth.session_token) throw Error('验证服务没有返回短期会话')
  return auth.session_token
}

const matches = (actual, expected) => actual === expected || actual === expected.slice(7)
function notifyOnly(permissions) {
  return permissions?.length === 1 && permissions[0].scope_path === 'msg-center/notify' &&
    permissions[0].actions?.length === 1 && permissions[0].actions[0] === 'write' &&
    !permissions[0].required && permissions[0].exp == null
}

export async function checkPackage() {
  const manifest = await json(join(root, 'dapp_meta/app.json'))
  const spec = await json(join(root, 'dapp_meta/pikg.json'))
  const { version } = manifest
  if (
    !/^\d+\.\d+\.\d+$/.test(version) || manifest.did !== did || spec.pikg_file !== 'flux-' + version + '.pikg'
  ) throw Error('Flux 包版本或身份不符')
  const path = join(root, 'dapp_dist', spec.pikg_file)
  const bytes = await readFile(path)
  const hash = digest(bytes)
  const info = await run(['pikg', 'info', path])
  const doc = info.app_doc
  if (
    !info.valid || !matches(info.pikg_digest, hash) || info.app?.did !== did || info.app.app_id !== appId ||
    info.app.version !== version || info.app.owner !== 'did:bns:' + owner || !info.app.app_doc_object_id ||
    info.app.app_type !== 'dapp' || doc?.selector_type !== 'single' || !notifyOnly(doc.permissions) ||
    doc.service_config_tips?.service_endpoints?.www?.inner_port !== 3000 ||
    info.subpackages?.length !== 1 || info.subpackages[0].key !== 'script' ||
    doc.service_config_tips?.buckets?.series?.data_policy !== 'app_data' ||
    doc.service_config_tips.buckets.objects?.kind !== 'object' ||
    doc.service_config_tips.buckets.assets?.kind !== 'data' ||
    ['assets', 'objects'].some((name) => doc.service_config_tips.buckets[name].data_policy !== 'documents')
  ) throw Error('包校验失败，已停止安装')
  console.log(
    'Flux',
    version,
    info.signature_validation === 'not-present' ? '未签名开发包' : info.signature_validation,
    hash,
  )
  return { bytes, hash, version, objectId: info.app.app_doc_object_id }
}

export async function install(call, candidate, planPath) {
  const auth = await call(['auth', 'whoami'])
  if (auth.principal !== owner || auth.appid !== 'control-panel') throw Error('登录身份与目标不符')
  const args = ['app', 'install', candidate.path]
  let check, fresh = false
  try {
    check = await call([...args, '--dry-run'])
  } catch (e) {
    if (e.code !== 'PLAN_REQUIRED') throw e
    await call(['app', 'fetch', candidate.path, '--owner', owner, '--plan', planPath])
    fresh = true
    args.push('--plan', planPath)
    check = await call([...args, '--dry-run'])
  }
  const { plan, source } = check
  if (
    plan?.app?.did !== did || plan.app_instance_id !== instance || plan.owner_user_id !== owner ||
    plan.app.version !== candidate.version || plan.app.object_id !== candidate.objectId ||
    !matches(source?.pikg_digest, candidate.hash) ||
    (plan.install_params?.permissions?.length && !notifyOnly(plan.install_params.permissions)) ||
    !(fresh ? ['FRESH_INSTALL'] : ['UPGRADE', 'SATISFIED']).includes(plan.plan_use)
  ) throw Error('安装计划与已校验的 Flux 包不一致，已停止')
  console.log('预检通过', instance, plan.plan_use)
  if (plan.plan_use !== 'SATISFIED') {
    const result = await call(args)
    console.log('提交完成', result.action, result.task_id || '')
  }
}

export function checkRuntime(data, version) {
  if (data?.version !== version) throw Error('脚本服务未切换至目标版本')
  if (data.scheduler !== 'ready') {
    throw Error(data.scheduler === 'unavailable' ? '后台读取 OOD 失败，请检查应用身份和数据桶权限' : '后台尚在检查创作计划')
  }
}

export async function probe() {
  const { version } = await json(join(root, 'dapp_meta/app.json'))
  const info = await json('/opt/buckyos/etc/node_gateway_info.json')
  const route = Object.entries(info.app_info).find(([, v]) => v.app_instance_id === instance && !v.service_id)
    ?.[0]
  if (!route || !/^[a-z0-9-]+$/.test(route)) throw Error('本机网关尚未登记 Flux 的页面')
  const host = route + '.' + zone
  const origin = 'https://' + host + '/'
  for (
    const [file, marker] of [
      ['', 'Flux · 灵感画室'],
      ['app.js', 'showPicture'],
      ['dialogs.js', 'decision-title'],
      ['runtime.json', 'scheduler'],
      ['daily.js', 'flux.run.v4'],
      ['serial.js', 'chapterInstruction'],
      ['daily-ui.js', 'captionNotes'],
      ['links.js', '/app/'],
      ['daily-review.js', 'dl-watch'],
      ['daily.css', 'dl-plan'],
      ['aicc.js', 'lookupInference'],
      ['recipe.js', 'recipeFormat'],
      ['view.js', 'trace-copy'],
      ['usage.js', 'queryUsage'],
      ['settings.js', 'openSettings'],
      ['paint.js', 'paint-start'],
      ['batch.js', 'prepareFrame'],
      ['story.js', 'storyBrief'],
      ['video.js', 'videoPlan'],
      ['film.js', 'filmStudio'],
      ['director-ui.js', 'openDirector'],
      ['director.js', 'directorOperations'],
      ['workspace.js', 'asset.import_object'],
      ['director.css', 'dr-screen'],
      ['share.js', 'openShare'],
      ['system-share.js', 'sysdlg/share'],
      ['station.js', 'drafts.save'],
      ['sdk/app-frame.mjs', 'shareContent'],
      ['caption.js', 'captionPlan'],
      ['caption-ui.js', 'captionWriter'],
      ['station.js', 'publish.create'],
      ['media.js', 'flux.receipts.v1'],
      ['preferences.js', 'image.txt2img'],
      ['objects.js', 'archiveMedia'],
      ['objects.js', 'media/v1/'],
      ['library.js', 'reconcile'],
      ['sdk/browser.mjs', 'createSDKModule'],
    ]
  ) {
    const { stdout } = await exec('/usr/bin/curl', [
      '-q',
      '--fail',
      '--silent',
      '--show-error',
      '--noproxy',
      '*',
      '--max-time',
      '6',
      '--resolve',
      host + ':443:127.0.0.1',
      origin + file,
    ], { signal })
    if (!stdout.includes(marker)) throw Error('页面或脚本尚未就绪 ' + file)
    if (file === 'runtime.json') checkRuntime(JSON.parse(stdout), version)
  }
  return origin
}

export async function verify(call, candidate, inspect = probe, pause = delay) {
  let reason = '版本尚未生效'
  for (let i = 0; i < 24; i++) {
    if (i) await pause(4000, undefined, { signal })
    const status = await call(['app', 'status', did])
    if (status.app_instance_id !== instance || status.app_did !== did) throw Error('运行实例不符')
    if (
      status.app_version !== candidate.version ||
      !matches(status.desired_deployment?.pikg_digest, candidate.hash)
    ) continue
    if (['start_failed', 'deploy_failed'].includes(status.deployment?.state)) {
      throw Error('部署失败 ' + status.deployment.state)
    }
    try {
      return await inspect()
    } catch (e) {
      reason = e.message
    }
  }
  throw Error('安装已提交，尚未确认就绪。' + reason + '。稍后可运行 npm run probe')
}

async function main(flags) {
  if (flags.length === 1 && flags[0] === '--probe') return console.log('Flux 已就绪', await probe())
  if (flags.some((s) => !['--build', '--check', '--workflow-dv'].includes(s))) {
    throw Error('用法 node scripts/deploy-ood.mjs [--build] [--check] [--workflow-dv] 或 --probe')
  }
  if (flags.includes('--build')) {
    await import('./build.mjs')
    if (!(await run(['pikg', 'doctor', './dapp_meta'])).healthy) throw Error('PIKG 环境检查失败')
    await run(['pikg', 'build', './dapp_meta'])
    await run(['pikg', 'pack', './dapp_dist'])
  }
  const candidate = await checkPackage()
  if (flags.includes('--check')) return
  console.log('目标', zone, '· 升级 Flux 脚本应用，仅声明可选的本人通知权限，默认无创作计划')
  const dv = flags.includes('--workflow-dv')
  if (dv) console.log('安装后将测试一次 Workflow 单次定时任务并归档，目标是只读的 get_capabilities')
  const token = await authenticate()
  const parent = join(root, '.local')
  await mkdir(parent, { recursive: true, mode: 0o700 })
  const dir = await mkdtemp(join(parent, 'flux-'))
  try {
    const file = join(dir, 'session')
    const path = join(dir, 'flux-' + candidate.version + '.pikg')
    await writeFile(file, token, { flag: 'wx', mode: 0o600 })
    await writeFile(path, candidate.bytes, { flag: 'wx', mode: 0o600 })
    const call = (args) =>
      run([
        '--zone',
        zone,
        '--endpoint',
        endpoint,
        '--session-token-file',
        file,
        '--yes',
        '--non-interactive',
        '--timeout',
        '8m',
        ...args,
      ])
    await install(call, { ...candidate, path }, join(dir, 'plan.json'))
    console.log('Flux 已就绪', await verify(call, candidate))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  if (dv) {
    const { workflowDV } = await import('./workflow-dv.ts')
    await workflowDV(token)
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  for (const event of ['SIGINT', 'SIGTERM']) process.once(event, () => controller.abort())
  main(process.argv.slice(2)).catch((e) => {
    console.error(String(e.message).replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[REDACTED]'))
    process.exitCode = 1
  })
}
