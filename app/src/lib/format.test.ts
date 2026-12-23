import { describe, expect, it } from 'vitest'
import { csvLine, errorText, minutesLeft, money, when } from './format'

describe('format', () => {
  it('writes amounts and times', () => {
    expect(money(5000)).toBe('€5,000')
    expect(money(12.5)).toBe('€12.50')
    const now = new Date(2026, 11, 23, 15, 0)
    expect(when(new Date(2026, 11, 23, 9, 5).toISOString(), now)).toBe('09:05')
    expect(when(new Date(2026, 11, 22, 9, 5).toISOString(), now)).toBe(
      '22 Dec, 09:05'
    )
    expect(minutesLeft(new Date(120_000).toISOString(), 0)).toBe('2 min left')
    expect(minutesLeft(new Date(0).toISOString(), 1)).toBe('expired')
  })

  it('explains server refusals and connection problems', () => {
    expect(errorText({ code: 'ai_is_stopped' })).toMatch(/stopped/)
    expect(errorText({ code: 'other' })).toContain('other')
    expect(errorText(new Error('x'))).toMatch(/reach/)
  })

  it('exports safe CSV', () => {
    expect(csvLine([1, 'a "b"', '=HYPERLINK(1)'])).toBe(
      `"1","a ""b""","'=HYPERLINK(1)"`
    )
  })
})
