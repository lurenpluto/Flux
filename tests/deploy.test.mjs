import test from 'node:test'
import assert from 'node:assert/strict'
import { checkRuntime, install, verify } from '../scripts/deploy-ood.mjs'
const did = 'did:bns:flux.lurenpluto'
const owner = 'lurenpluto'
const instance = 'flux.lurenpluto.bns.did@lurenpluto'
const pkg = { path: 'a.pikg', version: '0.1.0', objectId: 'doc', hash: 'sha256:' + 'a'.repeat(64) }
function fixture(kind = 'FRESH_INSTALL') {
  const commands = []
  const plan = {
    app: { did, version: pkg.version, object_id: pkg.objectId },
    app_instance_id: instance,
    owner_user_id: owner,
    plan_use: kind,
  }
  const source = { pikg_digest: pkg.hash }
  const identity = { principal: owner, appid: 'control-panel' }
  function call(args) {
    commands.push([...args])
    if (args[0] === 'auth') return identity
    if (args[1] === 'fetch') return {}
    if (args.includes('--dry-run')) {
      if (kind === 'FRESH_INSTALL' && !args.includes('--plan')) {
        throw Object.assign(Error(), { code: 'PLAN_REQUIRED' })
      }
      return { plan, source }
    }
    return { action: 'submitted' }
  }
  return { identity, commands, plan, source, call }
}
test('首次安装按顺序取计划和预检，升级不重新申请权限，已安装不重复提交', async () => {
  for (const kind of ['FRESH_INSTALL', 'UPGRADE', 'SATISFIED']) {
    const { call, commands } = fixture(kind)
    await install(call, pkg, 'plan')
    const commits = commands.filter((a) => a[1] === 'install' && !a.includes('--dry-run'))
    assert.equal(commits.length, Number(kind !== 'SATISFIED'))
    assert.equal(commands.some((a) => a[1] === 'fetch'), kind === 'FRESH_INSTALL')
    if (kind === 'FRESH_INSTALL') assert.deepEqual(commits[0].slice(-2), ['--plan', 'plan'])
  }
})
test('身份、内容、目标和权限异常时不提交安装', async () => {
  for (
    const modify of [
      (v) => v.identity.principal = 'other',
      (v) => v.plan.app.did = 'other',
      (v) => v.source.pikg_digest = 'x',
      (v) => v.plan.install_params = { permissions: ['extra'] },
      (v) => v.plan.app_instance_id = 'other',
    ]
  ) {
    const f = fixture()
    modify(f)
    await assert.rejects(install(f.call, pkg, 'plan'))
    assert.equal(f.commands.filter((a) => a[1] === 'install' && !a.includes('--dry-run')).length, 0)
  }
})
test('验证目标及摘要就绪后才探测应用', async () => {
  let i = 0
  const status = { app_instance_id: instance, app_did: did, desired_deployment: { pikg_digest: pkg.hash } }
  assert.equal(
    await verify(
      () => ({ ...status, app_version: i++ ? pkg.version : '0.0.1' }),
      pkg,
      () => 'ready',
      async () => {},
    ),
    'ready',
  )
  assert.equal(i, 2)
  await assert.rejects(verify(() => ({ ...status, app_instance_id: 'other' }), pkg), /实例/)
})

test('升级允许可选的通知写入，拒绝附加权限，页面能打开也要核对脚本与后台状态', async () => {
  const perm = { scope_path: 'msg-center/notify', actions: ['write'], required: false, exp: null }
  const f = fixture('UPGRADE')
  f.plan.install_params = { permissions: [perm] }
  await install(f.call, pkg, 'plan')
  for (const patch of [{ required: true }, { actions: ['read', 'write'] }, { scope_path: 'msg-center' }]) {
    f.plan.install_params.permissions = [{ ...perm, ...patch }]
    await assert.rejects(install(f.call, pkg, 'plan'))
  }
  const info = { scheduler: 'ready', version: '0.6.0' }
  checkRuntime(info, info.version)
  assert.throws(() => checkRuntime(info, '0.3.2'), /版本/)
  assert.throws(() => checkRuntime({ ...info, scheduler: 'unavailable' }, info.version), /数据桶/)
  assert.throws(() => checkRuntime({ ...info, scheduler: 'checking' }, info.version), /检查/)
})
