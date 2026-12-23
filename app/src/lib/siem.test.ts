import { describe, expect, it } from 'vitest'
import {
  buildTimeline,
  correlateAlerts,
  evaluateDetections,
  normalizeEvent,
  seedEvents,
  tacticCounts,
  type AgentEvent,
} from './siem'

const base = new Date('2026-12-21T14:00:00.000Z')
function evt(
  partial: Partial<AgentEvent> &
    Pick<AgentEvent, 'actorRole' | 'action' | 'data'>
) {
  return normalizeEvent({ timestamp: base.toISOString(), ...partial })
}

describe('SIEM detections', () => {
  it('alerts on repeated denials by same role', () => {
    const events = [0, 2, 4].map((min, i) =>
      evt({
        id: `e${i}`,
        timestamp: new Date(base.getTime() + min * 60_000).toISOString(),
        actorRole: 'HR',
        action: 'View',
        data: 'Payslips (detail)',
        decision: 'deny',
        detail: 'Rule r3 applied',
      })
    )
    const alerts = evaluateDetections(events)
    expect(alerts[0].ruleId).toBe('d1')
    expect(alerts[0].severity).toBe('high')
    expect(alerts[0].count).toBe(3)
  })

  it('keeps the alert when an older or later refusal is outside the window', () => {
    const events = [0, 60, 62, 64, 200].map((min, i) =>
      evt({
        id: `e${i}`,
        timestamp: new Date(base.getTime() + min * 60_000).toISOString(),
        actorRole: 'AI Agent',
        action: 'Pay',
        data: 'Supplier Invoices',
        decision: 'deny',
      })
    )
    const [alert] = evaluateDetections(events)
    expect(alert.ruleId).toBe('d1')
    expect(alert.eventIds).toEqual(['e1', 'e2', 'e3'])
  })

  it('does not alert below threshold or outside window', () => {
    const events = [0, 60].map((min, i) =>
      evt({
        id: `e${i}`,
        timestamp: new Date(base.getTime() + min * 60_000).toISOString(),
        actorRole: 'HR',
        action: 'View',
        data: 'X',
        decision: 'deny',
        detail: 'Rule r3 applied',
      })
    )
    expect(evaluateDetections(events)).toHaveLength(0)
  })

  it('alerts on sensitive approval and default-deny probing', () => {
    const events = [
      evt({
        id: 'a',
        actorRole: 'Sales',
        action: 'Export',
        data: 'Sales Margins',
        decision: 'approval',
        detail: 'Rule r8 applied',
      }),
      evt({
        id: 'b',
        actorRole: 'HR',
        action: 'Export',
        data: 'Payroll',
        decision: 'deny',
        detail: 'No active rule: denied by default',
      }),
      evt({
        id: 'c',
        actorRole: 'HR',
        action: 'Send',
        data: 'Payroll',
        decision: 'deny',
        detail: 'No active rule: denied by default',
      }),
    ]
    const ids = evaluateDetections(events).map((a) => a.ruleId)
    expect(ids).toContain('d3')
    expect(ids).toContain('d2')
  })

  it('correlates rule disabled then access allowed as critical', () => {
    const events = [
      evt({
        id: 'r',
        type: 'rule_change',
        actorRole: 'Super Admin',
        action: 'Edit',
        data: 'Rule r3',
        decision: 'rule',
        detail: 'Rule r3 disabled',
      }),
      evt({
        id: 'x',
        timestamp: new Date(base.getTime() + 5 * 60_000).toISOString(),
        actorRole: 'HR',
        action: 'View',
        data: 'Payslips (detail)',
        decision: 'allow',
        detail: 'Rule r3 applied',
      }),
    ]
    const alerts = evaluateDetections(events)
    expect(alerts[0].ruleId).toBe('d4')
    expect(alerts[0].severity).toBe('critical')
    expect(alerts[0].tactic).toBe('Defense Evasion')
  })

  it('seed events produce live alerts, timeline and tactic counts', () => {
    const events = seedEvents(base)
    const alerts = evaluateDetections(events)
    expect(alerts.length).toBeGreaterThan(0)
    expect(correlateAlerts(alerts).length).toBeGreaterThan(0)
    expect(buildTimeline(events).reduce((s, b) => s + b.deny, 0)).toBe(3)
    expect(
      tacticCounts(alerts).find((t) => t.tactic === 'Exfiltration')?.count
    ).toBe(1)
  })
})
