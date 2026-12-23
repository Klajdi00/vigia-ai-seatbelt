import { create } from 'zustand'

export interface SessionUser {
  id?: number
  email: string
  name: string
  role: string
  mfaEnabled?: boolean
}

/**
 * Real VIGIA API session, separate from the template's demo auth store.
 * mode:
 *  - 'checking' : probing /api/health + /api/auth/me
 *  - 'online'   : API reachable — a known user and role are required
 *  - 'offline'  : API unreachable — nothing is shown except how to retry
 */
export type ApiMode = 'checking' | 'online' | 'offline'

interface SessionState {
  mode: ApiMode
  user: SessionUser | null
  setMode: (mode: ApiMode) => void
  setUser: (user: SessionUser | null) => void
  clear: () => void
}

export const useSessionStore = create<SessionState>()((set) => ({
  mode: 'checking',
  user: null,
  setMode: (mode) => set({ mode }),
  setUser: (user) => set({ user }),
  clear: () => set({ user: null }),
}))
