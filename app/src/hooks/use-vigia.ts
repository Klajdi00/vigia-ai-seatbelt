import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useSessionStore } from '@/stores/session-store'
import { ApiError, apiAgentState, apiGetAudit, apiSetStopped } from '@/lib/api'
import { ADMIN_ROLES, AGENT_ROLES, errorText } from '@/lib/format'

export function useMe() {
  const user = useSessionStore((s) => s.user)
  const role = user?.role ?? ''
  return {
    email: user?.email ?? '',
    name: user?.name || user?.email || '',
    role,
    isAdmin: ADMIN_ROLES.includes(role),
    canUseAgent: AGENT_ROLES.includes(role),
  }
}

/** Live state of the AI guard: quicker while the AI is working. */
export function useAgent() {
  const { email, canUseAgent } = useMe()
  return useQuery({
    queryKey: ['agent', email],
    queryFn: apiAgentState,
    enabled: canUseAgent,
    refetchInterval: (q) =>
      q.state.data?.runs[0]?.status === 'running' ? 1200 : 8000,
  })
}

export const isAgentOff = (e: unknown) =>
  e instanceof ApiError && e.status === 404

export function useRecord() {
  const { email, isAdmin } = useMe()
  return useQuery({
    queryKey: ['record', email],
    queryFn: apiGetAudit,
    enabled: isAdmin,
    refetchInterval: 8000,
  })
}

/** A server action: refreshes everything afterwards and explains refusals. */
export function useAction<V, R>(
  run: (value: V) => Promise<R>,
  done?: (result: R, value: V) => string | undefined
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: (result, value) => {
      const message = done?.(result, value)
      if (message) toast.success(message)
    },
    onError: (e) => {
      toast.error(errorText(e))
    },
    onSettled: () => client.invalidateQueries(),
  })
}

export function useStop() {
  return useAction(apiSetStopped, (r) =>
    r.stopped ? 'The AI is stopped' : 'The AI can work again'
  )
}
