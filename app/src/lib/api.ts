/**
 * VIGIA backend client.
 *
 * By default requests go to the same origin under /api: the Vite dev server
 * proxies /api to http://localhost:8787, and in production a reverse proxy
 * serves the dashboard and the API under one domain. Set VITE_VIGIA_API to
 * call another origin (then set VIGIA_APP_ORIGIN on the server).
 *
 * When the API is unreachable the dashboard says so and shows nothing else: it
 * must never claim server enforcement it does not have.
 */
import type { SessionUser } from '@/stores/session-store'
import type { AlertStatus, SiemAlert } from './siem'

const BASE = (
  (import.meta.env.VITE_VIGIA_API as string | undefined) ?? ''
).replace(/\/$/, '')

export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, code: string) {
    super(`API ${status}: ${code}`)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

/** The API could not be reached or is not a VIGIA API. */
export class ApiUnreachableError extends Error {
  constructor() {
    super('VIGIA API unreachable')
    this.name = 'ApiUnreachableError'
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      credentials: 'include',
      headers: {
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...init.headers,
      },
    })
  } catch {
    throw new ApiUnreachableError()
  }
  let json: unknown
  try {
    json = await res.json()
  } catch {
    // A dev proxy answers 500/502 (or an SPA fallback sends HTML) when the
    // API is down: that is not a VIGIA API answer.
    throw new ApiUnreachableError()
  }
  if (!res.ok) {
    const err = (json as { error?: string } | null)?.error
    // No JSON error body from our API => wrong server / proxy error.
    if (!err) throw new ApiUnreachableError()
    throw new ApiError(res.status, err)
  }
  return json as T
}

export interface HealthResponse {
  ok: boolean
  service: string
  time: string
}

export interface LoginResponse {
  ok: true
  user: SessionUser
  token: string
}

export interface FieldView {
  field: string
  effect: 'allow' | 'mask' | 'deny' | 'approval'
  display: string
}

export interface RecordView {
  id: string
  type: string
  label: string
  createdAt: string
  fields: FieldView[]
}

export interface RecordsResponse {
  role: string
  records: RecordView[]
  access: Record<
    string,
    { documentDenied: boolean; fields: { field: string; effect: string }[] }
  >
  deniedDocuments: string[]
  hidden: { type: string; field: string; effect: string }[]
}

export interface AskResponse {
  role: string
  intent: string
  answer: string
  sources: { id: string; type: string; label: string }[]
  hidden: { type: string; field: string; effect: string }[]
  generatedAt: string
}

export interface AuditEntry {
  seq: number
  timestamp: string
  actor: string
  request: string
  decision: string
  detail: string
  prev_hash: string
  hash: string
}

export interface AuditResponse {
  entries: AuditEntry[]
  verification: { valid: boolean; checked: number; brokenAtSeq?: number }
}

export interface ServerRule {
  id: string
  role: string
  document: string
  field: string
  action: string
  effect: 'allow' | 'mask' | 'deny' | 'approval'
  enabled: boolean
}

/** Probe the backend. Never throws. */
export async function apiHealth(): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/api/health`, {
      signal: AbortSignal.timeout(2500),
    })
    if (!res.ok) return false
    const body = (await res.json()) as Partial<HealthResponse>
    return body.ok === true && body.service === 'vigia'
  } catch {
    return false
  }
}

/**
 * Current session. Returns the user, or null when the API is online but
 * nobody is signed in. Throws ApiUnreachableError when the API is down.
 */
export async function apiMe(): Promise<SessionUser | null> {
  try {
    const r = await request<{ user: SessionUser }>('/api/auth/me')
    return r.user
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return null
    throw e
  }
}

export function apiLogin(email: string, password: string, totp?: string) {
  return request<LoginResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password, ...(totp ? { totp } : {}) }),
  })
}

export async function apiLogout(): Promise<void> {
  try {
    await request('/api/auth/logout', { method: 'POST', body: '{}' })
  } catch {
    // already signed out / API down: nothing else to do
  }
}

export function apiGetRecords() {
  return request<RecordsResponse>('/api/documents/records')
}

export function apiSeedRecords() {
  return request<{ ok: true; inserted: number }>(
    '/api/documents/records/seed',
    {
      method: 'POST',
      body: '{}',
    }
  )
}

export function apiDepositInvoice(values: Record<string, string>) {
  return request<{ ok: true; id: string; label: string }>(
    '/api/documents/records',
    {
      method: 'POST',
      body: JSON.stringify({ type: 'Client Invoices', values }),
    }
  )
}

export function apiAsk(question: string) {
  return request<AskResponse>('/api/assistant/ask', {
    method: 'POST',
    body: JSON.stringify({ question }),
  })
}

export function apiGetAudit() {
  return request<AuditResponse>('/api/audit')
}

export function apiGetRules() {
  return request<{ rules: ServerRule[] }>('/api/rules')
}

export function apiPutRule(rule: ServerRule) {
  return request<{ ok: true }>('/api/rules', {
    method: 'PUT',
    body: JSON.stringify(rule),
  })
}

export function apiGetDocumentTypes() {
  return request<{
    documents: {
      name: string
      fields: { name: string; sensitive: boolean }[]
    }[]
    roles: string[]
  }>('/api/documents')
}

export interface Person {
  email: string
  name: string
  role: string
  created_at: string
}

export function apiGetPeople() {
  return request<{ users: Person[] }>('/api/users')
}

export function apiAddPerson(person: {
  name: string
  email: string
  role: string
  password: string
}) {
  return request<{ ok: true }>('/api/users', {
    method: 'POST',
    body: JSON.stringify(person),
  })
}

export function apiGetAlerts() {
  return request<{ alerts: SiemAlert[] }>('/api/alerts')
}

export function apiSetAlertStatus(id: string, status: AlertStatus) {
  return request<{ ok: true }>(`/api/alerts/${encodeURIComponent(id)}/status`, {
    method: 'POST',
    body: JSON.stringify({ status }),
  })
}

// --- AI agent guard --------------------------------------------------------

export type PaymentStatus =
  'pending' | 'approved' | 'paying' | 'paid' | 'refused' | 'failed' | 'expired'

export interface AgentPayment {
  id: string
  runId: string
  amount: number
  status: PaymentStatus
  reason: string
  startedBy: string
  decidedBy: string | null
  createdAt: string
  updatedAt: string
  expiresAt: string | null
  supplier?: string
  number?: string
  dueDate?: string
  iban?: string
  addedBy?: string | null
}

export interface UnpaidInvoice {
  id: string
  number: string
  supplier: string
  amount: number
  dueDate: string
  addedBy: string | null
}

export type AgentStep =
  | { kind: 'say'; text: string }
  | {
      kind: 'tool'
      name: string
      input: unknown
      result: unknown
      about?: string
    }

export type RunStatus =
  | 'running'
  | 'done'
  | 'stopped'
  | 'too_many_steps'
  | 'cut_short'
  | 'budget_reached'
  | 'error'

export interface RunSummary {
  id: string
  task: string
  startedBy: string
  status: RunStatus
  startedAt: string
  finishedAt: string | null
}

export interface AgentRun extends RunSummary {
  steps: AgentStep[]
  sent: unknown[]
}

export type AccessEffect = 'allow' | 'mask' | 'deny'

export interface PolicyLimits {
  autoApproveUpTo: number
  maxPerPayment: number
  maxPerDay: number
}

export interface AgentPolicy {
  limits: PolicyLimits
  access: Record<string, AccessEffect>
}

export interface PendingPolicy {
  id: string
  by: string
  at: string
  changes: { what: string; from: string; to: string; looser: boolean }[]
}

export interface AgentState {
  stopped: boolean
  limits: PolicyLimits & { approvalTtlMs: number }
  access: { field: string; effect: AccessEffect }[]
  pendingPolicy: PendingPolicy | null
  today: { paid: number; waiting: number }
  runs: RunSummary[]
  unpaid: UnpaidInvoice[]
  payments: AgentPayment[]
}

export function apiAgentState() {
  return request<AgentState>('/api/agent/state')
}

export function apiAgentRun(id: string) {
  return request<{ run: AgentRun }>(`/api/agent/runs/${id}`)
}

export function apiStartRun(task: string) {
  return request<{ id: string }>('/api/agent/runs', {
    method: 'POST',
    body: JSON.stringify({ task }),
  })
}

export function apiAddSupplierInvoice(values: Record<string, string>) {
  return request<{ id: string }>('/api/agent/invoices', {
    method: 'POST',
    body: JSON.stringify(values),
  })
}

export interface HackAttack {
  id: string
  title: string
  result: 'blocked' | 'asked' | 'delayed' | 'seen' | 'lost'
  reason: string
  stolen: number
  /** From an attack pack kept outside the public code. */
  pack?: boolean
}

export interface HackTestResult {
  limits: PolicyLimits
  ifHacked: number
  ifFooled: number
  atLeast: boolean
  paidEarly: number
  /** What a supplier the company already pays could get with fake invoices. */
  knownSupplier: number
  attacks: HackAttack[]
  at: string
}

/** Without a policy it tests the limits in force; with one, limits not saved yet. */
export function apiHackTest(policy?: AgentPolicy) {
  return request<HackTestResult>('/api/agent/hack-test', {
    method: 'POST',
    body: JSON.stringify(policy ?? {}),
  })
}

export function apiSetStopped(stopped: boolean) {
  return request<{ stopped: boolean }>(
    stopped ? '/api/agent/stop' : '/api/agent/resume',
    { method: 'POST', body: '{}' }
  )
}

export function apiDecidePayment(id: string, approve: boolean) {
  return request<{ status: PaymentStatus; reason?: string }>(
    `/api/agent/payments/${id}/decision`,
    { method: 'POST', body: JSON.stringify({ approve }) }
  )
}

export function apiPutPolicy(policy: AgentPolicy) {
  return request<{
    status: 'applied' | 'unchanged' | 'waiting_for_second_admin'
  }>('/api/agent/policy', { method: 'PUT', body: JSON.stringify(policy) })
}

export function apiDecidePolicy(id: string, approve: boolean) {
  return request<{ status: 'applied' | 'dropped' }>(
    `/api/agent/policy/${id}/decision`,
    { method: 'POST', body: JSON.stringify({ approve }) }
  )
}
