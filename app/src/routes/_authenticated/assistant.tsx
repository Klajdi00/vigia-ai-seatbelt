import { createFileRoute, redirect } from '@tanstack/react-router'

// Old address of the documents page.
export const Route = createFileRoute('/_authenticated/assistant')({
  beforeLoad: () => {
    throw redirect({ to: '/documents' })
  },
})
