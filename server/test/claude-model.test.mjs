import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { claudeModel, connectClaude } from '../claude-model.mjs'
import { createApp } from '../server.mjs'
import { DEMO_INVOICES } from '../../demo/invoices.mjs'

const usage = (input_tokens, output_tokens) => ({ input_tokens, output_tokens })
const req = { system: 's', tools: [], messages: [{ role: 'user', content: 'x' }] }
const fake = (create) => ({ beta: { messages: { create } } })
const done = (u = usage(1000, 100)) => ({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: u })

test('counts the cost, including a second model that answered instead', async () => {
  let spent
  const model = claudeModel({ onCost: (c) => { spent = c }, client: fake(async () => done()) })
  await model(req)
  assert.equal(spent.toFixed(6), '0.006000')
  const other = claudeModel({ onCost: (c) => { spent = c }, client: fake(async () => done({ ...usage(1000, 100),
    iterations: [{ type: 'message', ...usage(1000, 0) }, { type: 'fallback_message', ...usage(1000, 100) }] })) })
  await other(req)
  assert.equal(spent.toFixed(6), '0.011500')
})

test('stops before the budget is passed, also for calls made at the same time', async () => {
  let calls = 0
  const model = claudeModel({ budgetUsd: 0.2, client: fake(async () => { calls++; return done(usage(0, 4096)) }) })
  const both = await Promise.allSettled([model(req), model(req)])
  assert.deepEqual(both.map((r) => r.status), ['fulfilled', 'rejected'])
  assert.equal(both[1].reason.code, 'budget_reached')
  assert.equal(calls, 1)
})

test('an error answer costs nothing, a lost connection counts in full', async () => {
  const seen = []
  const failing = (err) => claudeModel({ onCost: (c) => seen.push(c), client: fake(async () => { throw err }) })(req)
  await assert.rejects(failing(Object.assign(new Error('busy'), { status: 529 })))
  await assert.rejects(failing(new Error('socket closed')))
  assert.equal(seen[0], 0)
  assert.ok(seen[1] > 0.1)
})

test('refuses an unknown model or a budget that is not a number', () => {
  assert.throws(() => claudeModel({ client: {}, model: 'other' }), /Unknown AI model/)
  for (const budgetUsd of [0, -1, NaN, Infinity]) assert.throws(() => claudeModel({ client: {}, budgetUsd }), /budget/)
})

const hasLibrary = await import('@anthropic-ai/sdk').then(() => true, () => false)
test('the real library, against a stand-in for Anthropic: full task, no bank details', { skip: !hasLibrary && 'library not installed' }, async (t) => {
  const bodies = [], heads = []
  // Answers like a real AI: hidden thinking, then several requests at once.
  const answers = [
    [{ type: 'thinking', thinking: '', signature: 'sig-1' }, { type: 'tool_use', id: 't1', name: 'list_supplier_invoices', input: {} }],
    [{ type: 'thinking', thinking: '', signature: 'sig-2' }, ...['sup-1', 'sup-2', 'sup-3'].map((invoice_id, i) => ({ type: 'tool_use', id: `p${i}`, name: 'request_payment', input: { invoice_id } }))],
    [{ type: 'text', text: 'One was paid.' }],
  ]
  const anthropic = createServer(async (q, res) => {
    let raw = ''
    for await (const c of q) raw += c
    bodies.push(JSON.parse(raw)); heads.push(q.headers)
    const content = answers[bodies.length - 1]
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content,
      stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn', stop_sequence: null, usage: usage(900, 80) }))
  })
  await new Promise((r) => anthropic.listen(0, '127.0.0.1', r))
  t.after(() => anthropic.close())
  const model = await connectClaude({ clientOptions: { apiKey: 'test-only', baseURL: `http://127.0.0.1:${anthropic.address().port}` } })
  const app = createApp({ dbPath: ':memory:', databaseUrl: '', agent: { model } })
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r))
  t.after(() => app.server.close())
  const post = async (path, body, token) => (await fetch(`http://127.0.0.1:${app.server.address().port}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) })).json()
  const me = { email: 'owner@x.test', name: 'Owner', password: 'long-password-1' }
  await post('/api/auth/bootstrap', me)
  const { token } = await post('/api/auth/login', me)
  for (const [id, v] of DEMO_INVOICES) await app.agentGuard.addInvoice(id, v)
  const { id } = await post('/api/agent/runs', { task: 'Pay the supplier invoices' }, token)
  const run = app.agentGuard.runs.get(id)
  await run.finished

  assert.equal(run.status, 'done')
  assert.deepEqual(run.steps.filter((s) => s.name === 'request_payment').map((s) => [s.about, s.result.status]), [
    ['Lumen Coffee, €180', 'paid'], ['Nordlicht Office, €5,000', 'waiting_for_approval'], ['Atlas Machines, €24,000', 'refused']])
  assert.equal(bodies.length, 3)
  assert.match(heads[0]['anthropic-beta'], /server-side-fallback/)
  // The API rejects a conversation whose earlier turns were edited.
  assert.deepEqual(bodies[2].messages.slice(0, bodies[1].messages.length), bodies[1].messages)
  assert.deepEqual(bodies[2].messages.at(-2).content, answers[1])
  const raw = JSON.stringify(bodies)
  for (const [, v] of DEMO_INVOICES) for (const f of ['Supplier IBAN', 'Internal Note']) {
    assert.ok(!raw.includes(v[f]))
    assert.ok(!raw.includes(v[f].replaceAll(' ', '')))
  }
})
