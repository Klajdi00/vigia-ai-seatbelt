import type { Effect } from './policy'

export type AuditDecision = Effect | 'rule'

export interface AuditEntry {
  seq: number
  timestamp: string
  actor: string
  request: string
  decision: AuditDecision
  detail: string
  prevHash: string
  hash: string
}

export const GENESIS_HASH = '0'.repeat(64)

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

function canonical(entry: Omit<AuditEntry, 'hash'>): string {
  return JSON.stringify([
    entry.seq,
    entry.timestamp,
    entry.actor,
    entry.request,
    entry.decision,
    entry.detail,
    entry.prevHash,
  ])
}

/**
 * Append one entry to the hash chain. Entries are stored oldest-first.
 * Note: a browser-local chain detects casual edits, but anyone with device
 * access can rebuild it. Production needs server-side signing + WORM storage.
 */
export async function appendAudit(
  chain: readonly AuditEntry[],
  input: Omit<AuditEntry, 'seq' | 'timestamp' | 'prevHash' | 'hash'> & {
    timestamp?: string
  }
): Promise<AuditEntry[]> {
  const prev = chain[chain.length - 1]
  const draft: Omit<AuditEntry, 'hash'> = {
    seq: prev ? prev.seq + 1 : 1,
    timestamp: input.timestamp ?? new Date().toISOString(),
    actor: input.actor,
    request: input.request,
    decision: input.decision,
    detail: input.detail,
    prevHash: prev ? prev.hash : GENESIS_HASH,
  }
  const hash = await sha256Hex(canonical(draft))
  return [...chain, { ...draft, hash }]
}

export interface ChainVerification {
  valid: boolean
  checked: number
  brokenAtSeq?: number
  reason?: string
}

export async function verifyAuditChain(
  chain: readonly AuditEntry[]
): Promise<ChainVerification> {
  let expectedPrev = GENESIS_HASH
  for (const [index, entry] of chain.entries()) {
    if (entry.seq !== index + 1) {
      return {
        valid: false,
        checked: index,
        brokenAtSeq: entry.seq,
        reason: 'Sequence interrupted',
      }
    }
    if (entry.prevHash !== expectedPrev) {
      return {
        valid: false,
        checked: index,
        brokenAtSeq: entry.seq,
        reason: 'prevHash link broken',
      }
    }
    const { hash, ...rest } = entry
    if ((await sha256Hex(canonical(rest))) !== hash) {
      return {
        valid: false,
        checked: index,
        brokenAtSeq: entry.seq,
        reason: 'Recomputed hash differs (entry modified)',
      }
    }
    expectedPrev = hash
  }
  return { valid: true, checked: chain.length }
}

export function isAuditEntry(value: unknown): value is AuditEntry {
  if (!value || typeof value !== 'object') return false
  const entry = value as Record<string, unknown>
  return (
    typeof entry.seq === 'number' &&
    typeof entry.timestamp === 'string' &&
    typeof entry.actor === 'string' &&
    typeof entry.request === 'string' &&
    typeof entry.decision === 'string' &&
    typeof entry.detail === 'string' &&
    typeof entry.prevHash === 'string' &&
    typeof entry.hash === 'string'
  )
}

export function shortHash(hash: string): string {
  return hash.length > 12 ? `${hash.slice(0, 6)}…${hash.slice(-6)}` : hash
}
