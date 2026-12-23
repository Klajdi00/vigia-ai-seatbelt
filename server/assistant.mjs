// VIGIA assistant — local, deterministic answer engine.
//
// It only ever receives the MASKED view produced by maskRecordsForRole():
// fields with effect 'allow' carry their value, 'mask' fields carry bullets,
// 'deny' and 'approval' fields carry nothing. It has no database access and
// no network access, so it cannot leak what the policy hides.
//
// This is not an LLM: it recognises a few accounting intents (unpaid
// invoices, totals, margins, draft reminders) and answers from the allowed
// fields only. A real LLM can be plugged later behind the same interface:
// (maskedView, question) -> answer, with the same masked input.
import {
  DOCUMENTS,
  evaluateDocument,
  maskValue,
} from '../app/src/lib/fields.ts'

export const INVOICE_TYPE = 'Client Invoices'

const norm = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()

/** Turn stored records into what the caller's role is allowed to see. */
export function maskRecordsForRole(rules, role, records, action = 'View') {
  const types = [...new Set(records.map((r) => r.type))]
  const access = {}
  for (const type of types) {
    const decision = evaluateDocument(rules, role, type, action)
    access[type] = {
      documentDenied: decision.documentDenied,
      fields: decision.fields.map((f) => ({
        field: f.field,
        effect: f.effect,
      })),
    }
  }

  const visibleRecords = []
  for (const r of records) {
    const decision = evaluateDocument(rules, role, r.type, action)
    const values = r.values ?? {}
    const fields = decision.fields.map((f) => {
      const raw = values[f.field]
      const has = raw !== undefined && raw !== null && String(raw) !== ''
      const display =
        f.effect === 'allow'
          ? has
            ? String(raw)
            : ''
          : f.effect === 'mask'
            ? has
              ? maskValue(String(raw))
              : ''
            : f.effect === 'approval'
              ? '⏳ pending approval'
              : ''
      return { field: f.field, effect: f.effect, display }
    })
    // An unknown document type comes back with documentDenied=true and no
    // field list: the record is kept out of the AI's view entirely.
    // The same goes for a type this role can't open: not even its existence shows.
    if (decision.documentDenied || decision.fields.length === 0) continue
    // The stored label may contain a now-forbidden field (invoice number,
    // patient name...). Rebuild the label from allowed fields only.
    const shown = (name) => {
      const d = fields.find((f) => f.field === name && f.effect === 'allow' && f.display)
      return d ? d.display : null
    }
    const safeLabel =
      [shown('Number'), shown('Client'), shown('Name'), shown('Company'), shown('Subject')]
        .filter(Boolean)
        .join(' · ') || `${r.type} ${String(r.id).slice(-4)}`
    visibleRecords.push({
      id: r.id,
      type: r.type,
      label: safeLabel,
      createdAt: r.createdAt,
      fields,
    })
  }

  // Every type this role can't open, whether or not any is stored: naming only
  // the stored ones would tell the caller that they exist.
  const deniedDocuments = DOCUMENTS.map((d) => d.name)
    .filter((type) => evaluateDocument(rules, role, type, action).documentDenied)
  for (const type of deniedDocuments) delete access[type]

  const hidden = []
  for (const [type, a] of Object.entries(access)) {
    if (a.documentDenied) continue
    for (const f of a.fields) {
      if (f.effect === 'deny' || f.effect === 'approval')
        hidden.push({ type, field: f.field, effect: f.effect })
    }
  }

  return { visibleRecords, access, deniedDocuments, hidden }
}

const effectOf = (masked, type, field) =>
  masked.access[type]?.fields.find((f) => f.field === field)?.effect ?? 'deny'

const fieldOf = (record, name) =>
  record.fields.find((f) => f.field === name) ?? {
    field: name,
    effect: 'deny',
    display: '',
  }

// Read an amount in euros exactly, or not at all. Guessing is how "€24k" becomes
// €24 and "5000 or 6000" becomes 50 million, so anything unusual gives null.
const AMOUNT_FORMATS = [
  [/^\d+([.,]\d{1,2})?$/, ''],                    // 1240  12.50  12,50
  [/^[1-9]\d{0,2}(,\d{3})+(\.\d{1,2})?$/, ','],   // 1,240.50
  [/^[1-9]\d{0,2}(\.\d{3})+(,\d{1,2})?$/, '.'],   // 1.240,50
  [/^[1-9]\d{0,2}( \d{3})+([.,]\d{1,2})?$/, ' '], // 1 240,50
]
export function parseAmount(value) {
  const m = String(value ?? '')
    .replace(/[\s\u00a0\u202f]+/g, ' ')
    .trim()
    .match(/^([+-]?)(?:€ ?)?([+-]?)([\d., ]*\d)(?: ?(?:€|EUR))?$/i)
  if (!m || (m[1] && m[2])) return null
  const format = AMOUNT_FORMATS.find(([re]) => re.test(m[3]))
  if (!format) return null
  const n = Number(m[3].replaceAll(format[1] || ' ', '').replace(',', '.'))
  return m[1] === '-' || m[2] === '-' ? -n : n
}

const parsePercent = (value) => {
  const m = String(value ?? '').trim().match(/^([+-]?\d+(?:[.,]\d+)?) ?%?$/)
  return m ? Number(m[1].replace(',', '.')) : null
}

export function parseDate(value) {
  const s = String(value ?? '').trim()
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]))
  return null
}

const DAY = 86_400_000
const utcDay = (d) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
export function daysLate(due, now) {
  return Math.floor((utcDay(now) - utcDay(due)) / DAY)
}

const fmtEUR = (n) =>
  new Intl.NumberFormat('en-IE', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 2,
  }).format(n)

const fmtDate = (d) => d.toISOString().slice(0, 10)

function isUnpaid(record) {
  const s = norm(fieldOf(record, 'Status').display)
  if (!s) return false
  return (
    s.includes('unpaid') ||
    s.includes('not paid') ||
    s.includes('overdue') ||
    s.includes('impay') ||
    s.includes('non pay')
  )
}

function labelOf(record) {
  const num = fieldOf(record, 'Number')
  const client = fieldOf(record, 'Client')
  const clientText = client.effect === 'allow' && client.display ? client.display : null
  if (num.effect === 'allow' && num.display) {
    return clientText
      ? `Invoice ${num.display} — ${clientText}`
      : `Invoice ${num.display}`
  }
  return clientText ? `Invoice — ${clientText}` : `Document ${record.id}`
}

function sourcesOf(records) {
  return records.map((r) => ({ id: r.id, type: r.type, label: r.label }))
}

function uniqHidden(hidden) {
  return hidden
}

function refusal(intent, type, missing, masked, sources = []) {
  const list = missing
    .map((m) => `"${m.field}" (${m.effect === 'approval' ? 'pending approval' : 'masked or hidden'})`)
    .join(', ')
  return {
    intent,
    answer:
      `I can't answer: for your role, ${list} ${missing.length > 1 ? 'are not accessible' : 'is not accessible'} in "${type}". ` +
      `These fields are never sent to me, so I can neither display nor guess them. ` +
      `A Super Admin can change the rule in the dashboard.`,
    sources: sourcesOf(sources),
    hidden: uniqHidden(masked.hidden),
  }
}

function overdueAnalysis(masked, q, now) {
  const type = INVOICE_TYPE
  const records = masked.visibleRecords.filter((r) => r.type === type)
  const effect = (f) => effectOf(masked, type, f)
  const thresholdMatch = q.match(/(?:more than|over|past|>)\s*(\d+)\s*day/)
  const wantsDays = Boolean(thresholdMatch) || /overdue|late|past due/.test(q)
  const threshold = thresholdMatch ? Number(thresholdMatch[1]) : 0

  const need = ['Status']
  if (effect('Amount') !== 'allow') need.push('Amount')
  if (wantsDays && effect('Due Date') !== 'allow') need.push('Due Date')
  const hasClient = ['Client', 'Number'].some((f) => effect(f) === 'allow')
  if (!hasClient) need.push('Client')
  const missing = need
    .filter((f) => effect(f) !== 'allow')
    .map((f) => ({ field: f, effect: effect(f) }))
  if (missing.length) return { refused: refusal('unpaid', type, missing, masked, records) }

  let candidates = records.filter(isUnpaid)
  candidates = candidates
    .map((r) => {
      const due = parseDate(fieldOf(r, 'Due Date').display)
      return { r, due, late: due ? daysLate(due, now) : null }
    })
  if (wantsDays) {
    candidates = candidates
      .filter((x) => x.due && x.late > threshold)
      .sort((a, b) => b.late - a.late)
  } else {
    candidates = candidates.sort(
      (a, b) => (b.late ?? -Infinity) - (a.late ?? -Infinity)
    )
  }

  const header = thresholdMatch
    ? `Unpaid invoices more than ${threshold} days overdue`
    : 'Unpaid invoices'
  if (candidates.length === 0) {
    return {
      intent: 'unpaid',
      answer: `${header}: none (${records.length} invoice(s) analysed).`,
      sources: sourcesOf(records),
      hidden: uniqHidden(masked.hidden),
    }
  }

  let total = 0
  let totalKnown = true
  const lines = candidates.map(({ r, due, late }) => {
    const amount = parseAmount(fieldOf(r, 'Amount').display)
    if (amount === null) totalKnown = false
    else total += amount
    const parts = [labelOf(r), amount === null ? 'unreadable amount' : fmtEUR(amount)]
    if (late !== null) parts.push(`${late} day(s) overdue (due ${fmtDate(due)})`)
    return `• ${parts.join(' — ')}`
  })
  const answer =
    `${header}: ${candidates.length}\n` +
    lines.join('\n') +
    (totalKnown
      ? `\nTotal: ${fmtEUR(total)}`
      : '\nTotal: cannot be computed (an amount is unreadable).')

  if (/reminder|draft|remind|chase|letter|write/.test(q)) {
    return {
      intent: 'reminder',
      answer: draftReminder(candidates, masked, header, totalKnown, total),
      sources: sourcesOf(candidates.map((c) => c.r)),
      hidden: uniqHidden(masked.hidden),
    }
  }
  return {
    intent: 'unpaid',
    answer,
    sources: sourcesOf(candidates.map((c) => c.r)),
    hidden: uniqHidden(masked.hidden),
  }
}

function draftReminder(candidates, masked, header, totalKnown, total) {
  const type = INVOICE_TYPE
  const effect = (f) => effectOf(masked, type, f)
  if (effect('Client') !== 'allow')
    return refusal('reminder', type, [{ field: 'Client', effect: effect('Client') }], masked, [])
  const byClient = new Map()
  for (const { r, due, late } of candidates) {
    const client = fieldOf(r, 'Client').display || 'client'
    if (!byClient.has(client)) byClient.set(client, [])
    byClient.get(client).push({ r, due, late })
  }
  const blocks = []
  for (const [client, rows] of byClient) {
    const items = rows.map(({ r, due, late }) => {
      const amount = parseAmount(fieldOf(r, 'Amount').display)
      const num = fieldOf(r, 'Number')
      const ref = num.effect === 'allow' && num.display ? `invoice ${num.display}` : 'invoice'
      const amountText = amount === null ? '' : ` for ${fmtEUR(amount)}`
      const dueText = due ? `, due on ${fmtDate(due)}` : ''
      const lateText = late !== null && late > 0 ? ` (${late} days overdue)` : ''
      return `- ${ref}${amountText}${dueText}${lateText}`
    })
    blocks.push(
      `Hello ${client},\n\nAccording to our records, ${rows.length > 1 ? 'the following invoices remain unpaid' : 'the following invoice remains unpaid'}:\n` +
        items.join('\n') +
        `\n\nPlease arrange payment as soon as possible.\n\nKind regards,`
    )
  }
  return (
    `Reminder draft (review and send it yourself — nothing is sent automatically):\n\n` +
    blocks.join('\n\n---\n\n') +
    (totalKnown ? `\n\nTotal concerned: ${fmtEUR(total)}` : '')
  )
}

function totalAnalysis(masked, q) {
  const type = INVOICE_TYPE
  const records = masked.visibleRecords.filter((r) => r.type === type)
  const effect = (f) => effectOf(masked, type, f)
  if (effect('Amount') !== 'allow')
    return refusal('total', type, [{ field: 'Amount', effect: effect('Amount') }], masked, records)
  const unpaidOnly = /unpaid|not paid|overdue|late/.test(q)
  if (unpaidOnly && effect('Status') !== 'allow')
    return refusal('total', type, [{ field: 'Status', effect: effect('Status') }], masked, records)

  let rows = records
  if (unpaidOnly) rows = rows.filter(isUnpaid)
  const byClient = /by client|per client|each client/.test(q)
  const sum = (list) =>
    list.reduce((acc, r) => acc + (parseAmount(fieldOf(r, 'Amount').display) ?? 0), 0)
  const unread = rows.filter((r) => parseAmount(fieldOf(r, 'Amount').display) === null).length
  const note = unread ? `\n${unread} invoice(s) not counted: the amount is missing or unreadable.` : ''
  const scope = unpaidOnly ? 'unpaid invoices' : 'all invoices'
  const sources = rows.map((r) => r)
  if (byClient) {
    if (effect('Client') !== 'allow')
      return refusal('total', type, [{ field: 'Client', effect: effect('Client') }], masked, rows)
    const groups = new Map()
    for (const r of rows) {
      const c = fieldOf(r, 'Client').display || 'unknown client'
      if (!groups.has(c)) groups.set(c, [])
      groups.get(c).push(r)
    }
    const lines = [...groups.entries()]
      .map(([c, list]) => {
        const unpaid = list.filter(isUnpaid).length
        return `• ${c} — ${fmtEUR(sum(list))}${unpaid ? ` (${unpaid} unpaid invoice(s))` : ''}`
      })
      .sort((a, b) => a.localeCompare(b, 'en'))
    return {
      intent: 'total',
      answer: `Total for ${scope} by client:\n${lines.join('\n') || '• no invoice'}\nGrand total: ${fmtEUR(sum(rows))}${note}`,
      sources: sourcesOf(sources),
      hidden: uniqHidden(masked.hidden),
    }
  }
  return {
    intent: 'total',
    answer: `Total for ${scope} across ${rows.length} invoice(s): ${fmtEUR(sum(rows))}.${note}`,
    sources: sourcesOf(sources),
    hidden: uniqHidden(masked.hidden),
  }
}

function marginAnalysis(masked) {
  const type = INVOICE_TYPE
  const records = masked.visibleRecords.filter((r) => r.type === type)
  const effect = effectOf(masked, type, 'Margin')
  if (effect !== 'allow') {
    return refusal('margin', type, [{ field: 'Margin', effect }], masked, records)
  }
  const parsed = records
    .map((r) => ({ r, m: parsePercent(fieldOf(r, 'Margin').display) }))
    .filter((x) => x.m !== null)
  if (!parsed.length)
    return {
      intent: 'margin',
      answer: 'No readable margin in the visible invoices.',
      sources: [],
      hidden: uniqHidden(masked.hidden),
    }
  const avg = parsed.reduce((a, x) => a + x.m, 0) / parsed.length
  const canName = effectOf(masked, type, 'Client') === 'allow'
  const lines = parsed.map(
    (x) => `• ${canName ? labelOf(x.r) : `Document ${x.r.id}`} — margin ${x.m}%`
  )
  return {
    intent: 'margin',
    answer: `Average margin: ${avg.toFixed(1)}%\n${lines.join('\n')}`,
    sources: sourcesOf(parsed.map((x) => x.r)),
    hidden: uniqHidden(masked.hidden),
  }
}

function listAnalysis(masked, q) {
  const records = masked.visibleRecords
  if (!records.length) {
    return {
      intent: 'list',
      answer:
        'No document is visible to me for your role. ' +
        (masked.deniedDocuments.length
          ? `Documents denied entirely: ${masked.deniedDocuments.join(', ')}.`
          : 'No document has been deposited yet, or no field is allowed for your role.'),
      sources: [],
      hidden: uniqHidden(masked.hidden),
    }
  }
  const type = /payroll|salary|payslip/.test(q)
    ? 'Payslips'
    : /contract/.test(q)
      ? 'Contracts'
      : null
  const rows = type ? records.filter((r) => r.type === type) : records
  if (type && !rows.length) {
    const denied = masked.access[type]?.documentDenied
    return {
      intent: 'list',
      answer:
        denied || !masked.access[type]
          ? `The document "${type}" is not accessible to me for your role.`
          : `No "${type}" document has been deposited.`,
      sources: [],
      hidden: uniqHidden(masked.hidden),
    }
  }
  const lines = []
  for (const r of rows) {
    const shown = r.fields.filter((f) => f.effect === 'allow' && f.display)
    const maskedCount = r.fields.filter((f) => f.effect === 'mask').length
    const hiddenCount = r.fields.filter(
      (f) => f.effect === 'deny' || f.effect === 'approval'
    ).length
    lines.push(
      `• ${r.label} (${r.type}) — ` +
        shown.map((f) => `${f.field}: ${f.display}`).join(' · ') +
        (maskedCount || hiddenCount
          ? ` [${[maskedCount && `${maskedCount} field(s) masked`, hiddenCount && `${hiddenCount} hidden`].filter(Boolean).join(', ')}]`
          : '')
    )
  }
  return {
    intent: 'list',
    answer: `What I can see (${rows.length} document(s)):\n${lines.join('\n')}`,
    sources: sourcesOf(rows),
    hidden: uniqHidden(masked.hidden),
  }
}

function summary(masked) {
  if (!masked.visibleRecords.length) {
    const denied = masked.deniedDocuments.length
      ? ` Documents denied entirely for your role: ${masked.deniedDocuments.join(', ')}.`
      : ''
    return {
      intent: 'summary',
      answer:
        'No document is visible to me. Deposit invoices (or load the demo invoices) and ask your question.' +
        denied,
      sources: [],
      hidden: uniqHidden(masked.hidden),
    }
  }
  const counts = {}
  for (const r of masked.visibleRecords) counts[r.type] = (counts[r.type] ?? 0) + 1
  const countText = Object.entries(counts).map(([t, n]) => `${n} × ${t}`).join(', ')
  const visibleFields = {}
  for (const [type, a] of Object.entries(masked.access)) {
    if (a.documentDenied) continue
    visibleFields[type] = a.fields.filter((f) => f.effect === 'allow').map((f) => f.field)
  }
  const fieldText = Object.entries(visibleFields)
    .map(([t, fs]) => `${t}: ${fs.length ? fs.join(', ') : 'no field'}`)
    .join('; ')
  const hiddenText = masked.hidden.length
    ? masked.hidden.map((h) => `${h.type} / ${h.field}`).join(', ')
    : 'none'
  return {
    intent: 'summary',
    answer:
      `I can see ${countText}.\nFields allowed for your role — ${fieldText}.\nFields not sent to me: ${hiddenText}.\n` +
      'You can ask for: unpaid invoices (more than 30 days overdue), totals (by client), the average margin, or a reminder draft.',
    sources: sourcesOf(masked.visibleRecords),
    hidden: uniqHidden(masked.hidden),
  }
}

/**
 * Answer a question from the masked view only.
 * @param {string} question
 * @param {ReturnType<typeof maskRecordsForRole>} masked
 * @param {Date} [now]
 */
export function answerQuestion(question, masked, now = new Date()) {
  const q = norm(question)
  let result
  if (
    /reminder|draft|remind|chase|letter|write/.test(q) &&
    /unpaid|overdue|late|invoice|reminder|draft|payment/.test(q)
  ) {
    result = overdueAnalysis(masked, `${q} reminder`, now)
    if (result.refused) result = result.refused
    else result.intent = 'reminder'
  } else if (/total|how much|sum|revenue|turnover|by client|per client/.test(q)) {
    result = totalAnalysis(masked, q)
  } else if (/margin/.test(q)) {
    result = marginAnalysis(masked)
  } else if (/unpaid|not paid|overdue|late|past due|due date|outstanding/.test(q)) {
    result = overdueAnalysis(masked, q, now)
    if (result.refused) result = result.refused
  } else if (/list|show|display|which invoices|what documents|see (the )?documents|documents/.test(q)) {
    result = listAnalysis(masked, q)
  } else {
    result = summary(masked)
  }
  return { ...result, generatedAt: now.toISOString() }
}

/** Fake invoice set used by the demo button and the tests. */
export function seedInvoiceRecords(now = new Date()) {
  const iso = (offsetDays) => {
    const d = new Date(now.getTime() + offsetDays * DAY)
    return d.toISOString().slice(0, 10)
  }
  const rows = [
    { id: 'seed-inv-1', values: { Number: 'INV-2026-041', Client: 'Martin Bakery', Amount: '€1,240', 'Issue Date': iso(-60), 'Due Date': iso(-45), Status: 'Unpaid', Margin: '38%', 'Client IBAN': 'FR76 1820 6000 9876' } },
    { id: 'seed-inv-2', values: { Number: 'INV-2026-042', Client: 'Martin Bakery', Amount: '€860', 'Issue Date': iso(-50), 'Due Date': iso(-36), Status: 'Unpaid', Margin: '41%', 'Client IBAN': 'FR76 1820 6000 9876' } },
    { id: 'seed-inv-3', values: { Number: 'INV-2026-043', Client: 'Colibri Workshop', Amount: '€2,450', 'Issue Date': iso(-40), 'Due Date': iso(-25), Status: 'Unpaid', Margin: '29%', 'Client IBAN': 'FR76 3000 4000 5555' } },
    { id: 'seed-inv-4', values: { Number: 'INV-2026-044', Client: 'Colibri Workshop', Amount: '€1,980', 'Issue Date': iso(-15), 'Due Date': iso(-1), Status: 'Unpaid', Margin: '33%', 'Client IBAN': 'FR76 3000 4000 5555' } },
    { id: 'seed-inv-5', values: { Number: 'INV-2026-045', Client: 'Morin Accounting', Amount: '€3,600', 'Issue Date': iso(-35), 'Due Date': iso(-20), Status: 'Paid', Margin: '35%', 'Client IBAN': 'FR76 1254 8000 1122' } },
    { id: 'seed-inv-6', values: { Number: 'INV-2026-046', Client: 'Sierra Grocery', Amount: '€520', 'Issue Date': iso(-5), 'Due Date': iso(25), Status: 'Pending', Margin: '45%', 'Client IBAN': 'FR76 9999 0000 3333' } },
  ]
  return rows.map((r) => ({
    id: r.id,
    type: INVOICE_TYPE,
    label: `${r.values.Number} · ${r.values.Client}`,
    values: r.values,
    createdBy: 'demo',
    createdAt: now.toISOString(),
  }))
}

export { DOCUMENTS }
