import { createFileRoute } from '@tanstack/react-router'
import { HackTest } from '@/features/console/hack-test'

export const Route = createFileRoute('/_authenticated/hack-test')({
  component: HackTest,
})
