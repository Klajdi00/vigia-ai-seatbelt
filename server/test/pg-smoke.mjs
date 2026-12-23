// Postgres smoke test — run in CI with DATABASE_URL pointing at Postgres 16
// and the optional `pg` driver installed (`cd server && npm install`).
// It is not part of the SQLite unit test glob (*.test.mjs); run it with:
//   DATABASE_URL=postgres://… node server/test/pg-smoke.mjs
import assert from 'node:assert/strict'
import { createApp } from '../server.mjs'

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is required (postgres://…)')
  process.exit(1)
}

const { server, store } = createApp({ databaseUrl: process.env.DATABASE_URL })
await new Promise((r) => server.listen(0, r))
const base = `http://127.0.0.1:${server.address().port}`

async function call(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch {}
  return { status: res.status, json, text }
}

try {
  let r = await call('/api/auth/bootstrap', {
    method: 'POST',
    body: { email: 'admin@pg.test', name: 'Admin PG', password: 'long-password-1' },
  })
  assert.equal(r.status, 201, r.text)
  r = await call('/api/auth/login', {
    method: 'POST',
    body: { email: 'admin@pg.test', password: 'long-password-1' },
  })
  assert.equal(r.status, 200, r.text)
  const admin = r.json.token
  r = await call('/api/users', {
    method: 'POST', token: admin,
    body: { email: 'accountant@pg.test', name: 'Accountant PG', role: 'Accountant', password: 'long-password-3' },
  })
  assert.equal(r.status, 201, r.text)
  r = await call('/api/auth/login', {
    method: 'POST',
    body: { email: 'accountant@pg.test', password: 'long-password-3' },
  })
  assert.equal(r.status, 200, r.text)
  const accountant = r.json.token
  r = await call('/api/documents/records/seed', { method: 'POST', token: admin })
  assert.equal(r.status, 200, r.text)
  assert.equal(r.json.inserted, 6)
  r = await call('/api/assistant/ask', {
    method: 'POST', token: accountant,
    body: { question: 'Which invoices are more than 30 days overdue?' },
  })
  assert.equal(r.status, 200, r.text)
  assert.match(r.json.answer, /Unpaid invoices more than 30 days overdue: 2/)
  const audit = await call('/api/audit', { token: admin })
  assert.equal(audit.status, 200, audit.text)
  assert.equal(audit.json.verification.valid, true)
  console.log('PG SMOKE OK:', audit.json.entries.length, 'audit entries, chain valid')
} finally {
  await new Promise((r) => server.close(r))
  await store.pool?.end?.()
}
