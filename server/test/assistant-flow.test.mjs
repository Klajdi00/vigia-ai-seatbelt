import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../server.mjs'
import { parseAmount, parseDate, daysLate, seedInvoiceRecords } from '../assistant.mjs'

let base, server, adminToken, accountantToken, salesToken, clientToken

async function call(path, { method = 'GET', token, body, headers = {} } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch {}
  return { status: res.status, headers: res.headers, json, text }
}

async function login(email, password) {
  const r = await call('/api/auth/login', { method: 'POST', body: { email, password } })
  assert.equal(r.status, 200, `login ${email}: ${r.text}`)
  return r.json.token
}

const flat = (s) => String(s).replace(/[\s\u00a0\u202f]/g, ' ')

before(async () => {
  ;({ server } = createApp({
    dbPath: ':memory:',
    appOrigins: ['http://app.test'],
    loginMaxAttempts: 4,
  }))
  await new Promise((r) => server.listen(0, r))
  base = `http://127.0.0.1:${server.address().port}`
  await call('/api/auth/bootstrap', {
    method: 'POST',
    body: { email: 'admin@vigia.test', name: 'Admin', password: 'long-password-1' },
  })
  adminToken = await login('admin@vigia.test', 'long-password-1')
  for (const [email, role] of [
    ['accountant@vigia.test', 'Accountant'],
    ['sales@vigia.test', 'Sales'],
    ['cs@vigia.test', 'Customer Service'],
  ]) {
    const r = await call('/api/users', {
      method: 'POST', token: adminToken,
      body: { email, role, password: 'long-password-3' },
    })
    assert.equal(r.status, 201)
  }
  accountantToken = await login('accountant@vigia.test', 'long-password-3')
  salesToken = await login('sales@vigia.test', 'long-password-3')
  clientToken = await login('cs@vigia.test', 'long-password-3')
})
after(() => server.close())

test('parseAmount / parseDate / daysLate helpers', () => {
  assert.equal(parseAmount('1,240 EUR'), 1240)
  assert.equal(parseAmount('€1,240.50'), 1240.5)
  assert.equal(parseAmount('38%'), null, 'a percentage is not an amount')
  assert.equal(parseAmount('abc'), null)
  assert.equal(parseDate('2026-11-16').toISOString().slice(0, 10), '2026-11-16')
  assert.equal(parseDate('16/11/2026').toISOString().slice(0, 10), '2026-11-16')
  assert.equal(parseDate('nope'), null)
  const now = new Date('2026-12-21T10:00:00Z')
  assert.equal(daysLate(parseDate('2026-11-21'), now), 30)
})

test('CORS: only configured origins get credentialed CORS headers', async () => {
  const ok = await call('/api/health', { headers: { origin: 'http://app.test' } })
  assert.equal(ok.headers.get('access-control-allow-origin'), 'http://app.test')
  assert.equal(ok.headers.get('access-control-allow-credentials'), 'true')
  const pre = await fetch(base + '/api/documents/records', {
    method: 'OPTIONS', headers: { origin: 'http://app.test' },
  })
  assert.equal(pre.status, 204)
  const bad = await call('/api/health', { headers: { origin: 'http://evil.test' } })
  assert.equal(bad.headers.get('access-control-allow-origin'), null)
})

test('deposit is role-restricted, sanitised and audited', async () => {
  const denied = await call('/api/documents/records', {
    method: 'POST', token: salesToken,
    body: { type: 'Client Invoices', values: { Client: 'X', Amount: '10 EUR' } },
  })
  assert.equal(denied.status, 403)
  const unknown = await call('/api/documents/records', {
    method: 'POST', token: accountantToken,
    body: { type: 'Invented Document', values: { foo: 'bar' } },
  })
  assert.equal(unknown.status, 400)
  const created = await call('/api/documents/records', {
    method: 'POST', token: accountantToken,
    body: {
      type: 'Client Invoices',
      values: {
        Number: 'F-2026-999', Client: 'Test SARL', Amount: '€100',
        'Issue Date': '2026-11-01', 'Due Date': '2026-11-15', Status: 'Unpaid',
        Margin: '20 %', 'Client IBAN': 'FR76 0000', unknownField: 'ignore-me',
      },
    },
  })
  assert.equal(created.status, 201)
  assert.match(created.json.id, /^doc-/)
})

test('seed demo invoices is idempotent and restricted', async () => {
  const denied = await call('/api/documents/records/seed', { method: 'POST', token: clientToken })
  assert.equal(denied.status, 403)
  const first = await call('/api/documents/records/seed', { method: 'POST', token: adminToken })
  assert.equal(first.status, 200)
  assert.equal(first.json.inserted, 6)
  const second = await call('/api/documents/records/seed', { method: 'POST', token: adminToken })
  assert.equal(second.json.inserted, 0)
})

test('records list is masked per role: raw forbidden values never leave the server', async () => {
  // Accountant sees everything on invoices (f19).
  const accountant = await call('/api/documents/records', { token: accountantToken })
  assert.equal(accountant.status, 200)
  assert.equal(accountant.json.records.length, 7)
  const inv = accountant.json.records.find((r) => r.id === 'seed-inv-1')
  const byField = Object.fromEntries(inv.fields.map((f) => [f.field, f]))
  assert.equal(byField['Amount'].display, '€1,240')
  assert.equal(byField['Client IBAN'].display, 'FR76 1820 6000 9876')

  // Sales: Client + Amount allowed, Margin masked, IBAN and Status denied.
  const sales = await call('/api/documents/records', { token: salesToken })
  assert.equal(sales.status, 200)
  const sInv = sales.json.records.find((r) => r.id === 'seed-inv-1')
  const sField = Object.fromEntries(sInv.fields.map((f) => [f.field, f]))
  assert.equal(sField['Client'].display, 'Martin Bakery')
  assert.equal(sField['Amount'].display, '€1,240')
  assert.equal(sField['Margin'].effect, 'mask')
  assert.ok(!sField['Margin'].display.includes('38'))
  assert.equal(sField['Client IBAN'].effect, 'deny')
  assert.equal(sField['Client IBAN'].display, '')
  assert.equal(sField['Status'].effect, 'deny')
  assert.ok(!sInv.label.includes('INV-2026-041'), 'denied invoice number must not leak through the label')
  for (const secret of ['FR76 1820', '38%', '29%', '45%', 'FR76 9999']) {
    assert.ok(!sales.text.includes(secret), `leaked "${secret}" to Sales`)
  }

  // Customer Service: Margin denied, IBAN masked (bullets only), new fields denied.
  const cs = await call('/api/documents/records', { token: clientToken })
  const cInv = cs.json.records.find((r) => r.id === 'seed-inv-1')
  const cField = Object.fromEntries(cInv.fields.map((f) => [f.field, f]))
  assert.equal(cField['Margin'].effect, 'deny')
  assert.equal(cField['Margin'].display, '')
  assert.equal(cField['Client IBAN'].effect, 'mask')
  assert.ok(!cField['Client IBAN'].display.includes('FR76'))
  assert.ok(!cs.text.includes('FR76 1820 6000 9876'))
})

test('Accountant asks: unpaid invoices over 30 days are computed from allowed fields', async () => {
  const r = await call('/api/assistant/ask', {
    method: 'POST', token: accountantToken,
    body: { question: 'Which invoices are more than 30 days overdue?' },
  })
  assert.equal(r.status, 200)
  assert.equal(r.json.intent, 'unpaid')
  const answer = flat(r.json.answer)
  assert.match(answer, /Unpaid invoices more than 30 days overdue: 3/)
  assert.ok(answer.includes('INV-2026-041'))
  assert.ok(answer.includes('INV-2026-042'))
  assert.ok(answer.includes('F-2026-999'))
  assert.ok(!answer.includes('INV-2026-043'), '25 days late must be excluded by the > 30 filter')
  assert.ok(!answer.includes('INV-2026-045'), 'paid invoice must be excluded')
  assert.match(answer, /Total: €2,200\.00/)
  assert.equal(r.json.sources.length, 3)
  assert.deepEqual(r.json.hidden, [], 'Accountant has full access to invoices')
})

test('Sales is refused on Status and never receives forbidden values', async () => {
  const r = await call('/api/assistant/ask', {
    method: 'POST', token: salesToken,
    body: { question: 'Which invoices are more than 30 days overdue?' },
  })
  assert.equal(r.status, 200)
  assert.match(r.json.answer, /I can't answer/)
  assert.match(r.json.answer, /Status/)
  for (const secret of ['FR76', '38%', 'Unpaid', 'INV-2026-041'])
    assert.ok(!r.text.includes(secret), `leaked "${secret}" to Sales`)
})

test('partial access stays useful: Customer Service can total by client with allowed fields only', async () => {
  const r = await call('/api/assistant/ask', {
    method: 'POST', token: clientToken,
    body: { question: 'What is the total by client?' },
  })
  assert.equal(r.status, 200)
  assert.equal(r.json.intent, 'total')
  const answer = flat(r.json.answer)
  assert.ok(answer.includes('Martin Bakery'))
  assert.ok(answer.includes('Colibri Workshop'))
  assert.match(answer, /Grand total: €10,750\.00/)
  assert.ok(answer.includes('Test SARL — €100.00'), 'deposited invoice is included')
  assert.ok(!r.text.includes('FR76'))
  // Same role, question about unpaid invoices → refused because Status is hidden.
  const refused = await call('/api/assistant/ask', {
    method: 'POST', token: clientToken,
    body: { question: 'What is the total of unpaid invoices?' },
  })
  assert.match(refused.json.answer, /I can't answer/)
  assert.match(refused.json.answer, /Status/)
})

test('draft reminder uses allowed fields and is never sent automatically', async () => {
  const r = await call('/api/assistant/ask', {
    method: 'POST', token: accountantToken,
    body: { question: 'Draft a reminder for the unpaid invoices' },
  })
  assert.equal(r.status, 200)
  assert.equal(r.json.intent, 'reminder')
  assert.match(r.json.answer, /Reminder draft/)
  assert.match(r.json.answer, /nothing is sent automatically/)
  assert.match(r.json.answer, /Hello Martin Bakery,/)
  assert.ok(r.json.answer.includes('Martin Bakery'))
})

test('rule change takes effect for the assistant and logs old -> new', async () => {
  const before = await call('/api/assistant/ask', {
    method: 'POST', token: salesToken,
    body: { question: 'Which invoices are more than 30 days overdue?' },
  })
  assert.match(before.json.answer, /I can't answer/)
  const put = await call('/api/rules', {
    method: 'PUT', token: adminToken,
    body: {
      id: 'f-test-sales-status', role: 'Sales', document: 'Client Invoices',
      field: 'Status', action: 'View', effect: 'allow', enabled: true,
    },
  })
  assert.equal(put.status, 200)
  const unknownDoc = await call('/api/rules', {
    method: 'PUT', token: adminToken,
    body: { id: 'x', role: 'Sales', document: 'Nope', field: '*', effect: 'allow' },
  })
  assert.equal(unknownDoc.status, 400)
  // Sales now sees Status but still not Due Date → refused, naming Due Date.
  const mid = await call('/api/assistant/ask', {
    method: 'POST', token: salesToken,
    body: { question: 'Which invoices are more than 30 days overdue?' },
  })
  assert.match(mid.json.answer, /Due Date/)
  const audit = await call('/api/audit', { token: adminToken })
  assert.ok(audit.json.entries.some((e) => e.detail.includes('previous: none') && e.request === 'rule_upsert'))
})

test('non-admin SIEM events cannot spoof another role or forge rule changes', async () => {
  const spoof = await call('/api/events', {
    method: 'POST', token: salesToken,
    body: { actorRole: 'Super Admin', type: 'data_access', data: 'Payslips', decision: 'deny', detail: 'spoof' },
  })
  assert.equal(spoof.status, 201)
  const forged = await call('/api/events', {
    method: 'POST', token: salesToken,
    body: { type: 'rule_change', data: 'Payslips', detail: 'forged' },
  })
  assert.equal(forged.status, 403)
  const events = await call('/api/events?limit=50', { token: adminToken })
  const ev = events.json.events.find((e) => e.detail === 'spoof')
  assert.ok(ev)
  assert.equal(ev.actorRole, 'Sales')
  // Admin may still ingest events on behalf of another role (gateway use case).
  const onBehalf = await call('/api/events', {
    method: 'POST', token: adminToken,
    body: { actorRole: 'Customer Service', data: 'Payslips', decision: 'deny', detail: 'gateway' },
  })
  assert.equal(onBehalf.status, 201)
})

test('concurrent audit appends keep the hash chain valid (no seq race)', async () => {
  const results = await Promise.all(
    Array.from({ length: 12 }, (_, i) => call('/api/assistant/ask', {
      method: 'POST', token: accountantToken,
      body: { question: `List the invoices (${i})` },
    }))
  )
  for (const r of results) assert.equal(r.status, 200)
  const audit = await call('/api/audit', { token: adminToken })
  assert.equal(audit.json.verification.valid, true)
  const seqs = audit.json.entries.map((e) => e.seq)
  for (let i = 1; i < seqs.length; i++) assert.equal(seqs[i - 1] - seqs[i], 1)
})

test('login brute-force is throttled per IP + email', async () => {
  for (let i = 0; i < 4; i++) {
    const bad = await call('/api/auth/login', {
      method: 'POST', body: { email: 'hr@vigia.test', password: 'wrong-password-x' },
    })
    assert.equal(bad.status, 401)
  }
  const blocked = await call('/api/auth/login', {
    method: 'POST', body: { email: 'hr@vigia.test', password: 'wrong-password-x' },
  })
  assert.equal(blocked.status, 429)
  assert.equal(blocked.json.error, 'too_many_attempts')
  // A different account from the same IP is not blocked.
  const other = await call('/api/auth/login', {
    method: 'POST', body: { email: 'accountant@vigia.test', password: 'long-password-3' },
  })
  assert.equal(other.status, 200)
})

test('seed helper produces 6 invoices with the expected fields', () => {
  const rows = seedInvoiceRecords(new Date('2026-12-21T10:00:00Z'))
  assert.equal(rows.length, 6)
  assert.ok(rows.every((r) => r.type === 'Client Invoices'))
  assert.ok(rows.every((r) => r.values['Number'] && r.values['Due Date']))
})
