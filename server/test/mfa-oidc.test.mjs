import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { createApp, totpCode, verifyTotp, pgPlaceholders } from '../server.mjs'

test('TOTP RFC 6238 vector + pg placeholders', () => {
  // secret "12345678901234567890" base32, T=59s -> 94287082 (8 digits) -> 287082
  assert.equal(totpCode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59000), '287082')
  assert.ok(verifyTotp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', '287082', 59000))
  assert.ok(!verifyTotp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', '000000', 59000))
  assert.equal(pgPlaceholders('SELECT ? , ?'), 'SELECT $1 , $2')
})

// --- OIDC mock provider ---------------------------------------------------
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test1', alg: 'RS256', use: 'sig' }
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
let lastNonce = null
function idToken(email) {
  const h = b64({ alg: 'RS256', kid: 'test1', typ: 'JWT' })
  const p = b64({
    iss: 'https://idp.test', aud: 'vigia-client', sub: 'sub-1', email,
    email_verified: true, name: 'SSO User', nonce: lastNonce,
    exp: Math.floor(Date.now() / 1000) + 600,
  })
  const sig = sign('RSA-SHA256', Buffer.from(`${h}.${p}`), privateKey).toString('base64url')
  return `${h}.${p}.${sig}`
}
const fetchImpl = async (url) => {
  url = String(url)
  if (url.endsWith('/.well-known/openid-configuration'))
    return Response.json({
      authorization_endpoint: 'https://idp.test/authorize',
      token_endpoint: 'https://idp.test/token',
      jwks_uri: 'https://idp.test/jwks',
    })
  if (url === 'https://idp.test/token')
    return Response.json({ id_token: idToken('sso@company.com') })
  if (url === 'https://idp.test/jwks') return Response.json({ keys: [jwk] })
  throw new Error('unexpected fetch ' + url)
}

let base, server, token
async function call(path, { method = 'GET', token: t, body, redirect, cookie } = {}) {
  const res = await fetch(base + path, {
    method, redirect,
    headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}), ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch {}
  return { status: res.status, headers: res.headers, json }
}

before(async () => {
  ;({ server } = createApp({
    dbPath: ':memory:', fetchImpl,
    oidc: {
      issuer: 'https://idp.test', clientId: 'vigia-client', clientSecret: 'x',
      redirectUri: 'http://localhost/api/auth/oidc/callback',
      defaultRole: 'HR', allowedDomain: 'company.com', appUrl: '/',
    },
  }))
  await new Promise((r) => server.listen(0, r))
  base = `http://127.0.0.1:${server.address().port}`
  await call('/api/auth/bootstrap', { method: 'POST', body: { email: 'a@company.com', password: 'long-password-1' } })
  token = (await call('/api/auth/login', { method: 'POST', body: { email: 'a@company.com', password: 'long-password-1' } })).json.token
})
after(() => server.close())

test('MFA enroll/confirm, login requires TOTP, disable', async () => {
  const enr = await call('/api/auth/mfa/enroll', { method: 'POST', token })
  assert.equal(enr.status, 200)
  assert.match(enr.json.otpauth, /^otpauth:\/\/totp\/VIGIA:/)
  const bad = await call('/api/auth/mfa/confirm', { method: 'POST', token, body: { code: '000000' } })
  assert.equal(bad.status, 400)
  const ok = await call('/api/auth/mfa/confirm', { method: 'POST', token, body: { code: totpCode(enr.json.secret) } })
  assert.equal(ok.status, 200)
  const noCode = await call('/api/auth/login', { method: 'POST', body: { email: 'a@company.com', password: 'long-password-1' } })
  assert.equal(noCode.status, 401)
  assert.equal(noCode.json.error, 'mfa_required')
  const withCode = await call('/api/auth/login', {
    method: 'POST',
    body: { email: 'a@company.com', password: 'long-password-1', totp: totpCode(enr.json.secret) },
  })
  assert.equal(withCode.status, 200)
  const dis = await call('/api/auth/mfa/disable', { method: 'POST', token: withCode.json.token, body: { code: totpCode(enr.json.secret) } })
  assert.equal(dis.status, 200)
})

test('OIDC login redirect + callback provisions user + session', async () => {
  const login = await call('/api/auth/oidc/login', { redirect: 'manual' })
  assert.equal(login.status, 302)
  const u = new URL(login.headers.get('location'))
  assert.equal(u.origin + u.pathname, 'https://idp.test/authorize')
  lastNonce = u.searchParams.get('nonce')
  const started = login.headers.get('set-cookie').split(';')[0]
  const cb = await call(`/api/auth/oidc/callback?code=abc&state=${u.searchParams.get('state')}`, { redirect: 'manual', cookie: started })
  assert.equal(cb.status, 302)
  assert.match(cb.headers.get('set-cookie'), /vigia_session=/)
  const cookie = cb.headers.get('set-cookie').split(';')[0]
  const me = await fetch(base + '/api/auth/me', { headers: { cookie } })
  const meJson = await me.json()
  assert.equal(meJson.user.email, 'sso@company.com')
  assert.equal(meJson.user.role, 'HR')
  // state replay rejected
  const replay = await call(`/api/auth/oidc/callback?code=abc&state=${u.searchParams.get('state')}`, { redirect: 'manual', cookie: started })
  assert.equal(replay.status, 400)
})
