import { createFileRoute } from '@tanstack/react-router'
import { People } from '@/features/console/people'

export const Route = createFileRoute('/_authenticated/people')({
  component: People,
})
