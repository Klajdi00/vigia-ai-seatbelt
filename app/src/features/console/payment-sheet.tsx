import { type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { toast } from 'sonner'
import { apiDecidePayment, type AgentPayment, type AgentState } from '@/lib/api'
import { PAYMENT_LABEL, day, minutesLeft, money, when } from '@/lib/format'
import { useAction, useMe } from '@/hooks/use-vigia'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Status } from './ui'

function Row({ label, children }: { label: string; children: ReactNode }) {
  if (!children) return null
  return (
    <div className='flex justify-between gap-6 border-b py-2.5'>
      <dt className='shrink-0 text-muted-foreground'>{label}</dt>
      <dd className='text-end break-words'>{children}</dd>
    </div>
  )
}

export function PaymentSheet({
  payment,
  state,
  onClose,
}: {
  payment?: AgentPayment
  state: AgentState
  onClose: () => void
}) {
  const { isAdmin, email } = useMe()
  const decide = useAction(
    ({ id, approve }: { id: string; approve: boolean }) =>
      apiDecidePayment(id, approve),
    (r, { approve }) => {
      onClose()
      if (approve && r.status !== 'paid')
        toast.error(`Not paid. ${r.reason ?? 'Open the payment to see why.'}`)
      return r.status === 'paid' ? 'Approved and paid' : undefined
    }
  )
  const p = payment
  const blocked = !p
    ? ''
    : !isAdmin
      ? 'An admin has to decide this one.'
      : p.startedBy === email
        ? 'You asked for this payment, so another admin has to decide.'
        : p.addedBy === email
          ? 'You added this invoice, so another admin has to decide.'
          : state.stopped
            ? 'The AI is stopped. You can refuse, but not approve.'
            : ''
  const cannotRefuse =
    !isAdmin || p?.startedBy === email || p?.addedBy === email

  return (
    <Sheet open={!!p} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className='gap-0 overflow-y-auto'>
        {p && (
          <>
            <SheetHeader>
              <SheetTitle>{p.supplier ?? 'Payment'}</SheetTitle>
              <SheetDescription>Invoice {p.number}</SheetDescription>
            </SheetHeader>
            <div className='px-4 text-sm'>
              <p className='pb-1 text-3xl font-semibold tabular-nums'>
                {money(p.amount)}
              </p>
              <Status
                label={PAYMENT_LABEL[p.status][0]}
                tone={PAYMENT_LABEL[p.status][1]}
              />
              <dl className='mt-5 border-t'>
                <Row label='Why'>{p.reason}</Row>
                <Row label='Account'>
                  {p.iban && <span className='font-mono'>{p.iban}</span>}
                </Row>
                <Row label='Due'>{day(p.dueDate)}</Row>
                <Row label='Invoice added by'>{p.addedBy}</Row>
                <Row label='Asked by'>{p.startedBy}</Row>
                <Row label='Asked at'>{when(p.createdAt)}</Row>
                <Row label='Decided by'>{p.decidedBy}</Row>
                {p.status === 'pending' && (
                  <Row label='Time to decide'>{minutesLeft(p.expiresAt)}</Row>
                )}
              </dl>
              <p className='mt-4 text-muted-foreground'>
                The amount and account come from the stored invoice. The AI
                can't change them.{' '}
                <Link
                  to='/agent'
                  search={{ run: p.runId }}
                  className='text-foreground underline underline-offset-4'
                >
                  See the AI task
                </Link>
              </p>
            </div>
            {p.status === 'pending' && (
              <SheetFooter className='border-t'>
                {blocked && <p className='text-sm'>{blocked}</p>}
                {!cannotRefuse && (
                  <div className='grid grid-cols-2 gap-2'>
                    <Button
                      variant='outline'
                      disabled={decide.isPending}
                      onClick={() =>
                        decide.mutate({ id: p.id, approve: false })
                      }
                    >
                      Refuse
                    </Button>
                    <Button
                      disabled={decide.isPending || !!blocked}
                      onClick={() => decide.mutate({ id: p.id, approve: true })}
                    >
                      Approve {money(p.amount)}
                    </Button>
                  </div>
                )}
              </SheetFooter>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
