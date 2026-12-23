import { createFileRoute } from '@tanstack/react-router'
import { RecordPage } from '@/features/console/record'

export const Route = createFileRoute('/_authenticated/record')({
  component: RecordPage,
})
