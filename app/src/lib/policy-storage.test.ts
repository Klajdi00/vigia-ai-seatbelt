import { describe, expect, it } from 'vitest'
import {
  STORAGE_KEY,
  clearState,
  defaultState,
  loadState,
  saveState,
  type StorageLike,
} from './policy-storage'

function memoryStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  }
}

describe('policy storage', () => {
  it('round-trips rules and audit', () => {
    const storage = memoryStorage()
    const state = defaultState()
    state.rules[0] = { ...state.rules[0], enabled: false }
    saveState(storage, state)
    expect(loadState(storage).rules[0].enabled).toBe(false)
    clearState(storage)
    expect(loadState(storage).rules[0].enabled).toBe(true)
  })

  it('falls back to defaults on corrupt or wrong-version data', () => {
    const storage = memoryStorage()
    storage.setItem(STORAGE_KEY, '{broken')
    expect(loadState(storage)).toEqual(defaultState())
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify({ version: 99, rules: [], audit: [] })
    )
    expect(loadState(storage)).toEqual(defaultState())
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify({ version: 1, rules: [{ id: 1 }], audit: [] })
    )
    expect(loadState(storage)).toEqual(defaultState())
  })
})
