// One test per bug found in the security review of December 2026.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connect } from 'node:net'
import { request } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateKeyPairSync, sign } from 'node:crypto'
import { createApp, totpCode } from '../server.mjs'
import { parseAmount, answerQuestion, maskRecordsForRole, seedInvoiceRecords } from '../assistant.mjs'
import { DEFAULT_FIELD_RULES, maskValue } from '../../app/src/lib/fields.ts'
import { DEMO_INVOICES, EARLIER_INVOICES } from '../../demo/invoices.mjs'

const password = 'long-password-1'
async function start(t, options = {}) {
  const app = createApp({ dbPath: ':memory:', databaseUrl: '', oidc: null, rateLimit: { windowMs: 60_000, max: 100_000 }, ...options })
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r))
  const port = app.server.address().port
  const close = () => new Promise((r) => { app.server.closeAllConnections(); app.server.close(r) })
  t.after(close)
  const call = async (path, token, body, { method = body ? 'POST' : 'GET', headers = {} } = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, {
      method, redirect: 'manual',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    })
    return { status: r.status, headers: r.headers, json: await r.json().catch(() => null) }
  }
  const login = async (email) => (await call('/api/auth/login', null, { email, password })).json.token
  return { app, port, call, login, close }
}
async function withPeople(t, options) {
  const x = await start(t, options)
  await x.call('/api/auth/bootstrap', null, { email: 'owner@x.test', password })
  x.owner = await x.login('owner@x.test')
  for (const [key, role] of [['admin', 'Admin'], ['acc', 'Accountant'], ['sales', 'Sales'], ['cs', 'Customer Service']]) {
    await x.call('/api/users', x.owner, { email: `${key}@x.test`, role, password })
    x[key] = await x.login(`${key}@x.test`)
  }
  return x
}
const setRule = (x, r) => x.call('/api/rules', x.owner, { action: 'View', enabled: true, ...r }, { method: 'PUT' })
const alertOf = async (x, id) => (await x.call('/api/alerts', x.owner)).json.alerts.find((a) => a.id === id)

test('1. a malformed address is refused and the server stays up', async (t) => {
  const x = await start(t)
  const reply = await new Promise((resolve, reject) => {
    const s = connect(x.port, '127.0.0.1', () => s.write('GET // HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'))
    let text = ''
    s.on('data', (d) => { text += d }).on('end', () => resolve(text)).on('error', reject)
  })
  assert.match(reply, /^HTTP\/1\.1 400/)
  assert.equal((await x.call('/api/health')).status, 200)
})

test('2. text named like a built-in property cannot block the next start', async (t) => {
  const dbPath = join(mkdtempSync(join(tmpdir(), 'vigia-')), 'x.sqlite')
  const x = await withPeople(t, { dbPath })
  for (const data of ['constructor', 'toString', '__proto__'])
    assert.equal((await x.call('/api/events', x.sales, { data })).status, 201)
  const again = createApp({ dbPath, databaseUrl: '', oidc: null })
  await again.ready
  again.store.raw.close()
  x.app.store.raw.close()
})

test('3. a mask hides every alphabet, the length and the punctuation', () => {
  for (const v of ['Клиент не платит', 'Łódź', 'Πελάτης', '客户', '€3,850', 'x'])
    assert.equal(maskValue(v), '••••••••')
})

// --- SSO ------------------------------------------------------------------
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k' }
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
async function sso(t, { allowedDomain = 'x.test' } = {}) {
  let claims = {}, nonce = ''
  const x = await start(t, {
    oidc: { issuer: 'https://idp.test', clientId: 'c', clientSecret: 's', redirectUri: 'http://x/cb', defaultRole: 'Customer Service', allowedDomain, appUrl: '/' },
    fetchImpl: async (url) => {
      if (String(url).endsWith('openid-configuration')) return Response.json({ authorization_endpoint: 'https://idp.test/a', token_endpoint: 'https://idp.test/t', jwks_uri: 'https://idp.test/k' })
      if (String(url).endsWith('/k')) return Response.json({ keys: [jwk] })
      const body = `${b64({ alg: 'RS256', kid: 'k' })}.${b64({ iss: 'https://idp.test', aud: 'c', nonce, exp: Math.floor(Date.now() / 1000) + 600, ...claims })}`
      return Response.json({ id_token: `${body}.${sign('RSA-SHA256', Buffer.from(body), privateKey).toString('base64url')}` })
    },
  })
  await x.call('/api/auth/bootstrap', null, { email: 'owner@x.test', password })
  x.sso = async (c, { sendCookie = true } = {}) => {
    claims = c
    const begin = await x.call('/api/auth/oidc/login')
    const u = new URL(begin.headers.get('location'))
    nonce = u.searchParams.get('nonce')
    const cookie = begin.headers.get('set-cookie')?.split(';')[0] ?? ''
    return x.call(`/api/auth/oidc/callback?code=1&state=${u.searchParams.get('state')}`, null, null, { headers: sendCookie ? { cookie } : {} })
  }
  return x
}

test('4. SSO links an account only by a verified email, then only by the same identity', async (t) => {
  const x = await sso(t)
  assert.equal((await x.sso({ sub: 'evil', email: 'owner@x.test' })).status, 401)
  assert.equal((await x.sso({ sub: 'me', email: 'owner@x.test', email_verified: true, exp: undefined })).status, 401)
  assert.equal((await x.sso({ email: 'owner@x.test', email_verified: true })).status, 401)
  assert.equal((await x.sso({ sub: 'me', email: 'owner@x.test', email_verified: true })).status, 302)
  assert.equal((await x.sso({ sub: 'evil', email: 'owner@x.test', email_verified: true })).status, 403)
  // Once linked, the identity is enough, even when the provider omits the claim.
  assert.equal((await x.sso({ sub: 'me', email: 'owner@x.test' })).status, 302)
})

test('4b. without an allowed domain, SSO creates no account', async (t) => {
  const x = await sso(t, { allowedDomain: null })
  assert.equal((await x.sso({ sub: 'new', email: 'anyone@else.test', email_verified: true })).status, 403)
})

test('16. an SSO callback works only in the browser that started it', async (t) => {
  const x = await sso(t)
  const c = { sub: 'n', email: 'new@x.test', email_verified: true }
  assert.equal((await x.sso(c, { sendCookie: false })).status, 400)
  assert.equal((await x.sso(c)).status, 302)
})

// --- Events, alerts and the record ------------------------------------------
test('5. posted events cannot overwrite, imitate or push out real ones', async (t) => {
  const x = await withPeople(t)
  for (let i = 0; i < 5; i++) await x.call('/api/documents/evaluate', x.cs, { document: 'Payslips' })
  assert.ok(await alertOf(x, 'd1:Customer Service'))
  const real = (await x.call('/api/events', x.owner)).json.events
  await x.call('/api/events', x.sales, real.map((e) => ({ id: e.id, data: 'x', decision: 'allow', source: 'vigia-guard' })))
  for (let i = 0; i < 4; i++)
    await x.call('/api/events', x.sales, Array.from({ length: 500 }, () => ({ data: 'x', timestamp: '9999' })))
  const after = (await x.call('/api/events?limit=5000', x.owner)).json.events
  for (const e of real) assert.deepEqual(after.find((a) => a.id === e.id), e)
  const forged = after.filter((e) => e.data === 'x')
  assert.ok(forged.length)
  for (const e of forged) {
    assert.equal(e.source, 'reported by a user')
    assert.ok(e.timestamp.startsWith('20'))
  }
  assert.ok(await alertOf(x, 'd1:Customer Service'), 'the alert is still there')
  for (const bad of ['-1', 'abc', '0', '1e99'])
    assert.equal((await x.call(`/api/events?limit=${bad}`, x.owner)).status, 200)
})

test('6. long text cannot fill the disk', async (t) => {
  const x = await withPeople(t)
  const long = 'a'.repeat(120_000)
  assert.equal((await x.call('/api/auth/login', null, { email: long, password: 'x' })).status, 401)
  await x.call('/api/events', x.sales, { data: long, detail: long, action: long, agentId: long, decision: long, type: long })
  await x.call('/api/documents/evaluate', x.sales, { document: long, action: long })
  const size = async (p) => JSON.stringify((await x.call(p, x.owner)).json).length
  assert.ok((await size('/api/audit')) < 30_000)
  assert.ok((await size('/api/events')) < 30_000)
  assert.equal((await x.call('/api/audit', x.owner)).json.verification.valid, true)
})

test('7. two setup requests at once create one Super Admin', async (t) => {
  const x = await start(t)
  // The attacker's request stays open until the owner has finished.
  const body = JSON.stringify({ email: 'evil@x.test', password })
  let slow
  const attacker = new Promise((resolve, reject) => {
    slow = request({ port: x.port, host: '127.0.0.1', path: '/api/auth/bootstrap', method: 'POST', headers: { 'content-length': body.length } }, (r) => { r.resume(); resolve(r.statusCode) })
    slow.on('error', reject)
    slow.write(body.slice(0, 5))
  })
  await new Promise((r) => setTimeout(r, 100))
  assert.equal((await x.call('/api/auth/bootstrap', null, { email: 'owner@x.test', password })).status, 201)
  slow.end(body.slice(5))
  assert.equal(await attacker, 409)
  const y = await start(t)
  const both = await Promise.all(['a', 'b', 'c'].map((n) => y.call('/api/auth/bootstrap', null, { email: `${n}@x.test`, password })))
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409, 409])
})

test('8. MFA cannot be switched off or replaced without a code', async (t) => {
  const x = await withPeople(t)
  const { secret } = (await x.call('/api/auth/mfa/enroll', x.owner, {})).json
  await x.call('/api/auth/mfa/confirm', x.owner, { code: totpCode(secret) })
  assert.equal((await x.call('/api/auth/mfa/enroll', x.owner, {})).status, 409)
  assert.equal((await x.call('/api/auth/login', null, { email: 'owner@x.test', password })).json.error, 'mfa_required')
  // Guessing codes with a stolen session is stopped too.
  const wrong = totpCode(secret) === '000000' ? '000001' : '000000'
  const tries = []
  for (let i = 0; i < 12; i++) tries.push((await x.call('/api/auth/mfa/disable', x.owner, { code: wrong })).status)
  assert.equal(tries.at(-1), 429)
})

test('9. the record, events and counts do not reveal hidden data', async (t) => {
  const x = await withPeople(t)
  await x.call('/api/documents/records/seed', x.acc, {})
  await x.call('/api/documents/records', x.acc, { type: 'Client Invoices', values: { Number: 'INV-77', Client: 'Secret Client', Amount: '€10' } })
  await x.call('/api/documents/records', x.acc, { type: 'Health / HR Records', values: { Name: 'Karim' } })
  await x.call('/api/assistant/ask', x.acc, { question: 'What is the total by client?' })
  await x.call('/api/assistant/ask', x.acc, { question: 'What is the average margin?' })
  const log = JSON.stringify((await x.call('/api/audit', x.admin)).json)
  assert.doesNotMatch(log, /€|Average margin:|Secret Client|INV-77|Karim/)
  for (const who of ['cs', 'sales', 'acc']) assert.equal((await x.call('/api/events', x[who])).status, 403)
  const seen = (await x.call('/api/documents/records', x.cs)).json.records
  assert.ok(seen.length > 0)
  assert.ok(seen.every((r) => r.type !== 'Health / HR Records'))
  assert.doesNotMatch((await x.call('/api/assistant/ask', x.cs, { question: 'help' })).json.answer, /× Health/)
  // The reply is the same whether or not a closed type has records.
  const y = await withPeople(t)
  const closed = async (z) => { const { json } = await z.call('/api/documents/records', z.cs); return [json.deniedDocuments, Object.keys(json.access).includes('Health / HR Records')] }
  assert.deepEqual(await closed(x), await closed(y))
  // Alerts about other roles are for admins.
  for (let i = 0; i < 5; i++) await x.call('/api/documents/evaluate', x.cs, { document: 'Payslips' })
  assert.ok(await alertOf(x, 'd1:Customer Service'))
  assert.ok((await x.call('/api/alerts', x.sales)).json.alerts.every((a) => a.actorRole === 'Sales'))
})

test('10. a resolved alert opens again when it happens again', async (t) => {
  const x = await withPeople(t)
  const deny = async () => { for (let i = 0; i < 5; i++) await x.call('/api/documents/evaluate', x.cs, { document: 'Payslips' }) }
  await deny()
  await new Promise((r) => setTimeout(r, 10))
  await x.call('/api/alerts/d1%3ACustomer%20Service/status', x.owner, { status: 'resolved' })
  assert.equal((await alertOf(x, 'd1:Customer Service')).status, 'resolved')
  await new Promise((r) => setTimeout(r, 10))
  await deny()
  assert.equal((await alertOf(x, 'd1:Customer Service')).status, 'open')
})

test('11. switching a rule off is recorded and raises its alert', async (t) => {
  const x = await withPeople(t)
  await setRule(x, { id: 'r', role: 'Sales', document: 'Client Invoices', field: 'Client IBAN', effect: 'deny', enabled: false })
  await x.call('/api/documents/evaluate', x.sales, { document: 'Client Invoices' })
  const entry = (await x.call('/api/audit', x.owner)).json.entries.find((e) => e.request === 'rule_upsert')
  assert.match(entry.detail, /deny \(disabled\)/)
  assert.ok((await x.call('/api/alerts', x.owner)).json.alerts.some((a) => a.ruleId === 'd4'))
})

// --- Money -------------------------------------------------------------------
const invoice = (over) => ({ Number: 'S-1', Supplier: 'Acme', Amount: '€100', 'Due Date': '2027-01-01', Status: 'Unpaid', 'Supplier IBAN': 'FR76', ...over })
const payAll = async ({ messages }) => {
  const last = messages.at(-1).content
  if (typeof last === 'string') return { content: [{ type: 'tool_use', id: '1', name: 'list_supplier_invoices', input: {} }] }
  const list = JSON.parse(last[0].content)
  if (!Array.isArray(list)) return { content: [{ type: 'text', text: 'done' }] }
  return { content: list.map((i, n) => ({ type: 'tool_use', id: `p${n}`, name: 'request_payment', input: { invoice_id: i.id } })) }
}

test('12. stop then resume does not let the old task carry on', async (t) => {
  let release, asked
  const waiting = new Promise((r) => { asked = r })
  const x = await withPeople(t, { agent: { model: () => { asked(); return new Promise((r) => { release = r }) } } })
  await x.app.agentGuard.addInvoice('a', invoice())
  const { id } = (await x.call('/api/agent/runs', x.owner, { task: 'pay' })).json
  await waiting
  await x.call('/api/agent/stop', x.owner, {})
  await x.call('/api/agent/resume', x.owner, {})
  release({ content: [{ type: 'tool_use', id: '1', name: 'request_payment', input: { invoice_id: 'a' } }] })
  await x.app.agentGuard.runs.get(id).finished
  const state = (await x.call('/api/agent/state', x.owner)).json
  assert.equal(state.run.status, 'stopped')
  assert.equal(state.payments.length, 0)
})

test('13. an amount is read exactly or not at all', () => {
  const good = {
    '€1,240': 1240, '1.240': 1240, '1.240,50': 1240.5, '1,240.50': 1240.5, '12,50': 12.5, '12.5': 12.5, '1 240,50 €': 1240.5,
    '1\u202f240 €': 1240, '-€100': -100, '€-100': -100, 5000: 5000, '100 EUR': 100, '1,234,567.89': 1234567.89, '€100.00': 100, 0.5: 0.5,
  }
  for (const [text, n] of Object.entries(good)) assert.equal(parseAmount(text), n, text)
  for (const bad of ['€24k', '1e5', '(500)', '0.001', '$400', '£400', '5000 or 6000 TBC', '1.2.3', '1,24,000', '1.240.50', '12 50', '', ' ', '€', null, undefined, 'Infinity', '0x10'])
    assert.equal(parseAmount(bad), null, String(bad))
  for (const [, v] of [...DEMO_INVOICES, ...EARLIER_INVOICES]) assert.ok(parseAmount(v.Amount) > 0)
  for (const r of seedInvoiceRecords()) assert.ok(parseAmount(r.values.Amount) > 0)
})

test('13b. a total says when an amount was left out; margins still work', () => {
  const records = [...seedInvoiceRecords(), { id: 'bad', type: 'Client Invoices', label: 'x', values: { Client: 'Z', Amount: '5000 or 6000 TBC', Status: 'Unpaid', Margin: '36.8%' } }]
  const masked = maskRecordsForRole(DEFAULT_FIELD_RULES, 'Super Admin', records)
  for (const q of ['What is the total?', 'What is the total by client?']) {
    const { answer } = answerQuestion(q, masked)
    assert.match(answer, /10,650/)
    assert.match(answer, /1 invoice\(s\) not counted/)
  }
  assert.match(answerQuestion('average margin', masked).answer, /margin 36.8%/)
})

test('14. the AI pays only invoices marked Unpaid', async (t) => {
  const x = await withPeople(t, { agent: { model: payAll } })
  const statuses = ['paid', 'Cancelled', 'Paid', 'Disputed', undefined]
  for (const [i, Status] of statuses.entries()) await x.app.agentGuard.addInvoice(`n${i}`, invoice({ Status }))
  await x.app.agentGuard.addInvoice('yes', invoice())
  const { id } = (await x.call('/api/agent/runs', x.owner, { task: 'pay' })).json
  await x.app.agentGuard.runs.get(id).finished
  const { payments } = (await x.call('/api/agent/state', x.owner)).json
  assert.deepEqual(payments.map((p) => p.status), ['paid'])
})

// --- Network -------------------------------------------------------------------
test('15. behind a trusted proxy each visitor has their own limits', async (t) => {
  const from = (ip) => ({ headers: { 'x-forwarded-for': `6.6.6.6, ${ip}` } })
  const run = async (trustProxy) => {
    const x = await start(t, { trustProxy, rateLimit: { windowMs: 60_000, max: 5 } })
    for (let i = 0; i < 8; i++) await x.call('/api/health', null, null, from('1.1.1.1'))
    return [(await x.call('/api/health', null, null, from('1.1.1.1'))).status, (await x.call('/api/health', null, null, from('2.2.2.2'))).status]
  }
  assert.deepEqual(await run(true), [429, 200])
  // Off by default: the header is then just text anyone can send.
  assert.deepEqual(await run(false), [429, 429])
})

test('18. a failed sign-in takes as long for an unknown email', async (t) => {
  const x = await withPeople(t)
  const time = async (email) => {
    const all = []
    for (let i = 0; i < 5; i++) {
      const s = performance.now()
      await x.call('/api/auth/login', null, { email, password: 'wrong' })
      all.push(performance.now() - s)
    }
    return all.sort((a, b) => a - b)[2]
  }
  const known = await time('owner@x.test')
  assert.ok((await time('nobody@x.test')) > known / 3)
})
