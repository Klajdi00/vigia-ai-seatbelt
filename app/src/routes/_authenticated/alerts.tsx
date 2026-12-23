import { createFileRoute } from '@tanstack/react-router'
import { Alerts } from '@/features/console/alerts'

export const Route = createFileRoute('/_authenticated/alerts')({
  component: Alerts,
})
