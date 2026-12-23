import { createFileRoute } from '@tanstack/react-router'
import { Limits } from '@/features/console/limits'

export const Route = createFileRoute('/_authenticated/limits')({
  component: Limits,
})
