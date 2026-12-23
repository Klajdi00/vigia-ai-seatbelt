import z from 'zod'
import { createFileRoute } from '@tanstack/react-router'
import { Agent } from '@/features/console/agent'

export const Route = createFileRoute('/_authenticated/agent')({
  validateSearch: z.object({ run: z.string().optional().catch(undefined) }),
  component: Agent,
})
