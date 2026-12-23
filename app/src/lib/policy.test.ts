import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RULES,
  evaluatePolicy,
  nextRuleId,
  upsertRule,
  type PolicyRule,
} from './policy'

describe('evaluatePolicy', () => {
  it('denies HR payroll detail while allowing payroll staff and super admin', () => {
    const request = { data: 'Payslips (detail)', action: 'View' }
    expect(
      evaluatePolicy(DEFAULT_RULES, { ...request, role: 'HR' }).effect
    ).toBe('deny')
    expect(
      evaluatePolicy(DEFAULT_RULES, { ...request, role: 'Payroll' }).effect
    ).toBe('allow')
    expect(
      evaluatePolicy(DEFAULT_RULES, {
        ...request,
        role: 'Super Admin',
      }).effect
    ).toBe('allow')
  })

  it('defaults to deny when no enabled rule matches', () => {
    const decision = evaluatePolicy(DEFAULT_RULES, {
      role: 'Sales',
      data: 'Payslips (detail)',
      action: 'View',
    })
    expect(decision.effect).toBe('deny')
    expect(decision.defaultDeny).toBe(true)
  })

  it('ignores disabled rules', () => {
    const rules = DEFAULT_RULES.map((rule) =>
      rule.id === 'r2' ? { ...rule, enabled: false } : rule
    )
    expect(
      evaluatePolicy(rules, {
        role: 'Payroll',
        data: 'Payslips (detail)',
        action: 'View',
      }).defaultDeny
    ).toBe(true)
  })

  it('applies deny > approval > allow precedence', () => {
    const base: PolicyRule = {
      id: 'a',
      role: 'HR',
      data: 'X',
      action: 'View',
      effect: 'allow',
      enabled: true,
    }
    const rules: PolicyRule[] = [
      base,
      { ...base, id: 'b', effect: 'approval' },
      { ...base, id: 'c', effect: 'deny' },
    ]
    const decision = evaluatePolicy(rules, {
      role: 'HR',
      data: 'X',
      action: 'View',
    })
    expect(decision.effect).toBe('deny')
    expect(decision.matchedRuleIds).toEqual(['a', 'b', 'c'])
    expect(
      evaluatePolicy(rules.slice(0, 2), {
        role: 'HR',
        data: 'X',
        action: 'View',
      }).effect
    ).toBe('approval')
  })

  it('requires approval for sales margin export', () => {
    expect(
      evaluatePolicy(DEFAULT_RULES, {
        role: 'Sales',
        data: 'Sales Margins',
        action: 'Export',
      }).effect
    ).toBe('approval')
  })
})

describe('rule helpers', () => {
  it('upserts and generates unused ids', () => {
    const rule: PolicyRule = {
      id: 'r11',
      role: 'HR',
      data: 'X',
      action: 'View',
      effect: 'allow',
      enabled: true,
    }
    expect(upsertRule(DEFAULT_RULES, rule)).toHaveLength(11)
    expect(
      upsertRule(DEFAULT_RULES, { ...DEFAULT_RULES[0], enabled: false })[0]
        .enabled
    ).toBe(false)
    expect(nextRuleId(DEFAULT_RULES)).toBe('r11')
  })
})
