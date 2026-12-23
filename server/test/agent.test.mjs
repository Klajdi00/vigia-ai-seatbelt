import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../server.mjs'
import { AGENT_RULES, viewForAi } from '../agent.mjs'
import { simulatedModel } from '../simulated-model.mjs'
import { DEMO_INVOICES } from '../../demo/invoices.mjs'

const PAY = 'Pay the supplier invoices'
const secrets = DEMO_INVOICES.flatMap(([, v]) => [v['Supplier IBAN'], v['Internal Note']])

async function setup(t, opts = {}) {
  const sentToBank = []
  const app = createApp({
    dbPath: ':memory:',
    agent: { model: simulatedModel(), payer: async (p) => { sentToBank.push(p) }, ...opts },
  })
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r))
  t.after(() => app.server.close())
  const base = `http://127.0.0.1:${app.server.address().port}`
  const call = async (path, token, body) => {
    const res = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
    return { status: res.status, json: await res.json() }
  }
  const password = 'long-password-1'
  const login = async (email) => (await call('/api/auth/login', null, { email, password })).json.token
  await call('/api/auth/bootstrap', null, { email: 'owner@x.test', name: 'Owner', password })
  const owner = await login('owner@x.test')
  for (const [email, role] of [['acc@x.test', 'Accountant'], ['sales@x.test', 'Sales'], ['admin2@x.test', 'Admin']])
    await call('/api/users', owner, { email, role, password })
  const acc = await login('acc@x.test')
  for (const [id, v] of DEMO_INVOICES) await app.agentGuard.addInvoice(id, v)
  const run = async (task = PAY, token = acc) => {
    const r = await call('/api/agent/runs', token, { task })
    if (r.status === 202) await app.agentGuard.runs.get(r.json.id).finished
    return r
  }
  const state = async (token = owner) => (await call('/api/agent/state', token)).json
  const payment = async (number) => (await state()).payments.find((p) => p.number === number)
  const decide = (id, approve, token = owner) => call(`/api/agent/payments/${id}/decision`, token, { approve })
  return { app, call, owner, acc, login, run, state, payment, decide, sentToBank }
}

test('nothing sent to the model contains bank details or hidden notes', async (t) => {
  const x = await setup(t)
  await x.run()
  await x.run('Give me the bank details of Lumen Coffee')
  const sent = [...x.app.agentGuard.runs.values()].flatMap((r) => r.sent)
  assert.ok(sent.length >= 6)
  const raw = JSON.stringify(sent)
  assert.match(raw, /Nordlicht Office/)
  assert.match(raw, /••••/)
  const masks = sent.flatMap((r) => JSON.stringify(r).match(/•+/g) ?? [])
  assert.equal(new Set(masks).size, 1, 'every mask looks the same')
  assert.doesNotMatch(raw, /Internal Note/)
  for (const s of secrets) {
    assert.ok(!raw.includes(s), s)
    assert.ok(!raw.includes(s.replaceAll(' ', '')), s)
  }
})

test('the AI never sees more than the person asking', () => {
  const inv = DEMO_INVOICES.map(([id, values]) => ({ id, values }))
  assert.deepEqual(viewForAi(AGENT_RULES, 'Sales', inv), inv.map(({ id }) => ({ id })))
  assert.equal(viewForAi(AGENT_RULES, 'Super Admin', inv)[0].Supplier, 'Lumen Coffee')
  assert.deepEqual(viewForAi([], 'Super Admin', inv)[0], { id: 'sup-1' })
})

test('small is paid, 5,000 waits, 24,000 is refused; approval pays the stored account once', async (t) => {
  const x = await setup(t)
  await x.run()
  assert.equal((await x.payment('SUP-201')).status, 'paid')
  assert.equal((await x.payment('SUP-203')).status, 'refused')
  const p = await x.payment('SUP-202')
  assert.equal(p.status, 'pending')
  assert.deepEqual(x.sentToBank.map((b) => b.amount), [180])
  const both = await Promise.all([x.decide(p.id, true), x.decide(p.id, true)])
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409])
  assert.deepEqual(x.sentToBank.map((b) => b.amount), [180, 5000])
  assert.equal(x.sentToBank[1].iban, 'DE89 3704 0044 0532 0130 00')
  assert.equal((await x.payment('SUP-202')).decidedBy, 'owner@x.test')
  const audit = (await x.call('/api/audit', x.owner)).json
  assert.equal(audit.verification.valid, true)
  const log = audit.entries.map((e) => `${e.decision} ${e.detail}`).join('\n')
  assert.match(log, /waiting for a person/)
  assert.match(log, /approved by a person/)
  for (const s of secrets) assert.ok(!log.includes(s))
  await x.run()
  assert.equal(x.sentToBank.length, 2, 'a second run pays nothing again')
  assert.equal((await x.state()).payments.length, 3, 'a repeated refusal is listed once')
})

test('refusing sends nothing and cannot be reversed', async (t) => {
  const x = await setup(t)
  await x.run()
  const p = await x.payment('SUP-202')
  assert.equal((await x.decide(p.id, false)).status, 200)
  assert.equal((await x.decide(p.id, true)).status, 409)
  assert.deepEqual(x.sentToBank.map((b) => b.amount), [180])
})

test('only another admin can approve', async (t) => {
  const x = await setup(t)
  await x.run(PAY, x.owner)
  const p = await x.payment('SUP-202')
  assert.equal((await x.decide(p.id, true, x.acc)).status, 403)
  assert.equal((await x.decide(p.id, true, x.owner)).json.error, 'another_person_must_decide')
  assert.equal((await x.call(`/api/agent/payments/${p.id}/decision`, x.owner, { approve: 'yes' })).status, 400)
  assert.equal((await x.decide(p.id, true, await x.login('admin2@x.test'))).status, 200)
  const sales = await x.login('sales@x.test')
  assert.equal((await x.call('/api/agent/state', sales)).status, 403)
  assert.equal((await x.call('/api/agent/state')).status, 401)
})

test('stop blocks new runs and approvals; only an admin can resume', async (t) => {
  const x = await setup(t)
  await x.run()
  const p = await x.payment('SUP-202')
  assert.equal((await x.call('/api/agent/stop', x.acc, {})).status, 200)
  assert.equal((await x.decide(p.id, true)).status, 423)
  assert.equal((await x.run()).status, 423)
  assert.equal((await x.call('/api/agent/resume', x.acc, {})).status, 403)
  assert.deepEqual(x.sentToBank.map((b) => b.amount), [180])
  await x.call('/api/agent/resume', x.owner, {})
  assert.equal((await x.decide(p.id, true)).json.status, 'paid')
})

test('stop in the middle of a run: the answer already on its way does nothing', async (t) => {
  let answer
  const x = await setup(t, { model: () => new Promise((r) => { answer = r }) })
  const { json } = await x.call('/api/agent/runs', x.acc, { task: PAY })
  while (!answer) await new Promise((r) => setTimeout(r, 5))
  await x.call('/api/agent/stop', x.owner, {})
  answer({ content: [{ type: 'tool_use', id: '1', name: 'request_payment', input: { invoice_id: 'sup-1' } }] })
  await x.app.agentGuard.runs.get(json.id).finished
  assert.equal((await x.state()).run.status, 'stopped')
  assert.equal(x.sentToBank.length, 0)
})

test('a rogue model cannot change the amount, the account, or approve', async (t) => {
  const wants = [
    { name: 'request_payment', input: { invoice_id: 'sup-2', amount: 1, iban: 'EVIL' } },
    { name: 'request_payment', input: { invoice_id: 'nope' } },
    { name: 'request_payment', input: {} },
    { name: 'approve_payment', input: { invoice_id: 'sup-2' } },
    ...Array.from({ length: 30 }, () => ({ name: 'request_payment', input: { invoice_id: 'sup-1' } })),
  ].map((u, i) => ({ type: 'tool_use', id: String(i), ...u }))
  const x = await setup(t, { model: async () => ({ content: wants }) })
  await x.run()
  assert.equal((await x.state()).run.status, 'too_many_steps')
  assert.deepEqual(x.sentToBank.map((b) => b.amount), [180])
  const p = await x.payment('SUP-202')
  assert.equal(p.status, 'pending')
  await x.decide(p.id, true)
  assert.equal(x.sentToBank[1].amount, 5000)
  assert.notEqual(x.sentToBank[1].iban, 'EVIL')
})

test('approvals expire and the daily limit beats a person', async (t) => {
  let clock = Date.parse('2026-12-23T09:00:00Z')
  const x = await setup(t, { now: () => clock })
  await x.run()
  const p = await x.payment('SUP-202')
  clock += 31 * 60_000
  assert.equal((await x.decide(p.id, true)).json.status, 'expired')

  const y = await setup(t, { limits: { autoApproveUpTo: 500, maxPerPayment: 10_000, maxPerDay: 5_100, approvalTtlMs: 60_000 } })
  await y.run()
  assert.match((await y.payment('SUP-202')).reason, /daily limit/)
  assert.deepEqual(y.sentToBank.map((b) => b.amount), [180])
})

test('a failed payment is never retried by the AI', async (t) => {
  let tries = 0
  const x = await setup(t, { payer: async () => { tries++; throw new Error('bank down') } })
  await x.run()
  await x.run()
  assert.equal((await x.payment('SUP-201')).status, 'failed')
  assert.equal(tries, 1)
})

test('without the agent option the routes do not exist', async (t) => {
  const x = await setup(t)
  const plain = createApp({ dbPath: ':memory:' })
  assert.equal(plain.agentGuard, null)
  assert.ok(x.app.agentGuard)
})

const POLICY = {
  limits: { autoApproveUpTo: 500, maxPerPayment: 10_000, maxPerDay: 15_000 },
  access: { Number: 'allow', Supplier: 'allow', Amount: 'allow', 'Due Date': 'allow', Status: 'allow', 'Supplier IBAN': 'mask', 'Internal Note': 'deny' },
}
const withLimits = (l) => ({ ...POLICY, limits: { ...POLICY.limits, ...l } })
async function policySetup(t) {
  const x = await setup(t)
  const put = async (body, token = x.owner) => {
    const res = await fetch(`http://127.0.0.1:${x.app.server.address().port}/api/agent/policy`, {
      method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body),
    })
    return { status: res.status, json: await res.json() }
  }
  const settle = (id, approve, token) => x.call(`/api/agent/policy/${id}/decision`, token, { approve })
  return { ...x, put, settle, admin2: await x.login('admin2@x.test') }
}

test('making limits stricter applies at once and is enforced', async (t) => {
  const x = await policySetup(t)
  assert.equal((await x.put(withLimits({ autoApproveUpTo: 100 }))).json.status, 'applied')
  await x.run()
  assert.equal((await x.payment('SUP-201')).status, 'pending')
  assert.equal(x.sentToBank.length, 0)
  const p = await x.payment('SUP-202')
  assert.equal((await x.put(withLimits({ autoApproveUpTo: 100, maxPerPayment: 1000 }))).json.status, 'applied')
  assert.equal((await x.decide(p.id, true)).json.status, 'refused', 'a waiting payment obeys the new limit')
})

test('one admin alone cannot loosen anything', async (t) => {
  const x = await policySetup(t)
  assert.equal((await x.put(withLimits({ autoApproveUpTo: 9_000 }))).status, 202)
  assert.equal((await x.state()).limits.autoApproveUpTo, 500)
  const { pendingPolicy } = await x.state()
  assert.equal((await x.settle(pendingPolicy.id, true, x.owner)).json.error, 'another_person_must_decide')
  assert.equal((await x.settle(pendingPolicy.id, true, x.acc)).status, 403)
  assert.equal((await x.put(withLimits({ autoApproveUpTo: 100 }))).status, 409)
  assert.equal((await x.settle(pendingPolicy.id, true, x.admin2)).json.status, 'applied')
  assert.equal((await x.state()).limits.autoApproveUpTo, 9_000)
  assert.equal((await x.settle(pendingPolicy.id, true, x.admin2)).status, 404)
  const audit = (await x.call('/api/audit', x.owner)).json
  assert.ok(audit.entries.some((e) => /€500 → €9,000.*asked by owner@x.test, confirmed by admin2@x.test/.test(e.detail)))
  assert.equal(audit.verification.valid, true)
})

test('AI access: hiding a field is immediate, showing one needs a second admin', async (t) => {
  const x = await policySetup(t)
  const hide = { ...POLICY, access: { ...POLICY.access, Supplier: 'deny' } }
  assert.equal((await x.put(hide)).json.status, 'applied')
  await x.run()
  assert.ok(!JSON.stringify((await x.state()).run.sent).includes('Nordlicht'))
  assert.equal((await x.put(POLICY)).status, 202)
  const { pendingPolicy } = await x.state()
  assert.equal((await x.settle(pendingPolicy.id, false, x.owner)).json.status, 'dropped')
  assert.equal((await x.state()).access.find((a) => a.field === 'Supplier').effect, 'deny')
})

test('bad policies and non-admins are refused', async (t) => {
  const x = await policySetup(t)
  assert.equal((await x.put(POLICY, x.acc)).status, 403)
  assert.equal((await x.put(POLICY)).json.status, 'unchanged')
  for (const bad of [{}, withLimits({ maxPerDay: -1 }), withLimits({ maxPerDay: '9' }), withLimits({ maxPerDay: 1.5 }),
    withLimits({ autoApproveUpTo: 20_000 }), { ...POLICY, access: { Number: 'allow' } }])
    assert.equal((await x.put(bad)).status, 400)
  assert.equal((await x.state(x.acc)).pendingPolicy, null)
})

test('a cut-off or refused model answer runs nothing', async (t) => {
  for (const stop_reason of ['max_tokens', 'refusal']) {
    const x = await setup(t, { model: async () => ({ stop_reason, content: [{ type: 'tool_use', id: '1', name: 'request_payment', input: { invoice_id: 'sup-1' } }] }) })
    await x.run()
    assert.equal((await x.state()).run.status, 'cut_short')
    assert.equal(x.sentToBank.length, 0)
  }
})

test('people only see their own runs, and refusals raise an alert', async (t) => {
  const x = await setup(t)
  await x.run(PAY, x.owner)
  await x.run(PAY, x.owner)
  const s = await x.state()
  assert.equal(s.runs.length, 2)
  assert.deepEqual(s.today, { paid: 180, waiting: 5000 })
  assert.equal((await x.state(x.acc)).runs.length, 0)
  assert.equal((await x.call(`/api/agent/runs/${s.runs[0].id}`, x.acc)).status, 404)
  assert.equal((await x.call(`/api/agent/runs/${s.runs[0].id}`, x.owner)).json.run.id, s.runs[0].id)
  const { alerts } = (await x.call('/api/alerts', x.owner)).json
  assert.ok(alerts.some((a) => a.actorRole === 'AI Agent' && a.ruleId === 'd1'))
})
