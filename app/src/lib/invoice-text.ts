// Finds the fields of an invoice in its plain text, in English or French.
// It only suggests: a person checks every value before anything is saved.
// When it isn't sure, it leaves the field empty instead of guessing.

export type InvoiceField =
  'Number' | 'Supplier' | 'Amount' | 'Due Date' | 'Supplier IBAN'
export type InvoiceDraft = Partial<Record<InvoiceField, string>>

const IBAN_LENGTH: Record<string, number> = {
  AL: 28, AT: 20, BE: 16, BG: 22, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18,
  EE: 20, ES: 24, FI: 18, FR: 27, GB: 22, GR: 27, HR: 21, HU: 28, IE: 22,
  IT: 27, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MT: 31, NL: 18, NO: 15,
  PL: 28, PT: 25, RO: 24, SE: 24, SI: 19, SK: 24, SM: 27,
} // prettier-ignore

/** The check digits every IBAN carries: catches a mistyped or misread one. */
export function isIban(value: string): boolean {
  const s = value.replace(/\s/g, '').toUpperCase()
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false
  let rest = 0
  for (const c of s.slice(4) + s.slice(0, 4))
    for (const d of String(parseInt(c, 36))) rest = (rest * 10 + +d) % 97
  return rest === 1
}

function findIbans(text: string): string[] {
  const found = new Set<string>()
  for (const m of text.matchAll(/\b([A-Z]{2})\d{2}(?=[ A-Z0-9])/g)) {
    const size = IBAN_LENGTH[m[1]]
    const s = text
      .slice(m.index, m.index + 60)
      .split('\n')[0]
      .replace(/ /g, '')
      .slice(0, size)
    if (size && s.length === size && isIban(s))
      found.add(s.replace(/(.{4})(?=.)/g, '$1 '))
  }
  return [...found]
}

/** "1 234,50", "1.234,50" or "1,234.50" as a number; null when unclear. */
function toNumber(raw: string): number | null {
  // "2027 600,00" is a date next to an amount, not one big number.
  if (!/^(?:\d{1,3}(?:[\s.,]\d{3})+|\d+)(?:[.,]\d{2})?$/.test(raw.trim()))
    return null
  const s = raw.replace(/[\s\u00a0\u202f]/g, '')
  const m = s.match(/^(\d{1,3}(?:[.,]?\d{3})*|\d+)(?:[.,](\d{2}))?$/)
  if (!m) return null
  return Number(`${m[1].replace(/[.,]/g, '')}.${m[2] ?? '0'}`)
}
const AMOUNT =
  /(?:€|EUR)\s?(\d[\d.,\s]*\d|\d)|(\d[\d.,\s]*\d|\d)\s?(?:€|EUR\b)/gi

const CREDIT_NOTE =
  /credit note|note de cr[ée]dit|facture d[’' ]avoir|^\s*avoir\b/im

/** NaN for "-€500" or "(€500)": money owed to us, not a payment to make. */
function amountsIn(line: string): number[] {
  return [...line.matchAll(AMOUNT)]
    .map((m) =>
      /[-−–(]\s*$/.test(line.slice(0, m.index)) ? NaN : toNumber(m[1] ?? m[2])
    )
    .filter((n): n is number => n !== null && n !== 0)
}

const MONTHS = [
  /^jan/, /^f[eé]v|^feb/, /^mar/, /^avr|^apr/, /^mai|^may/, /^juin|^june?$/,
  /^juil|^jul/, /^ao[uû]|^aug/, /^sep/, /^oct/, /^nov/, /^d[eé]c/,
] // prettier-ignore

function dateIn(text: string): string | undefined {
  let y: number, m: number, d: number
  let x = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/)
  if (x) [y, m, d] = [+x[1], +x[2], +x[3]]
  else if ((x = text.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/)))
    [d, m, y] = [+x[1], +x[2], +x[3]] // Day first, as in Europe.
  else {
    x = text.match(
      /\b(\d{1,2})(?:er|st|nd|rd|th)?\s+(\p{L}{3,})\.?,?\s+(\d{4})\b/iu
    )
    const us = x
      ? null
      : text.match(/\b(\p{L}{3,})\.?\s+(\d{1,2}),?\s+(\d{4})\b/iu)
    const [day, month, year] = x
      ? [x[1], x[2], x[3]]
      : us
        ? [us[2], us[1], us[3]]
        : []
    if (!month || !day || !year) return undefined
    m = MONTHS.findIndex((re) => re.test(month.toLowerCase())) + 1
    ;[d, y] = [+day, +year]
  }
  const real = new Date(Date.UTC(y, m - 1, d))
  if (!m || real.getUTCMonth() !== m - 1 || real.getUTCDate() !== d)
    return undefined
  return real.toISOString().slice(0, 10)
}

// Strongest wording first: what is left to pay beats a plain total.
const TOTALS = [
  /net [àa] payer|reste [àa] payer|amount due|balance due|total due|montant d[ûu]/i,
  /total\s*\(?\s*(?:ttc|t\.t\.c|incl)|grand total/i,
  /^\s*(?:total|montant total)\b(?!.*\b(?:ht|h\.t|excl|hors)\b)/i,
]
const DUE =
  /due date|payment due|pay by|due (?:on|by)|[ée]ch[ée]ance|[àa] r[ée]gler (?:avant|le)|payable (?:avant|le|by)/i
const NUMBER =
  /(?:invoice|facture)\s*(?:number|num[ée]ro|no\.?|n\s?[°ºo]\.?|#|ref\.?)?\s*[:#]?\s*([A-Z0-9][A-Z0-9\-_/.]*\d[A-Z0-9\-_/]*)/i
const NOT_A_NAME =
  /invoice|facture|\bdate\b|page|total|iban|bill to|factur[ée] [àa]|client|@|www\.|https?:|\d{4,}|^\W*$/i

/** The value may sit on the label's own line or on the next one. */
function near<T>(
  lines: string[],
  label: RegExp,
  read: (s: string) => T | undefined
) {
  const out: T[] = []
  lines.forEach((line, i) => {
    const at = line.search(label)
    if (at < 0) return
    const v = read(line.slice(at)) ?? read(lines[i + 1] ?? '')
    if (v !== undefined) out.push(v)
  })
  return out
}
const only = <T>(values: T[]) =>
  new Set(values).size === 1 ? values[0] : undefined

export function readInvoiceText(lines: string[]): InvoiceDraft {
  const clean = lines
    // No real invoice needs longer lines, and very long ones are slow to read.
    .map((l) =>
      l
        .slice(0, 500)
        .replace(/[\s\u00a0\u202f]+/g, ' ')
        .trim()
    )
    .filter(Boolean)
  const text = clean.join('\n')
  const draft: InvoiceDraft = {}
  const put = (k: InvoiceField, v?: string) => {
    if (v) draft[k] = v
  }
  put(
    'Number',
    only(near(clean, /invoice|facture/i, (s) => s.match(NUMBER)?.[1]))
  )
  for (const label of CREDIT_NOTE.test(text) ? [] : TOTALS) {
    const found = near(clean, label, (s) => amountsIn(s).pop())
    if (!found.length) continue
    const n = only(found)
    put(
      'Amount',
      n
        ? `€${n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0 })}`
        : undefined
    )
    break
  }
  put('Due Date', only(near(clean, DUE, dateIn)))
  // Two different accounts on one invoice is a warning sign: leave it empty.
  put('Supplier IBAN', only(findIbans(text)))
  put(
    'Supplier',
    clean
      .slice(0, 6)
      .find((l) => l.length <= 60 && /\p{L}{2}/u.test(l) && !NOT_A_NAME.test(l))
  )
  return draft
}
