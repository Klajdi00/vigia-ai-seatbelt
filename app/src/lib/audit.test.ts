import { describe, expect, it } from 'vitest'
import { appendAudit, verifyAuditChain, GENESIS_HASH } from './audit'

async function seed() {
  let chain = await appendAudit([], {
    actor: 'Super Admin',
    request: 'Rule r3 enabled',
    decision: 'rule',
    detail: 'HR + View · Payslips (detail)',
    timestamp: '2026-12-21T14:00:00.000Z',
  })
  chain = await appendAudit(chain, {
    actor: 'AI agent · HR',
    request: 'HR → View · Payslips (detail)',
    decision: 'deny',
    detail: 'Rule r3 applied',
    timestamp: '2026-12-21T14:01:00.000Z',
  })
  return chain
}

describe('audit hash chain', () => {
  it('links entries from genesis with SHA-256 hashes', async () => {
    const chain = await seed()
    expect(chain[0].prevHash).toBe(GENESIS_HASH)
    expect(chain[1].prevHash).toBe(chain[0].hash)
    expect(chain[0].hash).toMatch(/^[0-9a-f]{64}$/)
    expect(await verifyAuditChain(chain)).toEqual({ valid: true, checked: 2 })
  })

  it('detects a modified entry', async () => {
    const chain = await seed()
    const tampered = chain.map((entry, index) =>
      index === 1 ? { ...entry, decision: 'allow' as const } : entry
    )
    const result = await verifyAuditChain(tampered)
    expect(result.valid).toBe(false)
    expect(result.brokenAtSeq).toBe(2)
  })

  it('detects a removed entry', async () => {
    const chain = await seed()
    const result = await verifyAuditChain(chain.slice(1))
    expect(result.valid).toBe(false)
  })

  it('accepts an empty chain', async () => {
    expect(await verifyAuditChain([])).toEqual({ valid: true, checked: 0 })
  })
})
