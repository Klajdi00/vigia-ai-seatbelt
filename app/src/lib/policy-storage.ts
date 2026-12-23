import { isAuditEntry, type AuditEntry } from './audit'
import { DEFAULT_RULES, isPolicyRule, type PolicyRule } from './policy'

export const STORAGE_KEY = 'vigia:policy:v1'

export interface PersistedState {
  version: 1
  rules: PolicyRule[]
  audit: AuditEntry[]
}

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export function defaultState(): PersistedState {
  return { version: 1, rules: [...DEFAULT_RULES], audit: [] }
}

export function loadState(storage: StorageLike): PersistedState {
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) return defaultState()
    const parsed = JSON.parse(raw) as Partial<PersistedState>
    if (
      parsed.version !== 1 ||
      !Array.isArray(parsed.rules) ||
      !parsed.rules.every(isPolicyRule) ||
      !Array.isArray(parsed.audit) ||
      !parsed.audit.every(isAuditEntry)
    ) {
      return defaultState()
    }
    return { version: 1, rules: parsed.rules, audit: parsed.audit }
  } catch {
    return defaultState()
  }
}

export function saveState(storage: StorageLike, state: PersistedState): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Quota or private mode: the prototype keeps working in memory.
  }
}

export function clearState(storage: StorageLike): void {
  try {
    storage.removeItem(STORAGE_KEY)
  } catch {
    // Ignore unavailable storage.
  }
}
