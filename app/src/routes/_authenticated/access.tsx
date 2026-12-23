import { createFileRoute } from '@tanstack/react-router'
import { Access } from '@/features/console/access'

export const Route = createFileRoute('/_authenticated/access')({
  component: Access,
})
