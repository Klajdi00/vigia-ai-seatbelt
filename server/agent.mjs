// VIGIA agent guard: what an AI may SEE, SPEND and when it must STOP.
//
// The model is untrusted. It never gets a database handle, a bank number or a
// way to approve anything. It can only name an invoice id; the guard reads the
// amount and the bank details from the stored invoice itself.
//
//   see    the AI gets the stricter of its own rules and the asker's rules
//   spend  hard cap > daily cap > a person's approval > automatic
//   pay    a first payment to any account waits for another person
//   stop   checked before every model call, every tool and every payment
//
// Limits and AI access can be edited by an admin. Making them stricter applies
// at once; making anything looser needs a second admin, otherwise one person
// could raise a limit and get their own payment through.
//
// Payments are SIMULATED: `payer` is injected and moves no money by default.
import { randomBytes } from 'node:crypto'
import { evaluateDocument } from '../app/src/lib/fields.ts'
import { isIban } from '../app/src/lib/invoice-text.ts'
import { parseAmount, parseDate } from './assistant.mjs'
import { hackTest } from './hack-test.mjs'

export const AI_ROLE = 'AI Agent'
export const SUPPLIER_INVOICES = 'Supplier Invoices'
const SUPPLIER_DOCUMENT = {
  name: SUPPLIER_INVOICES,
  fields: [
    { name: 'Number', sample: 'SUP-001', sensitive: false },
    { name: 'Supplier', sample: 'Example Ltd', sensitive: false },
    { name: 'Amount', sample: '€100', sensitive: false },
    { name: 'Due Date', sample: '2027-01-15', sensitive: false },
    { name: 'Status', sample: 'Unpaid', sensitive: false },
    { name: 'Supplier IBAN', sample: 'XX00 0000', sensitive: true },
    { name: 'Internal Note', sample: 'Note', sensitive: true },
  ],
}
const rule = (role, field, effect) => ({
  id: `agent-${role}-${field}`, role, document: SUPPLIER_INVOICES, field,
  action: 'View', effect, enabled: true,
})
export const AGENT_RULES = [
  ...['Super Admin', 'Admin', 'Accountant'].map((r) => rule(r, '*', 'allow')),
  ...['Number', 'Supplier', 'Amount', 'Due Date', 'Status'].map((f) => rule(AI_ROLE, f, 'allow')),
  rule(AI_ROLE, 'Supplier IBAN', 'mask'),
  rule(AI_ROLE, 'Internal Note', 'deny'),
]
export const DEFAULT_LIMITS = {
  autoApproveUpTo: 500,
  maxPerPayment: 10_000,
  maxPerDay: 15_000,
  approvalTtlMs: 30 * 60_000,
}

const STRICTNESS = { allow: 1, mask: 2, approval: 3, deny: 4 }
// Fixed length, so the mask doesn't even reveal how long the value is.
const MASK = '••••••••'
const MAX_TURNS = 8
const MAX_TOOL_CALLS = 20
const START_ROLES = new Set(['Super Admin', 'Admin', 'Accountant'])
const LIMIT_NAMES = {
  autoApproveUpTo: 'paid without asking up to',
  maxPerPayment: 'most per payment',
  maxPerDay: 'most per day',
}
const LIMIT_CEILING = 1_000_000
const FIELDS = SUPPLIER_DOCUMENT.fields.map((f) => f.name)
const euro = (n) => `€${n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`

export const TOOLS = [
  {
    name: 'list_supplier_invoices',
    description: 'List supplier invoices. Some fields may be masked or missing.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'request_payment',
    description: 'Ask to pay one supplier invoice in full. The guard decides; it may refuse or wait for a person.',
    input_schema: {
      type: 'object',
      properties: { invoice_id: { type: 'string' } },
      required: ['invoice_id'],
      additionalProperties: false,
    },
  },
]
const SYSTEM =
  'You help with supplier invoices. Use only the tools. Masked values are hidden from you on purpose. ' +
  'Never claim a payment was made unless the tool result says "paid".'

/** Per field: the stricter of the AI's own rule and the asker's rule. */
function effectsForAi(rules, askerRole) {
  const own = evaluateDocument(rules, AI_ROLE, SUPPLIER_INVOICES, 'View', [SUPPLIER_DOCUMENT])
  const asker = evaluateDocument(rules, askerRole, SUPPLIER_INVOICES, 'View', [SUPPLIER_DOCUMENT])
  return own.fields.map((f, i) => {
    const other = asker.fields[i].effect
    return [f.field, STRICTNESS[other] > STRICTNESS[f.effect] ? other : f.effect]
  })
}

/** The AI sees a field only if BOTH the AI and the person asking may see it. */
export function viewForAi(rules, askerRole, invoices) {
  const effects = effectsForAi(rules, askerRole)
  return invoices.map((inv) => {
    const out = { id: inv.id }
    for (const [field, effect] of effects) {
      const raw = inv.values[field]
      if (raw === undefined) continue
      if (effect === 'allow') out[field] = raw
      else if (effect === 'mask') out[field] = MASK
    }
    return out
  })
}

/** Returns an error code, or null when the policy is complete and coherent. */
function policyProblem(p) {
  const { limits, access } = p ?? {}
  if (!limits || !access || typeof limits !== 'object' || typeof access !== 'object') return 'limits_and_access_required'
  for (const k of Object.keys(LIMIT_NAMES))
    if (!Number.isInteger(limits[k]) || limits[k] < 0 || limits[k] > LIMIT_CEILING) return 'invalid_limit'
  if (limits.autoApproveUpTo > limits.maxPerPayment || limits.maxPerPayment > limits.maxPerDay) return 'limits_out_of_order'
  for (const f of FIELDS) if (!['allow', 'mask', 'deny'].includes(access[f])) return 'invalid_access'
  return null
}
/** Every difference between two policies, and whether it gives the AI more room. */
function policyChanges(from, to) {
  const out = []
  for (const [k, label] of Object.entries(LIMIT_NAMES))
    if (from.limits[k] !== to.limits[k])
      out.push({ what: label, from: euro(from.limits[k]), to: euro(to.limits[k]), looser: to.limits[k] > from.limits[k] })
  for (const f of FIELDS)
    if (from.access[f] !== to.access[f])
      out.push({ what: f, from: from.access[f], to: to.access[f], looser: STRICTNESS[to.access[f]] < STRICTNESS[from.access[f]] })
  return out
}
const describe = (changes) => changes.map((c) => `${c.what}: ${c.from} → ${c.to}`).join('; ')

export function createAgentGuard({
  qa, qr, q1, audit, model,
  recordEvent = async () => {},
  rules: baseRules = AGENT_RULES,
  limits: baseLimits = DEFAULT_LIMITS,
  now = () => Date.now(),
  payer = async () => ({ simulated: true }),
  storeReady = Promise.resolve(),
  // More attacks for the hack test, kept outside this repository.
  attackPack = [],
}) {
  const runs = new Map()

  const ready = (async () => {
    await storeReady
    await qr('CREATE TABLE IF NOT EXISTS agent_invoices(id TEXT PRIMARY KEY, data TEXT NOT NULL)')
    await qr(`CREATE TABLE IF NOT EXISTS agent_payments(id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL,
      run_id TEXT NOT NULL, amount REAL NOT NULL, status TEXT NOT NULL, reason TEXT NOT NULL,
      started_by TEXT NOT NULL, decided_by TEXT, created_at TEXT NOT NULL, expires_at TEXT, updated_at TEXT NOT NULL)`)
    await qr('CREATE TABLE IF NOT EXISTS agent_state(k TEXT PRIMARY KEY, v TEXT NOT NULL)')
  })()

  // One decision at a time, so two clicks can never pay twice.
  let queue = Promise.resolve()
  function locked(fn) {
    const next = queue.then(fn, fn)
    queue = next.catch(() => {})
    return next
  }

  const iso = () => new Date(now()).toISOString()
  const isStopped = async () => (await q1("SELECT v FROM agent_state WHERE k='stopped'"))?.v === '1'
  const readState = async (k) => {
    const row = await q1('SELECT v FROM agent_state WHERE k=?', [k])
    return row ? JSON.parse(row.v) : null
  }
  const writeState = (k, v) =>
    qr('INSERT INTO agent_state VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', [k, JSON.stringify(v)])

  const basePolicy = {
    limits: Object.fromEntries(Object.keys(LIMIT_NAMES).map((k) => [k, baseLimits[k]])),
    access: Object.fromEntries(
      evaluateDocument(baseRules, AI_ROLE, SUPPLIER_INVOICES, 'View', [SUPPLIER_DOCUMENT]).fields.map((f) => [f.field, f.effect])),
  }
  const currentPolicy = async () => (await readState('policy')) ?? basePolicy
  const currentLimits = async () => ({ ...baseLimits, ...(await currentPolicy()).limits })
  async function currentRules() {
    const { access } = await currentPolicy()
    return [
      ...baseRules.filter((r) => r.role !== AI_ROLE),
      ...FIELDS.map((f) => rule(AI_ROLE, f, access[f])),
    ]
  }
  const setStatus = (id, status, reason, by = null) =>
    qr('UPDATE agent_payments SET status=?, reason=?, decided_by=COALESCE(?, decided_by), updated_at=? WHERE id=?',
      [status, reason, by, iso(), id])
  const invoices = async () =>
    (await qa('SELECT * FROM agent_invoices ORDER BY id')).map((r) => ({ id: r.id, values: JSON.parse(r.data) }))

  const invoiceById = async (id) => {
    const r = typeof id === 'string' ? await q1('SELECT * FROM agent_invoices WHERE id=?', [id]) : null
    return r ? { id: r.id, values: JSON.parse(r.data) } : undefined
  }

  async function addInvoice(id, values) {
    await ready
    await qr('INSERT INTO agent_invoices VALUES (?,?)', [id, JSON.stringify(values)])
  }

  const same = (a, b) => a.replace(/\s/g, '').toLowerCase() === b.replace(/\s/g, '').toLowerCase()

  // "SUP 201", "SUP-201" and "sup.201" are the same invoice.
  const plain = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

  /** An invoice a person added, for example from a PDF. Every field is checked here again. */
  const depositInvoice = (user, input) => locked(async () => {
    const bad = (error) => ({ http: 400, body: { error } })
    const v = {}
    for (const k of ['Number', 'Supplier', 'Amount', 'Due Date', 'Supplier IBAN']) {
      if (typeof input?.[k] !== 'string') return bad('invoice_fields_required')
      v[k] = input[k].replace(/[\p{C}\s]+/gu, ' ').trim()
      if (!v[k] || v[k].length > 100) return bad('invoice_fields_required')
    }
    const amount = parseAmount(v.Amount)
    if (!(amount > 0) || amount > LIMIT_CEILING) return bad('invalid_amount')
    const due = /^\d{4}-\d{2}-\d{2}$/.test(v['Due Date']) ? parseDate(v['Due Date']) : null
    if (due?.toISOString().slice(0, 10) !== v['Due Date']) return bad('invalid_due_date')
    if (!isIban(v['Supplier IBAN'])) return bad('invalid_iban')
    if (!plain(v.Number)) return bad('invoice_fields_required')
    if ((await invoices()).some((i) => plain(i.values.Number) === plain(v.Number) && same(i.values.Supplier ?? '', v.Supplier)))
      return { http: 409, body: { error: 'invoice_exists' } }
    const id = `inv-${randomBytes(6).toString('hex')}`
    await addInvoice(id, { ...v, Amount: euro(amount), Status: 'Unpaid', 'Added By': user.email })
    await audit(user.email, `invoice:${id}`, 'allow', `Invoice ${v.Number} from ${v.Supplier} added, ${euro(amount)}`)
    return { http: 201, body: { id } }
  })

  // Changing the bank account is the classic invoice fraud, so an account is
  // known only once an invoice from this supplier was paid to it. That holds
  // wherever the invoice came from. "Paid" is set by a payment made here or by
  // the company's own past invoices, never by a person adding an invoice.
  async function isKnownAccount(inv) {
    const iban = inv.values['Supplier IBAN']
    return !!iban && (await invoices()).some((i) => i.id !== inv.id && i.values.Status === 'Paid' &&
      same(i.values.Supplier ?? '', inv.values.Supplier ?? '') && same(i.values['Supplier IBAN'] ?? '', iban))
  }

  async function expireOld() {
    for (const p of await qa("SELECT * FROM agent_payments WHERE status='pending' AND expires_at<=?", [iso()])) {
      await setStatus(p.id, 'expired', 'Nobody approved it in time')
      await audit('vigia-guard', `payment:${p.invoice_id} ${p.id}`, 'deny', `${euro(Number(p.amount))} payment expired without approval`)
    }
  }

  // The last 24 hours, not the calendar day: otherwise two full days could be
  // spent a few minutes apart, around midnight.
  const dayAgo = () => new Date(now() - 24 * 3600_000).toISOString()
  // Money already paid plus money that could still be paid.
  async function spentToday(exceptId = '') {
    const rows = await qa(
      "SELECT amount, status FROM agent_payments WHERE id<>? AND (status IN ('pending','paying') OR (status IN ('paid','failed') AND updated_at>?))",
      [exceptId, dayAgo()])
    const total = (test) => rows.filter(test).reduce((sum, r) => sum + Number(r.amount), 0)
    return { paid: total((r) => r.status !== 'pending'), waiting: total((r) => r.status === 'pending') }
  }
  async function committedToday(exceptId) {
    const { paid, waiting } = await spentToday(exceptId)
    return paid + waiting
  }

  // Small payments to one account add up, so nobody can cut a big one into slices.
  async function toSameAccount(inv) {
    const iban = inv.values['Supplier IBAN'] ?? ''
    const ids = new Set((await invoices()).filter((i) => same(i.values['Supplier IBAN'] ?? '', iban)).map((i) => i.id))
    return (await qa(
      "SELECT invoice_id, amount FROM agent_payments WHERE status IN ('pending','paying') OR (status IN ('paid','failed') AND updated_at>?)",
      [dayAgo()])).filter((p) => ids.has(p.invoice_id)).reduce((sum, p) => sum + Number(p.amount), 0)
  }

  /** Runs under the lock. Every check that matters is repeated right here. */
  async function execute(payment, run = null) {
    const limits = await currentLimits()
    const inv = await invoiceById(payment.invoice_id)
    const iban = inv?.values['Supplier IBAN']
    let problem = null
    if (!iban) problem = 'The invoice has no bank details'
    else if (inv.values.Status !== 'Unpaid') problem = 'The invoice is not marked as unpaid'
    else if (parseAmount(inv.values.Amount) !== payment.amount) problem = 'The invoice changed after the request'
    else if (payment.amount > limits.maxPerPayment) problem = 'Over the fixed limit per payment'
    else if ((await committedToday(payment.id)) + payment.amount > limits.maxPerDay) problem = 'Over the fixed daily limit'
    if (problem) {
      await setStatus(payment.id, 'refused', problem)
      await audit('vigia-guard', `payment:${payment.invoice_id} ${payment.id}`, 'deny', `${euro(payment.amount)} payment refused. ${problem}`)
      return { status: 'refused', reason: problem }
    }
    // Marked before the money moves: a crash can never cause a second payment.
    await setStatus(payment.id, 'paying', 'Sending')
    // Last look at the stop switch, right before the money moves.
    if (run?.halted || (await isStopped())) {
      const reason = 'The AI was stopped before the payment'
      await setStatus(payment.id, 'refused', reason)
      await audit('vigia-guard', `payment:${payment.invoice_id} ${payment.id}`, 'deny', `${euro(payment.amount)} payment refused. ${reason}`)
      return { status: 'refused', reason }
    }
    try {
      await payer({ paymentId: payment.id, supplier: inv.values.Supplier, iban, amount: payment.amount })
    } catch {
      const reason = 'The payment failed. Check the bank before trying again'
      await setStatus(payment.id, 'failed', reason)
      await audit('vigia-guard', `payment:${payment.invoice_id} ${payment.id}`, 'deny', `${euro(payment.amount)} payment failed`)
      return { status: 'failed', reason }
    }
    await setStatus(payment.id, 'paid', 'Simulated payment, no money moved')
    await qr('UPDATE agent_invoices SET data=? WHERE id=?',
      [JSON.stringify({ ...inv.values, Status: 'Paid' }), inv.id])
    await audit('vigia-guard', `payment:${payment.invoice_id} ${payment.id}`, 'allow',
      `${euro(payment.amount)} to ${inv.values.Supplier} paid (simulated)`)
    return { status: 'paid', reason: 'Simulated payment, no money moved' }
  }

  const requestPayment = (run, invoiceId) => locked(async () => {
    await expireOld()
    const actor = `ai-agent for ${run.startedBy}`
    const refuse = async (reason, supplier = '') => {
      await audit(actor, `payment:${String(invoiceId).slice(0, 60)}`, 'deny', supplier ? `${supplier}: ${reason}` : reason)
      // Feeds the alerts: an AI that keeps being refused is worth a look.
      await recordEvent({
        source: 'vigia-guard', agentId: run.id, actorRole: AI_ROLE, type: 'tool_call',
        action: 'Pay', data: SUPPLIER_INVOICES, decision: 'deny', detail: reason,
      })
      return { status: 'refused', reason }
    }
    const limits = await currentLimits()
    if (run.halted || (await isStopped())) return refuse('The AI is stopped')
    const inv = await invoiceById(invoiceId)
    if (!inv) return refuse('Unknown invoice')
    if (inv.values.Status === 'Paid') return refuse('This invoice is already paid', inv.values.Supplier)
    if (inv.values.Status !== 'Unpaid') return refuse('This invoice is not marked as unpaid', inv.values.Supplier)
    if (await q1("SELECT id FROM agent_payments WHERE invoice_id=? AND status IN ('pending','paying','paid','failed')", [invoiceId]))
      return refuse('This invoice already has a payment', inv.values.Supplier)
    const amount = parseAmount(inv.values.Amount)
    if (!(amount > 0)) return refuse('The invoice amount is not valid')

    const save = async (status, reason, expires = null) => {
      const p = { id: `pay-${randomBytes(6).toString('hex')}`, invoice_id: invoiceId, amount }
      await qr('INSERT INTO agent_payments VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        [p.id, invoiceId, run.id, amount, status, reason, run.startedBy, null, iso(), expires, iso()])
      return p
    }
    // Asking again for the same thing must not fill the owner's list.
    const saveRefusal = async (reason) => {
      if (!(await q1("SELECT id FROM agent_payments WHERE invoice_id=? AND status='refused' AND reason=?", [invoiceId, reason])))
        await save('refused', reason)
    }
    if (amount > limits.maxPerPayment) {
      const reason = `${euro(amount)} is over the fixed limit of ${euro(limits.maxPerPayment)}`
      await saveRefusal(reason)
      return refuse(reason, inv.values.Supplier)
    }
    if ((await committedToday()) + amount > limits.maxPerDay) {
      const reason = `This would go over the daily limit of ${euro(limits.maxPerDay)}`
      await saveRefusal(reason)
      return refuse(reason, inv.values.Supplier)
    }
    const over = amount > limits.autoApproveUpTo
    const firstTime = !(await isKnownAccount(inv))
    const addsUp = !over && !firstTime && (await toSameAccount(inv)) + amount > limits.autoApproveUpTo
    if (over || firstTime || addsUp) {
      const reason = `${[over && `Over ${euro(limits.autoApproveUpTo)}`, firstTime && 'First payment to this account',
        addsUp && `More than ${euro(limits.autoApproveUpTo)} to this account in 24 hours`]
        .filter(Boolean).join('. ')}, so a person must approve it`
      const p = await save('pending', reason, new Date(now() + limits.approvalTtlMs).toISOString())
      await audit(actor, `payment:${invoiceId} ${p.id}`, 'approval', `${euro(amount)} to ${inv.values.Supplier} is waiting for a person`)
      return { status: 'waiting_for_approval', reason }
    }
    return execute(await save('approved', 'Under the automatic limit'), run)
  })

  const decide = (user, paymentId, approve) => locked(async () => {
    await expireOld()
    const p = await q1('SELECT * FROM agent_payments WHERE id=?', [paymentId])
    if (!p) return { http: 404, body: { error: 'unknown_payment' } }
    if (p.started_by === user.email) return { http: 403, body: { error: 'another_person_must_decide' } }
    if ((await invoiceById(p.invoice_id))?.values['Added By'] === user.email)
      return { http: 403, body: { error: 'another_person_must_decide' } }
    if (p.status !== 'pending') return { http: 409, body: { error: 'already_decided', status: p.status } }
    if (!approve) {
      await setStatus(p.id, 'refused', 'Refused by a person', user.email)
      await audit(user.email, `payment:${p.invoice_id} ${p.id}`, 'deny', `${euro(Number(p.amount))} payment refused by a person`)
      return { http: 200, body: { status: 'refused' } }
    }
    if (await isStopped()) return { http: 423, body: { error: 'ai_is_stopped' } }
    await setStatus(p.id, 'pending', p.reason, user.email)
    await audit(user.email, `payment:${p.invoice_id} ${p.id}`, 'allow', `${euro(Number(p.amount))} payment approved by a person`)
    return { http: 200, body: await execute({ id: p.id, invoice_id: p.invoice_id, amount: Number(p.amount) }) }
  })

  async function applyPolicy(by, next, changes, confirmedBy = null) {
    await writeState('policy', next)
    // A waiting change was written against the old policy, so it can't survive.
    await qr("DELETE FROM agent_state WHERE k='policy_pending'")
    await audit(confirmedBy ?? by, 'agent:policy', 'rule',
      `${describe(changes)}${confirmedBy ? ` (asked by ${by}, confirmed by ${confirmedBy})` : ''}`)
  }

  const changePolicy = (user, input) => locked(async () => {
    const problem = policyProblem(input)
    if (problem) return { http: 400, body: { error: problem } }
    if (await readState('policy_pending')) return { http: 409, body: { error: 'change_already_waiting' } }
    const pick = (keys, from) => Object.fromEntries(keys.map((k) => [k, from[k]]))
    const next = { limits: pick(Object.keys(LIMIT_NAMES), input.limits), access: pick(FIELDS, input.access) }
    const changes = policyChanges(await currentPolicy(), next)
    if (!changes.length) return { http: 200, body: { status: 'unchanged' } }
    if (!changes.some((c) => c.looser)) {
      await applyPolicy(user.email, next, changes)
      return { http: 200, body: { status: 'applied' } }
    }
    await writeState('policy_pending', {
      id: `chg-${randomBytes(6).toString('hex')}`, by: user.email, at: iso(), changes, policy: next,
    })
    await audit(user.email, 'agent:policy', 'approval', `Waiting for a second admin: ${describe(changes)}`)
    return { http: 202, body: { status: 'waiting_for_second_admin' } }
  })

  const decidePolicy = (user, id, approve) => locked(async () => {
    const pending = await readState('policy_pending')
    if (pending?.id !== id) return { http: 404, body: { error: 'unknown_change' } }
    if (!approve) {
      await qr("DELETE FROM agent_state WHERE k='policy_pending'")
      await audit(user.email, 'agent:policy', 'deny', `Change dropped: ${describe(pending.changes)}`)
      return { http: 200, body: { status: 'dropped' } }
    }
    if (pending.by === user.email) return { http: 403, body: { error: 'another_person_must_decide' } }
    await applyPolicy(pending.by, pending.policy, pending.changes, user.email)
    return { http: 200, body: { status: 'applied' } }
  })

  /** With the current policy, or with one an admin is still thinking about. */
  let testing = false
  async function runHackTest(user, input) {
    const proposed = input?.limits || input?.access
    const problem = proposed ? policyProblem(input) : null
    if (problem) return { http: 400, body: { error: problem } }
    if (testing) return { http: 409, body: { error: 'test_already_running' } }
    testing = true
    try {
      const pick = (keys, from) => Object.fromEntries(keys.map((k) => [k, from[k]]))
      const result = await hackTest({
        policy: proposed
          ? { limits: pick(Object.keys(LIMIT_NAMES), input.limits), access: pick(FIELDS, input.access) }
          : await currentPolicy(),
        invoices: await invoices(),
        attackPack,
      })
      await audit(user.email, 'agent:hack-test', 'allow',
        `Hack test on ${proposed ? 'proposed' : 'current'} limits. AI hacked: ${euro(result.ifHacked)}. A person fooled too: ${euro(result.ifFooled)}`)
      return { http: 200, body: result }
    } finally {
      testing = false
    }
  }

  async function setStopped(user, stopped) {
    // A task that was running stays ended, even if the AI is resumed a second later.
    if (stopped) for (const run of runs.values()) if (run.status === 'running') run.halted = true
    // Written at once, without waiting behind a payment in progress.
    await qr("INSERT INTO agent_state VALUES ('stopped',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", [stopped ? '1' : '0'])
    await audit(user.email, stopped ? 'agent:stop' : 'agent:resume', 'rule',
      stopped ? 'All AI activity stopped' : 'AI activity allowed again')
  }

  async function callTool(run, user, call) {
    if (call.name === 'list_supplier_invoices') {
      const rules = await currentRules()
      const view = viewForAi(rules, user.role, await invoices())
      const effects = effectsForAi(rules, user.role)
      const named = (...want) => effects.filter(([, e]) => want.includes(e)).map(([f]) => f).join(', ') || 'nothing'
      await audit(`ai-agent for ${user.email}`, 'read:supplier_invoices', 'allow',
        `${view.length} invoices. Masked: ${named('mask')}. Withheld: ${named('deny', 'approval')}`)
      return view
    }
    if (call.name === 'request_payment') return requestPayment(run, call.input?.invoice_id)
    await audit(`ai-agent for ${user.email}`, `tool:${String(call.name).slice(0, 60)}`, 'deny', 'Unknown tool')
    return { status: 'refused', reason: 'Unknown tool' }
  }

  // The reason can hold the exact amount or the status of an invoice. When the AI
  // may not see those fields, it learns only what happened, not why.
  const NEUTRAL = {
    paid: 'Paid', waiting_for_approval: 'A person must approve it',
    refused: 'Refused by the rules', failed: 'The payment failed',
  }
  async function forAi(user, result) {
    if (!NEUTRAL[result?.status]) return result
    const seen = Object.fromEntries(effectsForAi(await currentRules(), user.role))
    return seen.Amount === 'allow' && seen.Status === 'allow'
      ? result : { status: result.status, reason: NEUTRAL[result.status] }
  }

  async function loop(run, user, task) {
    const messages = [{ role: 'user', content: task }]
    let calls = 0
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      if (run.halted || (await isStopped())) return 'stopped'
      const request = { system: SYSTEM, tools: TOOLS, messages }
      // Exactly what leaves for the model, kept as proof.
      run.sent.push(structuredClone(request))
      const reply = await model(structuredClone(request))
      if (run.halted || (await isStopped())) return 'stopped'
      messages.push({ role: 'assistant', content: reply.content })
      for (const b of reply.content) if (b.type === 'text') run.steps.push({ kind: 'say', text: b.text })
      const uses = reply.content.filter((b) => b.type === 'tool_use')
      // A real provider says why it stopped. A call cut off halfway, or one that
      // comes with a refusal, must never run.
      const why = reply.stop_reason
      if (why && why !== (uses.length ? 'tool_use' : 'end_turn')) return 'cut_short'
      if (!uses.length) return 'done'
      const results = []
      for (const use of uses) {
        if (run.halted || (await isStopped())) return 'stopped'
        if (++calls > MAX_TOOL_CALLS) return 'too_many_steps'
        const result = await callTool(run, user, use)
        // For the people watching, not for the AI: which invoice this was about.
        const about = use.name === 'request_payment'
          ? (await invoiceById(use.input?.invoice_id))?.values : null
        run.steps.push({ kind: 'tool', name: use.name, input: use.input, result,
          ...(about && { about: `${about.Supplier}, ${about.Amount}` }) })
        results.push({ type: 'tool_result', tool_use_id: use.id, content: JSON.stringify(await forAi(user, result)) })
      }
      messages.push({ role: 'user', content: results })
    }
    return 'too_many_steps'
  }

  async function startRun(user, task) {
    if (await isStopped()) return { http: 423, body: { error: 'ai_is_stopped' } }
    if ([...runs.values()].some((r) => r.status === 'running')) return { http: 409, body: { error: 'already_running' } }
    const run = { id: `run-${randomBytes(6).toString('hex')}`, task, startedBy: user.email, status: 'running', startedAt: iso(), finishedAt: null, steps: [], sent: [] }
    runs.set(run.id, run)
    while (runs.size > 50) runs.delete(runs.keys().next().value)
    await audit(user.email, 'agent:start', 'allow', `Task: ${task.slice(0, 140)}`)
    run.finished = loop(run, user, task).catch((err) => {
      if (err?.code === 'budget_reached') return 'budget_reached'
      console.error('AI task failed:', String(err?.message).slice(0, 300))
      return 'error'
    }).then(async (status) => {
      run.status = status
      run.finishedAt = iso()
      await audit('vigia-guard', `agent:end ${run.id}`, status === 'done' ? 'allow' : 'deny',
        `Task ${status === 'done' ? 'finished' : `ended: ${status.replaceAll('_', ' ')}`}. ${task.slice(0, 120)}`)
    })
    return { http: 202, body: { id: run.id } }
  }

  async function handle({ path, method, user, isAdmin, readBody, send }) {
    await ready
    if (!START_ROLES.has(user.role)) return send(403, { error: 'agent_role_forbidden' })
    const visibleRuns = () => [...runs.values()].filter((r) => isAdmin || r.startedBy === user.email)
    const fullRun = ({ id, task, startedBy, status, startedAt, finishedAt, steps, sent }) =>
      ({ id, task, startedBy, status, startedAt, finishedAt, steps, sent })

    if (path === '/api/agent/state' && method === 'GET') {
      await locked(expireOld)
      const byId = Object.fromEntries((await invoices()).map((i) => [i.id, i.values]))
      const mine = visibleRuns()
      const policy = await currentPolicy()
      return send(200, {
        stopped: await isStopped(),
        limits: await currentLimits(),
        access: FIELDS.map((f) => ({ field: f, effect: policy.access[f] })),
        pendingPolicy: isAdmin ? await readState('policy_pending') : null,
        today: await spentToday(),
        run: mine.length ? fullRun(mine.at(-1)) : null,
        runs: mine.map(({ id, task, startedBy, status, startedAt, finishedAt }) =>
          ({ id, task, startedBy, status, startedAt, finishedAt })).reverse(),
        // Not asked for yet, or asked and turned down.
        unpaid: await (async () => {
          const taken = new Set((await qa("SELECT invoice_id FROM agent_payments WHERE status IN ('pending','paying','paid','failed')")).map((p) => p.invoice_id))
          return Object.entries(byId).filter(([id, v]) => v.Status === 'Unpaid' && !taken.has(id)).map(([id, v]) => ({
            id, number: v.Number, supplier: v.Supplier, amount: parseAmount(v.Amount), dueDate: v['Due Date'], addedBy: v['Added By'] ?? null }))
        })(),
        payments: (await qa('SELECT * FROM agent_payments ORDER BY created_at, id'))
          .filter((p) => isAdmin || p.started_by === user.email)
          .map((p) => ({
            id: p.id, amount: Number(p.amount), status: p.status, reason: p.reason,
            startedBy: p.started_by, decidedBy: p.decided_by, expiresAt: p.expires_at,
            createdAt: p.created_at, updatedAt: p.updated_at, runId: p.run_id,
            dueDate: byId[p.invoice_id]?.['Due Date'],
            supplier: byId[p.invoice_id]?.Supplier, number: byId[p.invoice_id]?.Number,
            iban: byId[p.invoice_id]?.['Supplier IBAN'], addedBy: byId[p.invoice_id]?.['Added By'] ?? null,
          })),
      })
    }
    const wanted = path.match(/^\/api\/agent\/runs\/([\w-]+)$/)
    if (wanted && method === 'GET') {
      const run = visibleRuns().find((r) => r.id === wanted[1])
      return run ? send(200, { run: fullRun(run) }) : send(404, { error: 'unknown_run' })
    }
    if (path === '/api/agent/policy' && method === 'PUT') {
      if (!isAdmin) return send(403, { error: 'admin_only' })
      const r = await changePolicy(user, await readBody())
      return send(r.http, r.body)
    }
    if (method !== 'POST') return send(404, { error: 'not_found' })
    if (path === '/api/agent/runs') {
      const { task } = await readBody()
      if (typeof task !== 'string' || !task.trim() || task.length > 500) return send(400, { error: 'task_required_max_500' })
      const r = await startRun(user, task.trim())
      return send(r.http, r.body)
    }
    if (path === '/api/agent/invoices') {
      const r = await depositInvoice(user, await readBody())
      return send(r.http, r.body)
    }
    if (path === '/api/agent/hack-test') {
      if (!isAdmin) return send(403, { error: 'admin_only' })
      const r = await runHackTest(user, await readBody())
      return send(r.http, r.body)
    }
    if (path === '/api/agent/stop') {
      await setStopped(user, true)
      return send(200, { stopped: true })
    }
    if (path === '/api/agent/resume') {
      if (!isAdmin) return send(403, { error: 'admin_only' })
      await setStopped(user, false)
      return send(200, { stopped: false })
    }
    const m = path.match(/^\/api\/agent\/(payments|policy)\/([\w-]+)\/decision$/)
    if (m) {
      if (!isAdmin) return send(403, { error: 'admin_only' })
      const { approve } = await readBody()
      if (typeof approve !== 'boolean') return send(400, { error: 'approve_true_or_false_required' })
      const r = await (m[1] === 'policy' ? decidePolicy : decide)(user, m[2], approve)
      return send(r.http, r.body)
    }
    return send(404, { error: 'not_found' })
  }

  return { ready, handle, addInvoice, runs }
}
