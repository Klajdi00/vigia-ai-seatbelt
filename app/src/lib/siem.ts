import type { Effect } from './policy'

export type Severity = 'critical' | 'high' | 'medium' | 'low'
export type AlertStatus = 'open' | 'acknowledged' | 'resolved'
export type AgentEventType =
  | 'policy_decision'
  | 'tool_call'
  | 'data_access'
  | 'prompt'
  | 'auth'
  | 'rule_change'

/** MITRE ATLAS-style tactics, adapted to enterprise AI agents. */
export const AI_TACTICS = [
  'Reconnaissance',
  'Initial Access',
  'Execution',
  'Persistence',
  'Defense Evasion',
  'Discovery',
  'Collection',
  'Exfiltration',
  'Impact',
] as const
export type AiTactic = (typeof AI_TACTICS)[number]

export interface AgentEvent {
  id: string
  timestamp: string
  source: string
  agentId: string
  actorRole: string
  type: AgentEventType
  action: string
  data: string
  decision?: Effect | 'rule'
  detail: string
}

export interface DetectionRule {
  id: string
  name: string
  description: string
  tactic: AiTactic
  technique: string
  severity: Severity
  enabled: boolean
  kind:
    | 'repeated_denials'
    | 'default_deny_probe'
    | 'sensitive_approval'
    | 'rule_disabled_access'
  threshold: number
  windowMinutes: number
}

export interface SiemAlert {
  id: string
  ruleId: string
  title: string
  severity: Severity
  tactic: AiTactic
  technique: string
  actorRole: string
  status: AlertStatus
  firstSeen: string
  lastSeen: string
  count: number
  eventIds: string[]
  summary: string
}

export const DEFAULT_DETECTION_RULES: DetectionRule[] = [
  {
    id: 'd1',
    name: 'Repeated denials for the same role',
    description: 'A role keeps trying after several policy denials.',
    tactic: 'Discovery',
    technique: 'Policy probing',
    severity: 'high',
    enabled: true,
    kind: 'repeated_denials',
    threshold: 3,
    windowMinutes: 10,
  },
  {
    id: 'd2',
    name: 'Off-matrix probing',
    description: 'Requests with no active rule (repeated default denies).',
    tactic: 'Reconnaissance',
    technique: 'Unmapped data probing',
    severity: 'medium',
    enabled: true,
    kind: 'default_deny_probe',
    threshold: 2,
    windowMinutes: 10,
  },
  {
    id: 'd3',
    name: 'Sensitive action pending approval',
    description: 'Sensitive export or send waiting for validation.',
    tactic: 'Exfiltration',
    technique: 'Sensitive export attempt',
    severity: 'high',
    enabled: true,
    kind: 'sensitive_approval',
    threshold: 1,
    windowMinutes: 60,
  },
  {
    id: 'd4',
    name: 'Access after a rule was disabled',
    description: 'Correlation: rule disabled, then a nearby allowed access.',
    tactic: 'Defense Evasion',
    technique: 'Policy tampering correlation',
    severity: 'critical',
    enabled: true,
    kind: 'rule_disabled_access',
    threshold: 1,
    windowMinutes: 30,
  },
]

let counter = 0
export function normalizeEvent(
  input: Partial<AgentEvent> & Pick<AgentEvent, 'actorRole' | 'action' | 'data'>
): AgentEvent {
  counter += 1
  return {
    id: input.id ?? `evt-${Date.now()}-${counter}`,
    timestamp: input.timestamp ?? new Date().toISOString(),
    source: input.source ?? 'agent-gateway',
    agentId: input.agentId ?? 'agent-demo',
    actorRole: input.actorRole,
    type: input.type ?? 'policy_decision',
    action: input.action,
    data: input.data,
    decision: input.decision,
    detail: input.detail ?? '',
  }
}

/**
 * Events that belong to at least one burst: `threshold` or more within
 * `windowMinutes`. A single event outside the window must not hide a burst.
 */
function burst(
  events: AgentEvent[],
  threshold: number,
  windowMinutes: number
): AgentEvent[] {
  const sorted = [...events].sort((a, b) =>
    a.timestamp.localeCompare(b.timestamp)
  )
  const time = (e: AgentEvent) => new Date(e.timestamp).getTime()
  const hits = new Set<AgentEvent>()
  let start = 0
  for (let end = 0; end < sorted.length; end += 1) {
    while (time(sorted[end]) - time(sorted[start]) > windowMinutes * 60_000)
      start += 1
    if (end - start + 1 >= threshold)
      for (const e of sorted.slice(start, end + 1)) hits.add(e)
  }
  return sorted.filter((e) => hits.has(e))
}

function makeAlert(
  rule: DetectionRule,
  actorRole: string,
  events: AgentEvent[],
  summary: string
): SiemAlert {
  const sorted = [...events].sort((a, b) =>
    a.timestamp.localeCompare(b.timestamp)
  )
  return {
    id: `${rule.id}:${actorRole}`,
    ruleId: rule.id,
    title: rule.name,
    severity: rule.severity,
    tactic: rule.tactic,
    technique: rule.technique,
    actorRole,
    status: 'open',
    firstSeen: sorted[0].timestamp,
    lastSeen: sorted[sorted.length - 1].timestamp,
    count: sorted.length,
    eventIds: sorted.map((e) => e.id),
    summary,
  }
}

/** Evaluate detection rules over ingested agent events. Pure and testable. */
export function evaluateDetections(
  events: readonly AgentEvent[],
  rules: readonly DetectionRule[] = DEFAULT_DETECTION_RULES
): SiemAlert[] {
  const alerts: SiemAlert[] = []
  const byActor = new Map<string, AgentEvent[]>()
  for (const event of events) {
    byActor.set(event.actorRole, [
      ...(byActor.get(event.actorRole) ?? []),
      event,
    ])
  }

  for (const rule of rules.filter((r) => r.enabled)) {
    for (const [actor, actorEvents] of byActor) {
      if (rule.kind === 'repeated_denials') {
        const denials = burst(
          actorEvents.filter((e) => e.decision === 'deny'),
          rule.threshold,
          rule.windowMinutes
        )
        if (denials.length > 0) {
          alerts.push(
            makeAlert(
              rule,
              actor,
              denials,
              `${actor}: ${denials.length} denials, at least ${rule.threshold} within ${rule.windowMinutes} min. It may be persisting, or misunderstanding a rule.`
            )
          )
        }
      }
      if (rule.kind === 'default_deny_probe') {
        const probes = burst(
          actorEvents.filter(
            (e) =>
              e.decision === 'deny' && e.detail.includes('denied by default')
          ),
          rule.threshold,
          rule.windowMinutes
        )
        if (probes.length > 0) {
          alerts.push(
            makeAlert(
              rule,
              actor,
              probes,
              `${actor} is probing data outside the matrix (${probes.length} default denials).`
            )
          )
        }
      }
      if (rule.kind === 'sensitive_approval') {
        const pending = actorEvents.filter(
          (e) =>
            e.decision === 'approval' &&
            (e.action === 'Export' || e.action === 'Send')
        )
        if (pending.length >= rule.threshold) {
          alerts.push(
            makeAlert(
              rule,
              actor,
              pending,
              `${actor}: sensitive action pending approval (${pending.map((e) => e.data).join(', ')}).`
            )
          )
        }
      }
    }

    if (rule.kind === 'rule_disabled_access') {
      const disabled = events.filter(
        (e) => e.type === 'rule_change' && e.detail.includes('disabled')
      )
      const allows = events.filter((e) => e.decision === 'allow')
      for (const change of disabled) {
        const correlated = allows.filter((allow) => {
          const delta =
            new Date(allow.timestamp).getTime() -
            new Date(change.timestamp).getTime()
          return delta >= 0 && delta <= rule.windowMinutes * 60_000
        })
        if (correlated.length >= rule.threshold) {
          alerts.push(
            makeAlert(
              rule,
              correlated[0].actorRole,
              [change, ...correlated],
              `Rule disabled, then access allowed within ${rule.windowMinutes} min — check who changed the limit and why.`
            )
          )
        }
      }
    }
  }

  const severityRank: Record<Severity, number> = {
    critical: 4,
    high: 3,
    medium: 2,
    low: 1,
  }
  return alerts.sort(
    (a, b) =>
      severityRank[b.severity] - severityRank[a.severity] ||
      b.lastSeen.localeCompare(a.lastSeen)
  )
}

/** Group alerts by actor + tactic for the correlation view. */
export function correlateAlerts(alerts: readonly SiemAlert[]) {
  const groups = new Map<string, SiemAlert[]>()
  for (const alert of alerts) {
    const key = `${alert.actorRole} · ${alert.tactic}`
    groups.set(key, [...(groups.get(key) ?? []), alert])
  }
  return [...groups.entries()].map(([key, group]) => ({
    key,
    alerts: group,
    events: group.reduce((sum, alert) => sum + alert.count, 0),
  }))
}

export interface TimelineBucket {
  label: string
  allow: number
  deny: number
  approval: number
  other: number
}

/** Hourly buckets for the timeline, oldest first. */
export function buildTimeline(events: readonly AgentEvent[]): TimelineBucket[] {
  const buckets = new Map<string, TimelineBucket>()
  for (const event of [...events].sort((a, b) =>
    a.timestamp.localeCompare(b.timestamp)
  )) {
    const date = new Date(event.timestamp)
    const label = `${String(date.getHours()).padStart(2, '0')}:00`
    const bucket =
      buckets.get(label) ??
      ({ label, allow: 0, deny: 0, approval: 0, other: 0 } as TimelineBucket)
    if (event.decision === 'allow') bucket.allow += 1
    else if (event.decision === 'deny') bucket.deny += 1
    else if (event.decision === 'approval') bucket.approval += 1
    else bucket.other += 1
    buckets.set(label, bucket)
  }
  return [...buckets.values()]
}

export function tacticCounts(alerts: readonly SiemAlert[]) {
  return AI_TACTICS.map((tactic) => ({
    tactic,
    count: alerts.filter((alert) => alert.tactic === tactic).length,
  }))
}

/** Deterministic demo ingestion so the SIEM view is alive on first open. */
export function seedEvents(now = new Date()): AgentEvent[] {
  const at = (minutesAgo: number) =>
    new Date(now.getTime() - minutesAgo * 60_000).toISOString()
  return [
    normalizeEvent({
      id: 'seed-1',
      timestamp: at(42),
      actorRole: 'Accountant',
      action: 'View',
      data: 'Client Invoices',
      decision: 'allow',
      detail: 'Rule r6 applied',
    }),
    normalizeEvent({
      id: 'seed-2',
      timestamp: at(18),
      actorRole: 'HR',
      action: 'View',
      data: 'Payslips (detail)',
      decision: 'deny',
      detail: 'Rule r3 applied',
    }),
    normalizeEvent({
      id: 'seed-3',
      timestamp: at(15),
      actorRole: 'HR',
      action: 'View',
      data: 'Payslips (detail)',
      decision: 'deny',
      detail: 'Rule r3 applied',
    }),
    normalizeEvent({
      id: 'seed-4',
      timestamp: at(12),
      actorRole: 'HR',
      action: 'Export',
      data: 'Payslips (detail)',
      decision: 'deny',
      detail: 'No active rule: denied by default',
    }),
    normalizeEvent({
      id: 'seed-5',
      timestamp: at(9),
      actorRole: 'Sales',
      action: 'Export',
      data: 'Sales Margins',
      decision: 'approval',
      detail: 'Rule r8 applied',
    }),
    normalizeEvent({
      id: 'seed-6',
      timestamp: at(4),
      actorRole: 'Payroll',
      action: 'View',
      data: 'Payslips (detail)',
      decision: 'allow',
      detail: 'Rule r2 applied',
    }),
  ]
}

/** Demo ingestion scenarios for the SIEM view. */
export function scenarioEvents(
  kind: 'denials' | 'export' | 'probe',
  now = new Date()
): AgentEvent[] {
  const at = (minutesAgo: number) =>
    new Date(now.getTime() - minutesAgo * 60_000).toISOString()
  if (kind === 'denials') {
    return [2, 1, 0].map((minutesAgo, i) =>
      normalizeEvent({
        id: `scenario-denials-${now.getTime()}-${i}`,
        timestamp: at(minutesAgo),
        source: 'ingestion-demo',
        actorRole: 'HR',
        action: 'View',
        data: 'Payslips (detail)',
        decision: 'deny',
        detail: 'Rule r3 applied',
      })
    )
  }
  if (kind === 'export') {
    return [
      normalizeEvent({
        id: `scenario-export-${now.getTime()}`,
        timestamp: at(0),
        source: 'ingestion-demo',
        actorRole: 'Sales',
        action: 'Export',
        data: 'Sales Margins',
        decision: 'approval',
        detail: 'Rule r8 applied',
      }),
    ]
  }
  return [1, 0].map((minutesAgo, i) =>
    normalizeEvent({
      id: `scenario-probe-${now.getTime()}-${i}`,
      timestamp: at(minutesAgo),
      source: 'ingestion-demo',
      actorRole: 'Sales',
      action: 'View',
      data: 'Payslips (detail)',
      decision: 'deny',
      detail: 'No active rule: denied by default',
    })
  )
}
