import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../server.mjs'

let base, server, adminToken, hrToken, clientToken

async function call(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, headers: res.headers, json: await res.json() }
}

before(async () => {
  ;({ server } = createApp({ dbPath: ':memory:' }))
  await new Promise((r) => server.listen(0, r))
  base = `http://127.0.0.1:${server.address().port}`
})
after(() => server.close())

test('health + security headers', async () => {
  const r = await call('/api/health')
  assert.equal(r.status, 200)
  assert.equal(r.headers.get('x-frame-options'), 'DENY')
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
})

test('unauthenticated is rejected', async () => {
  assert.equal((await call('/api/documents')).status, 401)
})

test('bootstrap once, then login', async () => {
  const b = await call('/api/auth/bootstrap', {
    method: 'POST',
    body: { email: 'admin@vigia.test', name: 'Admin', password: 'long-password-1' },
  })
  assert.equal(b.status, 201)
  assert.equal(b.json.role, 'Super Admin')
  const again = await call('/api/auth/bootstrap', {
    method: 'POST',
    body: { email: 'x@vigia.test', password: 'long-password-2' },
  })
  assert.equal(again.status, 409)
  const login = await call('/api/auth/login', {
    method: 'POST',
    body: { email: 'admin@vigia.test', password: 'long-password-1' },
  })
  assert.equal(login.status, 200)
  assert.match(login.headers.get('set-cookie'), /HttpOnly/)
  adminToken = login.json.token
  const bad = await call('/api/auth/login', {
    method: 'POST',
    body: { email: 'admin@vigia.test', password: 'wrong-password-1' },
  })
  assert.equal(bad.status, 401)
})

test('admin creates HR + customer service users; HR cannot create users', async () => {
  for (const [email, role] of [
    ['hr@vigia.test', 'HR'],
    ['cs@vigia.test', 'Customer Service'],
  ]) {
    const r = await call('/api/users', {
      method: 'POST', token: adminToken,
      body: { email, role, password: 'long-password-3' },
    })
    assert.equal(r.status, 201)
  }
  hrToken = (await call('/api/auth/login', {
    method: 'POST', body: { email: 'hr@vigia.test', password: 'long-password-3' },
  })).json.token
  clientToken = (await call('/api/auth/login', {
    method: 'POST', body: { email: 'cs@vigia.test', password: 'long-password-3' },
  })).json.token
  const denied = await call('/api/users', {
    method: 'POST', token: hrToken,
    body: { email: 'y@vigia.test', role: 'HR', password: 'long-password-4' },
  })
  assert.equal(denied.status, 403)
})

test('server-side masking: HR sees identity, salary masked, IBAN hidden', async () => {
  const r = await call('/api/documents/evaluate', {
    method: 'POST', token: hrToken,
    body: {
      document: 'Payslips',
      values: { Name: 'Marie Dupont', 'Net Salary': '3012', IBAN: 'FR76300040001234' },
    },
  })
  assert.equal(r.status, 200)
  const byField = Object.fromEntries(r.json.fields.map((f) => [f.field, f]))
  assert.equal(byField['Name'].display, 'Marie Dupont')
  assert.equal(byField['Net Salary'].effect, 'mask')
  assert.ok(!byField['Net Salary'].display.includes('3012'))
  assert.equal(byField['IBAN'].effect, 'deny')
  assert.equal(byField['IBAN'].display, '')
  assert.ok(!JSON.stringify(r.json).includes('FR76300040001234'))
})

test('customer service: payroll denied entirely, no values leak', async () => {
  const r = await call('/api/documents/evaluate', {
    method: 'POST', token: clientToken,
    body: { document: 'Payslips', values: { Name: 'Marie Dupont' } },
  })
  assert.equal(r.json.documentDenied, true)
  assert.ok(!JSON.stringify(r.json).includes('Marie Dupont'))
})

test('admin rule change takes effect immediately', async () => {
  const put = await call('/api/rules', {
    method: 'PUT', token: adminToken,
    body: {
      id: 'test-hr-salary', role: 'HR', document: 'Payslips',
      field: 'Net Salary', action: 'View', effect: 'deny', enabled: true,
    },
  })
  assert.equal(put.status, 200)
  const r = await call('/api/documents/evaluate', {
    method: 'POST', token: hrToken,
    body: { document: 'Payslips', values: { 'Net Salary': '3012' } },
  })
  const f = r.json.fields.find((x) => x.field === 'Net Salary')
  assert.equal(f.effect, 'deny')
})

test('SIEM ingestion + repeated denials alert + ack', async () => {
  const events = Array.from({ length: 5 }, (_, i) => ({
    actorRole: 'Customer Service', action: 'View', data: 'Payslips',
    decision: 'deny', detail: `attempt ${i}`,
    timestamp: new Date(Date.now() - i * 1000).toISOString(),
  }))
  const ing = await call('/api/events', { method: 'POST', token: adminToken, body: events })
  assert.equal(ing.status, 201)
  assert.equal(ing.json.ingested, 5)
  const alerts = await call('/api/alerts', { token: adminToken })
  assert.ok(alerts.json.alerts.length >= 1)
  const id = alerts.json.alerts[0].id
  const ack = await call(`/api/alerts/${encodeURIComponent(id)}/status`, {
    method: 'POST', token: adminToken, body: { status: 'acknowledged' },
  })
  assert.equal(ack.status, 200)
  const after2 = await call('/api/alerts', { token: adminToken })
  assert.equal(after2.json.alerts.find((a) => a.id === id).status, 'acknowledged')
})

test('audit chain verifies and is admin-only', async () => {
  assert.equal((await call('/api/audit', { token: hrToken })).status, 403)
  const r = await call('/api/audit', { token: adminToken })
  assert.equal(r.json.verification.valid, true)
  assert.ok(r.json.entries.length >= 5)
})

test('logout invalidates session', async () => {
  await call('/api/auth/logout', { method: 'POST', token: hrToken })
  assert.equal((await call('/api/auth/me', { token: hrToken })).status, 401)
})
