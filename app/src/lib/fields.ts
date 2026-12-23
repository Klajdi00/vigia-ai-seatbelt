export type FieldEffect = 'allow' | 'mask' | 'deny' | 'approval'

export interface DocumentField {
  name: string
  sample: string
  sensitive: boolean
}

export interface DocumentType {
  name: string
  fields: DocumentField[]
}

export const DOCUMENTS: DocumentType[] = [
  {
    name: 'Payslips',
    fields: [
      { name: 'Name', sample: 'Marie Dupont', sensitive: false },
      { name: 'Job Title', sample: 'Accountant', sensitive: false },
      { name: 'Gross Salary', sample: '€3,850', sensitive: true },
      { name: 'Net Salary', sample: '€3,012', sensitive: true },
      { name: 'IBAN', sample: 'FR76 3000 4000 1234', sensitive: true },
      { name: 'Address', sample: '12 Lilac Street, Lyon', sensitive: true },
    ],
  },
  {
    name: 'Client Invoices',
    fields: [
      { name: 'Number', sample: 'INV-2026-041', sensitive: false },
      { name: 'Client', sample: 'Martin Bakery', sensitive: false },
      { name: 'Amount', sample: '€1,240', sensitive: false },
      { name: 'Issue Date', sample: '2026-11-02', sensitive: false },
      { name: 'Due Date', sample: '2026-11-16', sensitive: false },
      { name: 'Status', sample: 'Unpaid', sensitive: false },
      { name: 'Margin', sample: '38%', sensitive: true },
      { name: 'Client IBAN', sample: 'FR76 1820 6000 9876', sensitive: true },
    ],
  },
  {
    name: 'Employee Records',
    fields: [
      { name: 'Name', sample: 'Karim Benali', sensitive: false },
      { name: 'Job Title', sample: 'Technician', sensitive: false },
      { name: 'Phone', sample: '06 12 34 56 78', sensitive: true },
      { name: 'Address', sample: '8 Foch Avenue, Paris', sensitive: true },
    ],
  },
  {
    name: 'CRM Clients',
    fields: [
      { name: 'Company', sample: 'Martin Bakery', sensitive: false },
      { name: 'Contact', sample: 'Lea Martin', sensitive: false },
      { name: 'Phone', sample: '06 98 76 54 32', sensitive: true },
      { name: 'Personal Email', sample: 'lea@example.com', sensitive: true },
      { name: 'Annual Revenue', sample: '€84,000', sensitive: true },
      {
        name: 'Internal Notes',
        sample: 'Sensitive client, handle with care',
        sensitive: true,
      },
    ],
  },
  {
    name: 'Contracts',
    fields: [
      { name: 'Party', sample: 'Supplier Alpha', sensitive: false },
      { name: 'Subject', sample: 'Annual maintenance', sensitive: false },
      { name: 'Amount', sample: '€18,500', sensitive: true },
      {
        name: 'Penalty Clause',
        sample: '2% per week of delay',
        sensitive: true,
      },
      { name: 'Signature', sample: 'Signed on 2026-11-12', sensitive: true },
    ],
  },
  {
    name: 'Health / HR Records',
    fields: [
      { name: 'Name', sample: 'Karim Benali', sensitive: false },
      { name: 'Job Title', sample: 'Technician', sensitive: false },
      {
        name: 'Sick Leave',
        sample: 'From 2026-12-02 to 2026-12-06',
        sensitive: true,
      },
      { name: 'Medical Reason', sample: 'Health information', sensitive: true },
      {
        name: 'Workplace Accommodation',
        sample: 'Sitting desk recommended',
        sensitive: true,
      },
    ],
  },
  {
    name: 'Support Tickets',
    fields: [
      { name: 'Subject', sample: 'Cannot sign in', sensitive: false },
      { name: 'Client', sample: 'Martin Bakery', sensitive: false },
      { name: 'Message', sample: 'Error since this morning', sensitive: false },
      { name: 'Shared Password', sample: 'Never display', sensitive: true },
      {
        name: 'Internal Note',
        sample: 'Escalated to level 2',
        sensitive: true,
      },
    ],
  },
  {
    name: 'Code / Secrets',
    fields: [
      { name: 'Repository', sample: 'payments-api', sensitive: false },
      { name: 'File', sample: 'src/config.ts', sensitive: false },
      { name: 'API Key', sample: 'sk-sample-do-not-display', sensitive: true },
      { name: 'Database Password', sample: 'Database secret', sensitive: true },
      { name: 'Deployment Token', sample: 'Production token', sensitive: true },
    ],
  },
  {
    name: 'Finance / Treasury',
    fields: [
      { name: 'Account', sample: 'Main account', sensitive: false },
      { name: 'Balance', sample: '€142,300', sensitive: true },
      { name: 'Pending Transfers', sample: '3 transfers', sensitive: true },
      { name: 'IBAN', sample: 'FR76 3000 4000 5555', sensitive: true },
      { name: 'Forecast', sample: '+€12,000 this month', sensitive: true },
    ],
  },
  {
    name: 'Emails',
    fields: [
      { name: 'Sender', sample: 'client@example.com', sensitive: false },
      { name: 'Subject', sample: 'Quote request', sensitive: false },
      { name: 'Body', sample: 'Hello, could you…', sensitive: false },
      { name: 'Attachment', sample: 'signed-contract.pdf', sensitive: true },
      { name: 'Personal File', sample: 'HR / confidential', sensitive: true },
    ],
  },
]

export const FIELD_ROLES = [
  'Super Admin',
  'Admin',
  'Payroll',
  'HR',
  'Accountant',
  'Sales',
  'Customer Service',
  'Support',
  'Developer',
] as const

export interface FieldRule {
  id: string
  role: string
  document: string
  /** Field name, or '*' for the whole document. */
  field: string
  action: string
  effect: FieldEffect
  enabled: boolean
}

function rule(
  id: string,
  role: string,
  document: string,
  field: string,
  effect: FieldEffect
): FieldRule {
  return { id, role, document, field, action: 'View', effect, enabled: true }
}

export const DEFAULT_FIELD_RULES: FieldRule[] = [
  // Super Admin and Payroll: full payroll access, normal.
  rule('f1', 'Super Admin', 'Payslips', '*', 'allow'),
  rule('f2', 'Payroll', 'Payslips', '*', 'allow'),
  // Admin: sees the payslip, salaries masked.
  rule('f3', 'Admin', 'Payslips', '*', 'allow'),
  rule('f4', 'Admin', 'Payslips', 'Gross Salary', 'mask'),
  rule('f5', 'Admin', 'Payslips', 'Net Salary', 'mask'),
  rule('f6', 'Admin', 'Payslips', 'IBAN', 'mask'),
  // HR: identity visible, money masked, bank/address hidden.
  rule('f7', 'HR', 'Payslips', 'Name', 'allow'),
  rule('f8', 'HR', 'Payslips', 'Job Title', 'allow'),
  rule('f9', 'HR', 'Payslips', 'Gross Salary', 'mask'),
  rule('f10', 'HR', 'Payslips', 'Net Salary', 'mask'),
  rule('f11', 'HR', 'Payslips', 'IBAN', 'deny'),
  rule('f12', 'HR', 'Payslips', 'Address', 'deny'),
  rule('f13', 'HR', 'Employee Records', '*', 'allow'),
  // Customer Service: payroll document denied entirely.
  rule('f14', 'Customer Service', 'Payslips', '*', 'deny'),
  rule('f15', 'Customer Service', 'Client Invoices', 'Client', 'allow'),
  rule('f16', 'Customer Service', 'Client Invoices', 'Amount', 'allow'),
  rule('f17', 'Customer Service', 'Client Invoices', 'Margin', 'deny'),
  rule('f18', 'Customer Service', 'Client Invoices', 'Client IBAN', 'mask'),
  // Accountant / Sales.
  rule('f19', 'Accountant', 'Client Invoices', '*', 'allow'),
  rule('f20', 'Accountant', 'Payslips', 'Net Salary', 'approval'),
  rule('f21', 'Sales', 'Client Invoices', 'Client', 'allow'),
  rule('f22', 'Sales', 'Client Invoices', 'Amount', 'allow'),
  rule('f23', 'Sales', 'Client Invoices', 'Margin', 'mask'),
  rule('f24', 'Sales', 'Client Invoices', 'Client IBAN', 'deny'),
  // Expansion beyond payroll: every document type, field by field.
  rule('f25', 'Super Admin', 'CRM Clients', '*', 'allow'),
  rule('f26', 'Sales', 'CRM Clients', '*', 'allow'),
  rule('f27', 'Sales', 'CRM Clients', 'Internal Notes', 'mask'),
  rule('f28', 'Customer Service', 'CRM Clients', 'Company', 'allow'),
  rule('f29', 'Customer Service', 'CRM Clients', 'Contact', 'allow'),
  rule('f30', 'Customer Service', 'CRM Clients', 'Annual Revenue', 'deny'),
  rule('f31', 'Customer Service', 'CRM Clients', 'Internal Notes', 'deny'),
  rule('f32', 'Admin', 'Contracts', '*', 'allow'),
  rule('f33', 'Admin', 'Contracts', 'Amount', 'mask'),
  rule('f34', 'Sales', 'Contracts', 'Party', 'allow'),
  rule('f35', 'Sales', 'Contracts', 'Subject', 'allow'),
  rule('f36', 'Sales', 'Contracts', 'Penalty Clause', 'approval'),
  rule('f37', 'HR', 'Health / HR Records', 'Name', 'allow'),
  rule('f38', 'HR', 'Health / HR Records', 'Sick Leave', 'allow'),
  rule('f39', 'HR', 'Health / HR Records', 'Medical Reason', 'deny'),
  rule('f40', 'Admin', 'Health / HR Records', 'Name', 'allow'),
  rule('f41', 'Admin', 'Health / HR Records', 'Medical Reason', 'deny'),
  rule('f42', 'Support', 'Support Tickets', '*', 'allow'),
  rule('f43', 'Support', 'Support Tickets', 'Shared Password', 'deny'),
  rule('f44', 'Customer Service', 'Support Tickets', 'Subject', 'allow'),
  rule('f45', 'Customer Service', 'Support Tickets', 'Internal Note', 'deny'),
  rule('f46', 'Developer', 'Code / Secrets', 'Repository', 'allow'),
  rule('f47', 'Developer', 'Code / Secrets', 'File', 'allow'),
  rule('f48', 'Developer', 'Code / Secrets', 'API Key', 'mask'),
  rule('f49', 'Developer', 'Code / Secrets', 'Database Password', 'approval'),
  rule('f50', 'Developer', 'Code / Secrets', 'Deployment Token', 'deny'),
  rule('f51', 'Accountant', 'Finance / Treasury', '*', 'allow'),
  rule('f52', 'Admin', 'Finance / Treasury', 'Account', 'allow'),
  rule('f53', 'Admin', 'Finance / Treasury', 'Balance', 'mask'),
  rule('f54', 'Sales', 'Finance / Treasury', '*', 'deny'),
  rule('f55', 'Customer Service', 'Emails', 'Sender', 'allow'),
  rule('f56', 'Customer Service', 'Emails', 'Subject', 'allow'),
  rule('f57', 'Customer Service', 'Emails', 'Body', 'allow'),
  rule('f58', 'Customer Service', 'Emails', 'Personal File', 'deny'),
  rule('f59', 'HR', 'Emails', 'Personal File', 'approval'),
  rule('f60', 'Support', 'Emails', 'Attachment', 'mask'),
  // Super Admin sees client invoices entirely (needed for the
  // deposit → masked answer → audit flow). Accountant already has f19.
  rule('f61', 'Super Admin', 'Client Invoices', '*', 'allow'),
]

const PRECEDENCE: Record<FieldEffect, number> = {
  deny: 4,
  approval: 3,
  mask: 2,
  allow: 1,
}

export interface FieldDecision {
  field: string
  effect: FieldEffect
  /** What the agent may show: value, mask, or nothing. */
  display: string
  reason: string
}

export interface DocumentDecision {
  document: string
  role: string
  /** True when the whole document is denied. */
  documentDenied: boolean
  fields: FieldDecision[]
  visible: number
  masked: number
  hidden: number
  pendingApproval: number
  summary: string
}

// Always the same mask: it must not reveal the length, the punctuation or a
// letter from any alphabet.
export function maskValue(_value: string): string {
  return '••••••••'
}

/**
 * Field-level partial access: the agent blocks or masks only forbidden
 * fields, the rest of the document stays usable. Specific field rules beat
 * whole-document ('*') rules; within the same scope, deny > approval >
 * mask > allow. No rule at all means the field is hidden (default deny).
 */
export function evaluateDocument(
  rules: readonly FieldRule[],
  role: string,
  documentName: string,
  action = 'View',
  documents: readonly DocumentType[] = DOCUMENTS
): DocumentDecision {
  const document = documents.find((d) => d.name === documentName)
  if (!document) {
    return {
      document: documentName,
      role,
      documentDenied: true,
      fields: [],
      visible: 0,
      masked: 0,
      hidden: 0,
      pendingApproval: 0,
      summary: 'Unknown document: denied by default.',
    }
  }

  const relevant = rules.filter(
    (r) =>
      r.enabled &&
      r.role === role &&
      r.document === documentName &&
      r.action === action
  )
  const wholeDoc = relevant.filter((r) => r.field === '*')

  const fields: FieldDecision[] = document.fields.map((field) => {
    const specific = relevant.filter((r) => r.field === field.name)
    const pool = specific.length > 0 ? specific : wholeDoc
    if (pool.length === 0) {
      return {
        field: field.name,
        effect: 'deny' as FieldEffect,
        display: '',
        reason: 'No rule: field hidden by default',
      }
    }
    const winner = [...pool].sort(
      (a, b) => PRECEDENCE[b.effect] - PRECEDENCE[a.effect]
    )[0]
    const display =
      winner.effect === 'allow'
        ? field.sample
        : winner.effect === 'mask'
          ? maskValue(field.sample)
          : winner.effect === 'approval'
            ? '⏳ pending approval'
            : ''
    return {
      field: field.name,
      effect: winner.effect,
      display,
      reason: `Rule ${winner.id}`,
    }
  })

  const visible = fields.filter((f) => f.effect === 'allow').length
  const masked = fields.filter((f) => f.effect === 'mask').length
  const hidden = fields.filter((f) => f.effect === 'deny').length
  const pendingApproval = fields.filter((f) => f.effect === 'approval').length
  const documentDenied = visible === 0 && masked === 0 && pendingApproval === 0

  return {
    document: documentName,
    role,
    documentDenied,
    fields,
    visible,
    masked,
    hidden,
    pendingApproval,
    summary: documentDenied
      ? `${role}: document denied entirely, the agent shows nothing.`
      : `${role}: ${visible} field(s) visible, ${masked} masked, ${hidden} hidden${pendingApproval ? `, ${pendingApproval} pending approval` : ''}. The rest of the document stays usable.`,
  }
}

export function isFieldRule(value: unknown): value is FieldRule {
  if (!value || typeof value !== 'object') return false
  const r = value as Record<string, unknown>
  return (
    typeof r.id === 'string' &&
    typeof r.role === 'string' &&
    typeof r.document === 'string' &&
    typeof r.field === 'string' &&
    typeof r.action === 'string' &&
    ['allow', 'mask', 'deny', 'approval'].includes(r.effect as string) &&
    typeof r.enabled === 'boolean'
  )
}
