import { createFileRoute } from '@tanstack/react-router'
import { Payments } from '@/features/console/payments'

export const Route = createFileRoute('/_authenticated/payments')({
  component: Payments,
})
