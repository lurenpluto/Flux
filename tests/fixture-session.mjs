import { sign } from 'node:crypto'

const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
export function fixtureSession(privateKey, app, sub, fixture = false, principal = 'user') {
  const claims = {
    sub,
    iss: 'verify-hub',
    exp: Math.floor(Date.now() / 1000) + 900,
    ...(fixture
      ? { appid: 'control-panel', target_kind: 'system' }
      : { appid: app, app_instance_id: app + '@' + sub, app_owner_user_id: sub, target_kind: 'app' }),
    principal_kind: principal,
    token_use: 'session',
    sudo: false,
  }
  const data = principal === 'assertion' ? { sub, iss: 'test-node', appid: app, exp: claims.exp } : claims
  const input = encode({ alg: 'EdDSA', typ: 'JWT' }) + '.' + encode(data)
  return input + '.' + sign(null, Buffer.from(input), privateKey).toString('base64url')
}
