import { describe, expect, it } from 'vitest'
import { DEFAULT_FIELD_RULES, evaluateDocument, maskValue } from './fields'

describe('field-level partial access', () => {
  it('customer service: payroll document denied entirely', () => {
    const result = evaluateDocument(
      DEFAULT_FIELD_RULES,
      'Customer Service',
      'Payslips'
    )
    expect(result.documentDenied).toBe(true)
    expect(result.visible).toBe(0)
  })

  it('admin: sees payslip but salaries masked, rest allowed', () => {
    const result = evaluateDocument(
      DEFAULT_FIELD_RULES,
      'Admin',
      'Payslips'
    )
    expect(result.documentDenied).toBe(false)
    const byField = Object.fromEntries(result.fields.map((f) => [f.field, f]))
    expect(byField['Name'].display).toBe('Marie Dupont')
    expect(byField['Net Salary'].effect).toBe('mask')
    expect(byField['Net Salary'].display).not.toContain('3')
    expect(byField['IBAN'].effect).toBe('mask')
    expect(result.visible).toBeGreaterThan(0)
    expect(result.masked).toBe(3)
  })

  it('super admin and payroll keep full access', () => {
    for (const role of ['Super Admin', 'Payroll']) {
      const result = evaluateDocument(
        DEFAULT_FIELD_RULES,
        role,
        'Payslips'
      )
      expect(result.masked).toBe(0)
      expect(result.hidden).toBe(0)
      expect(result.visible).toBe(result.fields.length)
    }
  })

  it('HR: identity visible, money masked, IBAN hidden', () => {
    const result = evaluateDocument(DEFAULT_FIELD_RULES, 'HR', 'Payslips')
    const byField = Object.fromEntries(result.fields.map((f) => [f.field, f]))
    expect(byField['Name'].effect).toBe('allow')
    expect(byField['Gross Salary'].effect).toBe('mask')
    expect(byField['IBAN'].effect).toBe('deny')
    expect(byField['IBAN'].display).toBe('')
  })

  it('unknown role/document defaults to hidden', () => {
    expect(
      evaluateDocument(DEFAULT_FIELD_RULES, 'Intern', 'Payslips')
        .documentDenied
    ).toBe(true)
    expect(
      evaluateDocument(DEFAULT_FIELD_RULES, 'HR', 'Unknown document')
        .documentDenied
    ).toBe(true)
  })

  it('approval field is pending, not shown', () => {
    const result = evaluateDocument(
      DEFAULT_FIELD_RULES,
      'Accountant',
      'Payslips'
    )
    const net = result.fields.find((f) => f.field === 'Net Salary')
    expect(net?.effect).toBe('approval')
    expect(net?.display).not.toContain('3,012')
  })

  it('maskValue removes readable characters', () => {
    expect(maskValue('€3,012')).not.toMatch(/[0-9]/)
  })
})

describe('expansion beyond payroll', () => {
  const cases: Array<[string, string, string, string]> = [
    ['Customer Service', 'CRM Clients', 'Annual Revenue', 'deny'],
    ['Sales', 'CRM Clients', 'Internal Notes', 'mask'],
    ['Admin', 'Contracts', 'Amount', 'mask'],
    ['Sales', 'Contracts', 'Penalty Clause', 'approval'],
    ['HR', 'Health / HR Records', 'Medical Reason', 'deny'],
    ['Support', 'Support Tickets', 'Shared Password', 'deny'],
    ['Developer', 'Code / Secrets', 'API Key', 'mask'],
    ['Developer', 'Code / Secrets', 'Deployment Token', 'deny'],
    ['Admin', 'Finance / Treasury', 'Balance', 'mask'],
    ['Sales', 'Finance / Treasury', 'Balance', 'deny'],
    ['Customer Service', 'Emails', 'Personal File', 'deny'],
  ]
  it.each(cases)('%s / %s / %s = %s', (role, doc, field, effect) => {
    const r = evaluateDocument(DEFAULT_FIELD_RULES, role, doc)
    expect(r.fields.find((f) => f.field === field)?.effect).toBe(effect)
  })
  it('partial access keeps rest usable in every new document', () => {
    for (const [role, doc] of [
      ['Customer Service', 'CRM Clients'],
      ['Admin', 'Contracts'],
      ['HR', 'Health / HR Records'],
      ['Support', 'Support Tickets'],
      ['Developer', 'Code / Secrets'],
      ['Admin', 'Finance / Treasury'],
      ['Customer Service', 'Emails'],
    ] as const) {
      const r = evaluateDocument(DEFAULT_FIELD_RULES, role, doc)
      expect(r.documentDenied).toBe(false)
      expect(r.visible).toBeGreaterThan(0)
    }
  })
})
