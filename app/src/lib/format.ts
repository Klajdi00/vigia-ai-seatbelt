import type { AccessEffect, PaymentStatus, RunStatus } from './api'
import type { FieldEffect } from './fields'

export const ADMIN_ROLES = ['Super Admin', 'Admin']
export const AGENT_ROLES = [...ADMIN_ROLES, 'Accountant']

export const money = (n: number) =>
  `€${n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`

export type Tone = 'good' | 'wait' | 'bad' | 'plain'

export const PAYMENT_LABEL: Record<PaymentStatus, [string, Tone]> = {
  pending: ['Waiting for approval', 'wait'],
  approved: ['Sending', 'plain'],
  paying: ['Sending', 'plain'],
  paid: ['Paid', 'good'],
  refused: ['Refused', 'bad'],
  failed: ['Failed', 'bad'],
  expired: ['Expired', 'plain'],
}

export const RUN_LABEL: Record<RunStatus, [string, Tone]> = {
  running: ['Working', 'wait'],
  done: ['Finished', 'good'],
  stopped: ['Stopped', 'bad'],
  too_many_steps: ['Ended: too many steps', 'bad'],
  budget_reached: ['Ended: AI budget reached', 'bad'],
  cut_short: ['Ended: answer cut short', 'bad'],
  error: ['Ended: AI unavailable', 'bad'],
}

export const EFFECT_LABEL: Record<FieldEffect | AccessEffect, string> = {
  allow: 'Shown',
  mask: 'Masked',
  deny: 'Hidden',
  approval: 'Needs approval',
}

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString()

/** Time for today, day and time otherwise. */
export function when(iso: string, now = new Date()): string {
  const d = new Date(iso)
  const time = d.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
  })
  if (sameDay(d, now)) return time
  const day = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  return `${day}, ${time}`
}

/** A plain date such as 2026-12-30, or the original text if it isn't one. */
export function day(value?: string): string {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

export function minutesLeft(iso: string | null, now = Date.now()): string {
  if (!iso) return ''
  const m = Math.ceil((new Date(iso).getTime() - now) / 60_000)
  return m > 0 ? `${m} min left` : 'expired'
}

const ERRORS: Record<string, string> = {
  ai_is_stopped: 'The AI is stopped. Resume it first.',
  already_running: 'The AI is already working on a task.',
  already_decided: 'Someone already decided this one.',
  another_person_must_decide:
    'You asked for this or added the invoice, so another admin has to decide.',
  invoice_fields_required: 'Fill in every field.',
  invalid_amount: 'Write the amount like 1,240.50, in euros.',
  invalid_due_date: 'Choose a real due date.',
  invalid_iban: 'This account number is not valid. Check each character.',
  invoice_exists: 'This supplier invoice is already here.',
  admin_only: 'Only an admin can do this.',
  change_already_waiting:
    'Another change is waiting. Confirm or drop it first.',
  limits_out_of_order:
    'The limits must go up in order: automatic, per payment, per day.',
  invalid_limit: 'Use whole amounts between 0 and 1,000,000.',
  test_already_running:
    'A hack test is already running. Try again in a moment.',
  unknown_change: 'This change was already handled.',
  email_exists: 'Someone with this email already has an account.',
  email_and_password_min_12_required:
    'Enter an email and a password of at least 12 characters.',
  rate_limited: 'Too many requests. Wait a minute and try again.',
  deposit_role_forbidden: 'Your role cannot add documents.',
}

export function errorText(e: unknown): string {
  const code = (e as { code?: string } | null)?.code
  if (code) return ERRORS[code] ?? `The server refused this (${code}).`
  return "Can't reach the VIGIA server. Try again in a moment."
}

/** One CSV line. Leading = + - @ are neutralised so a sheet can't run them. */
export function csvLine(cells: (string | number)[]): string {
  return cells
    .map((c) => {
      const text = String(c)
      const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
      return `"${safe.replace(/"/g, '""')}"`
    })
    .join(',')
}
