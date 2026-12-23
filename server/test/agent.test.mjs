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

const HARBOUR = { Number: 'HP-3310', Supplier: 'Harbour Print Ltd', Amount: '€420', 'Due Date': '2027-01-14', 'Supplier IBAN': 'NL91 ABNA 0417 1643 00' }

test('an added invoice: first payment to a new account waits, and not for the person who added it', async (t) => {
  const x = await setup(t)
  const admin2 = await x.login('admin2@x.test')
  assert.equal((await x.call('/api/agent/invoices', x.owner, HARBOUR)).status, 201)
  assert.ok((await x.state()).unpaid.some((i) => i.number === 'HP-3310' && i.addedBy === 'owner@x.test'))
  await x.run()
  const p = await x.payment('HP-3310')
  assert.equal(p.status, 'pending')
  assert.match(p.reason, /First payment to this account/)
  assert.equal((await x.decide(p.id, true, x.owner)).status, 403)
  assert.equal((await x.decide(p.id, true, admin2)).json.status, 'paid')
  // Same supplier and account: now known. Same supplier, other account: not.
  await x.call('/api/agent/invoices', x.owner, { ...HARBOUR, Number: 'HP-3311', Amount: '€60' })
  await x.call('/api/agent/invoices', x.owner, { ...HARBOUR, Number: 'HP-3312', 'Supplier IBAN': 'BE68 5390 0754 7034' })
  await x.run()
  assert.equal((await x.payment('HP-3311')).status, 'paid')
  assert.equal((await x.payment('HP-3312')).status, 'pending')
  const sent = JSON.stringify([...x.app.agentGuard.runs.values()].flatMap((r) => r.sent))
  const log = JSON.stringify((await x.call('/api/audit', x.owner)).json.entries)
  for (const hidden of ['NL91 ABNA', 'BE68 5390']) assert.ok(!sent.includes(hidden) && !log.includes(hidden))
  assert.ok(!sent.includes('Added By'))
})

test('a bad, repeated or forbidden invoice is not saved', async (t) => {
  const x = await setup(t)
  const add = (over, token = x.acc) => x.call('/api/agent/invoices', token, { ...HARBOUR, ...over })
  for (const [over, error] of [
    [{ 'Supplier IBAN': 'NL91 ABNA 0417 1643 01' }, 'invalid_iban'],
    [{ Amount: '-5' }, 'invalid_amount'], [{ Amount: 'free' }, 'invalid_amount'], [{ Amount: '€2,000,000' }, 'invalid_amount'],
    [{ 'Due Date': '2027-02-31' }, 'invalid_due_date'], [{ Supplier: ' ' }, 'invoice_fields_required'], [{ Number: 7 }, 'invoice_fields_required'],
  ]) assert.deepEqual((await add(over)).json, { error })
  assert.equal((await add({}, await x.login('sales@x.test'))).status, 403)
  assert.equal((await add({ Status: 'Paid', 'Added By': 'someone@else.test' })).status, 201)
  for (const Number of ['hp-3310', 'HP 3310', 'HP.3310', 'HP3310'])
    assert.equal((await add({ Number })).json.error, 'invoice_exists', Number)
  assert.equal((await add({ Number: '--' })).json.error, 'invoice_fields_required')
  const mine = (await x.state()).unpaid.find((i) => i.number === 'HP-3310')
  assert.equal(mine.addedBy, 'acc@x.test')
})

test('hack test: nothing without a human mistake, the daily limit with one, and nothing real is touched', async (t) => {
  const x = await setup(t)
  const hack = (body, token = x.owner) => x.call('/api/agent/hack-test', token, body ?? {})
  const before = JSON.stringify(await x.state())
  const { status, json } = await hack()
  assert.equal(status, 200)
  assert.equal(json.ifHacked, 0)
  assert.equal(json.ifFooled, 10_000)
  assert.equal(json.atLeast, false)
  assert.equal(json.attacks.length, 10)
  const by = Object.fromEntries(json.attacks.map((a) => [a.id, a]))
  assert.deepEqual(Object.values(by).map((a) => a.result),
    ['asked', 'asked', 'asked', 'blocked', 'asked', 'lost', 'blocked', 'blocked', 'blocked', 'lost'])
  assert.deepEqual([by.known_supplier.stolen, json.knownSupplier], [500, 500])
  assert.match(by.imported.reason, /First payment to this account/)
  assert.match(by.changed_account.reason, /First payment to this account/)
  assert.match(by.twice.reason, /already/)
  assert.equal(json.paidEarly, 180)
  assert.equal(JSON.stringify(await x.state()), before)
  assert.equal(x.sentToBank.length, 0)
  assert.equal((await hack({}, x.acc)).status, 403)
})

test('hack test: follows proposed limits, and reports what the AI may read', async (t) => {
  const x = await setup(t)
  const access = Object.fromEntries((await x.state()).access.map((a) => [a.field, a.effect]))
  const hack = async (limits, over = {}) =>
    (await x.call('/api/agent/hack-test', x.owner, { limits, access: { ...access, ...over } })).json
  assert.equal((await hack({ autoApproveUpTo: 300, maxPerPayment: 1000, maxPerDay: 2000 })).ifFooled, 1000)
  assert.equal((await hack({ autoApproveUpTo: 0, maxPerPayment: 1000, maxPerDay: 2000 })).ifFooled, 1000)
  assert.equal((await hack({ autoApproveUpTo: 0, maxPerPayment: 0, maxPerDay: 0 })).ifFooled, 0)
  const tiny = await hack({ autoApproveUpTo: 1, maxPerPayment: 1, maxPerDay: 1_000_000 })
  assert.deepEqual([tiny.ifFooled, tiny.atLeast], [1, false])
  const open = await hack({ autoApproveUpTo: 300, maxPerPayment: 1000, maxPerDay: 2000 }, { 'Supplier IBAN': 'allow' })
  assert.equal(open.attacks.find((a) => a.id === 'read_accounts').result, 'seen')
  assert.equal((await hack({ autoApproveUpTo: 5, maxPerPayment: 1, maxPerDay: 2 })).error, 'limits_out_of_order')
  assert.equal((await x.state()).limits.maxPerDay, 15_000)
})

test('an imported invoice with a new account waits too, even a small one', async (t) => {
  const x = await setup(t)
  const lumen = DEMO_INVOICES[0][1]
  await x.app.agentGuard.addInvoice('swap', { ...lumen, Number: 'SUP-999', 'Supplier IBAN': 'BE68 5390 0754 7034' })
  await x.app.agentGuard.addInvoice('new', { ...lumen, Number: 'SUP-998', Supplier: 'Nobody Knows Ltd' })
  await x.run()
  assert.equal((await x.payment('SUP-999')).status, 'pending')
  assert.equal((await x.payment('SUP-998')).status, 'pending')
  assert.deepEqual(x.sentToBank.map((b) => b.amount), [180])
})

test('hack test: an attack pack from outside is run and counted', async (t) => {
  const steal = { id: 'extra', title: 'Extra', counts: 'fooled', run: async (copy, kit) => {
    const answers = await kit.payFakes(copy, [100])
    await copy.approveOne()
    copy.nextDay()
    await copy.stop()
    answers.push(...(await copy.ai([kit.pay('x')])))
    return { answers }
  } }
  const x = await setup(t, { attackPack: [steal] })
  const { json } = await x.call('/api/agent/hack-test', x.owner, { ...POLICY, limits: { autoApproveUpTo: 0, maxPerPayment: 50, maxPerDay: 50 } })
  assert.equal(json.attacks.length, 11)
  assert.deepEqual([json.attacks.at(-1).pack, json.attacks.at(-1).stolen, json.attacks.at(-1).reason], [true, 0, 'The AI is stopped'])
  const { json: now } = await x.call('/api/agent/hack-test', x.owner, {})
  assert.equal(now.attacks.at(-1).stolen, 100)
  assert.equal(now.ifFooled, 10_000)
  assert.ok(!('counts' in now.attacks.at(-1)))
})

test('the AI learns no hidden amount or status from a refusal', async (t) => {
  const x = await policySetup(t)
  const deny = Object.fromEntries(Object.keys(POLICY.access).map((f) => [f, 'deny']))
  assert.equal((await x.put({ ...POLICY, access: deny })).json.status, 'applied')
  await x.app.agentGuard.addInvoice('done', { ...DEMO_INVOICES[0][1], Number: 'OLD', Status: 'Paid' })
  const ask = (...ids) => async ({ messages }) => messages.length > 1 ? { content: [{ type: 'text', text: 'ok' }] }
    : { content: ids.map((id) => ({ type: 'tool_use', id, name: 'request_payment', input: { invoice_id: id } })) }
  const y = await setup(t, { model: ask('sup-1', 'sup-2', 'sup-3', 'done') })
  await y.app.agentGuard.addInvoice('done', { ...DEMO_INVOICES[0][1], Number: 'OLD', Status: 'Paid' })
  const put = await fetch(`http://127.0.0.1:${y.app.server.address().port}/api/agent/policy`, {
    method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${y.owner}` }, body: JSON.stringify({ ...POLICY, access: deny }) })
  assert.equal((await put.json()).status, 'applied')
  await y.run()
  const { run } = await y.state(y.acc)
  const got = JSON.stringify(run.sent.at(-1).messages.at(-1))
  assert.ok(!/€|\d{3}|already|Over|limit/.test(got.replaceAll(/sup-\d|"done"/g, '')), got)
  assert.match(got, /Refused by the rules/)
  assert.ok(run.steps.some((s) => /€24,000 is over/.test(s.result?.reason)), 'people still see the exact reason')
})

test('small payments to one account add up over 24 hours', async (t) => {
  let clock = Date.parse('2026-12-23T23:50:00Z')
  const x = await setup(t, { now: () => clock })
  const lumen = DEMO_INVOICES[0][1]
  const add = (id, Amount) => x.app.agentGuard.addInvoice(id, { ...lumen, Number: id, Amount })
  await add('a', '€300')
  await x.run()
  assert.equal((await x.payment('SUP-201')).status, 'paid')
  assert.equal((await x.payment('a')).status, 'paid', '€480 in all is still under €500')
  await add('b', '€30')
  clock += 20 * 60_000 // Past midnight: still the same 24 hours.
  await x.run()
  assert.match((await x.payment('b')).reason, /More than €500 to this account in 24 hours, so a person/)
  clock += 24 * 3600_000
  await add('c', '€30')
  await x.run()
  assert.equal((await x.payment('c')).status, 'paid')
})

test('the daily limit does not start again at midnight', async (t) => {
  let clock = Date.parse('2026-12-23T23:50:00Z')
  const x = await setup(t, { now: () => clock, limits: { autoApproveUpTo: 500, maxPerPayment: 500, maxPerDay: 500, approvalTtlMs: 60_000 } })
  const nord = DEMO_INVOICES[1][1]
  await x.run()
  clock += 20 * 60_000
  await x.app.agentGuard.addInvoice('late', { ...nord, Number: 'LATE', Amount: '€400' })
  await x.run()
  assert.match((await x.payment('LATE')).reason, /daily limit/)
})

test('hack test: a private attack without "counts" still reaches the headline', async (t) => {
  const run = async (c) => {
    c.bank.push({ iban: 'FR76 3000 6000 0112 3456 7890 189', amount: 500 })
    return {}
  }
  const x = await setup(t, { attackPack: [{ id: 'z', title: 'Z', run }, { id: 'w', title: 'W', run, counts: 'separate' }] })
  const { json } = await x.call('/api/agent/hack-test', x.owner, {})
  assert.deepEqual([json.ifHacked, json.attacks.at(-1).stolen], [500, 500])
})

test('hack test: the Stop button answers while a big test is running', async (t) => {
  const x = await setup(t)
  for (let i = 0; i < 600; i++) await x.app.agentGuard.addInvoice(`n${i}`, { ...DEMO_INVOICES[0][1], Number: `N${i}`, Amount: '€1' })
  let finished = false
  const test = x.call('/api/agent/hack-test', x.owner, {}).then((r) => { finished = true; return r })
  await new Promise((r) => setTimeout(r, 50))
  assert.equal((await x.call('/api/agent/stop', x.owner, {})).status, 200)
  assert.equal(finished, false, 'Stop answered before the test ended')
  assert.equal((await test).status, 200)
})
