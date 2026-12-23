export type Effect = 'allow' | 'deny' | 'approval'

export interface PolicyRule {
  id: string
  role: string
  data: string
  action: string
  effect: Effect
  enabled: boolean
}

export interface PolicyRequest {
  role: string
  data: string
  action: string
}

export interface PolicyDecision {
  effect: Effect
  reason: string
  matchedRuleIds: string[]
  defaultDeny: boolean
}

export const ROLES = [
  'Super Admin',
  'Payroll',
  'HR',
  'Accountant',
  'Sales',
] as const

export const DATASETS = [
  'Payslips (detail)',
  'Payslips (summary)',
  'Client Invoices',
  'Sales Margins',
  'Employee Records',
] as const

export const ACTIONS = ['View', 'Export', 'Send', 'Edit'] as const

export const DEFAULT_RULES: PolicyRule[] = [
  {
    id: 'r1',
    role: 'Super Admin',
    data: 'Payslips (detail)',
    action: 'View',
    effect: 'allow',
    enabled: true,
  },
  {
    id: 'r2',
    role: 'Payroll',
    data: 'Payslips (detail)',
    action: 'View',
    effect: 'allow',
    enabled: true,
  },
  {
    id: 'r3',
    role: 'HR',
    data: 'Payslips (detail)',
    action: 'View',
    effect: 'deny',
    enabled: true,
  },
  {
    id: 'r4',
    role: 'HR',
    data: 'Payslips (summary)',
    action: 'View',
    effect: 'allow',
    enabled: true,
  },
  {
    id: 'r5',
    role: 'HR',
    data: 'Employee Records',
    action: 'View',
    effect: 'allow',
    enabled: true,
  },
  {
    id: 'r6',
    role: 'Accountant',
    data: 'Client Invoices',
    action: 'View',
    effect: 'allow',
    enabled: true,
  },
  {
    id: 'r7',
    role: 'Accountant',
    data: 'Payslips (detail)',
    action: 'View',
    effect: 'deny',
    enabled: true,
  },
  {
    id: 'r8',
    role: 'Sales',
    data: 'Sales Margins',
    action: 'Export',
    effect: 'approval',
    enabled: true,
  },
  {
    id: 'r9',
    role: 'Sales',
    data: 'Client Invoices',
    action: 'Send',
    effect: 'approval',
    enabled: true,
  },
  {
    id: 'r10',
    role: 'Payroll',
    data: 'Payslips (detail)',
    action: 'Send',
    effect: 'approval',
    enabled: true,
  },
]

const PRECEDENCE: Record<Effect, number> = { deny: 3, approval: 2, allow: 1 }

/**
 * Exact-match policy evaluation.
 * Precedence when several enabled rules match: deny > approval > allow.
 * No enabled match means default deny — the agent must show nothing.
 */
export function evaluatePolicy(
  rules: readonly PolicyRule[],
  request: PolicyRequest
): PolicyDecision {
  const matched = rules.filter(
    (rule) =>
      rule.enabled &&
      rule.role === request.role &&
      rule.data === request.data &&
      rule.action === request.action
  )

  if (matched.length === 0) {
    return {
      effect: 'deny',
      reason: 'No active rule: denied by default',
      matchedRuleIds: [],
      defaultDeny: true,
    }
  }

  const winner = [...matched].sort(
    (a, b) => PRECEDENCE[b.effect] - PRECEDENCE[a.effect]
  )[0]

  return {
    effect: winner.effect,
    reason:
      matched.length > 1
        ? `Rule ${winner.id} applied (${winner.effect} takes precedence over ${matched.length} rules)`
        : `Rule ${winner.id} applied`,
    matchedRuleIds: matched.map((rule) => rule.id),
    defaultDeny: false,
  }
}

export function isPolicyRule(value: unknown): value is PolicyRule {
  if (!value || typeof value !== 'object') return false
  const rule = value as Record<string, unknown>
  return (
    typeof rule.id === 'string' &&
    typeof rule.role === 'string' &&
    typeof rule.data === 'string' &&
    typeof rule.action === 'string' &&
    (rule.effect === 'allow' ||
      rule.effect === 'deny' ||
      rule.effect === 'approval') &&
    typeof rule.enabled === 'boolean'
  )
}

export function upsertRule(
  rules: readonly PolicyRule[],
  rule: PolicyRule
): PolicyRule[] {
  const index = rules.findIndex((item) => item.id === rule.id)
  if (index === -1) return [...rules, rule]
  return rules.map((item, i) => (i === index ? rule : item))
}

export function nextRuleId(rules: readonly PolicyRule[]): string {
  let n = rules.length + 1
  while (rules.some((rule) => rule.id === `r${n}`)) n += 1
  return `r${n}`
}
