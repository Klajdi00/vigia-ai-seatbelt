import { type AgentPayment } from '@/lib/api'
import { PAYMENT_LABEL, day, minutesLeft, money, when } from '@/lib/format'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Status } from './ui'

export function PaymentsTable({
  payments,
  onOpen,
}: {
  payments: AgentPayment[]
  onOpen: (id: string) => void
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow className='hover:bg-transparent'>
          <TableHead className='ps-4'>Supplier</TableHead>
          <TableHead className='text-end'>Amount</TableHead>
          <TableHead className='hidden ps-6 md:table-cell'>Due</TableHead>
          <TableHead className='ps-6'>Status</TableHead>
          <TableHead className='hidden lg:table-cell'>Asked</TableHead>
          <TableHead className='pe-4'>
            <span className='sr-only'>Open</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {payments.map((p) => (
          <TableRow key={p.id}>
            <TableCell className='ps-4'>
              <span className='font-medium'>{p.supplier}</span>
              <span className='block text-xs text-muted-foreground'>
                {p.number}
              </span>
            </TableCell>
            <TableCell className='text-end font-medium tabular-nums'>
              {money(p.amount)}
            </TableCell>
            <TableCell className='hidden ps-6 md:table-cell'>
              {day(p.dueDate)}
            </TableCell>
            <TableCell className='ps-6'>
              <Status
                label={PAYMENT_LABEL[p.status][0]}
                tone={PAYMENT_LABEL[p.status][1]}
              />
              {p.status === 'pending' && (
                <span className='block ps-5 text-xs text-muted-foreground'>
                  {minutesLeft(p.expiresAt)}
                </span>
              )}
            </TableCell>
            <TableCell className='hidden lg:table-cell'>
              {when(p.createdAt)}
              <span className='block text-xs text-muted-foreground'>
                {p.startedBy}
              </span>
            </TableCell>
            <TableCell className='pe-4 text-end'>
              <Button
                size='sm'
                variant={p.status === 'pending' ? 'default' : 'ghost'}
                onClick={() => onOpen(p.id)}
              >
                {p.status === 'pending' ? 'Review' : 'Details'}
                <span className='sr-only'>
                  {' '}
                  {p.supplier} {money(p.amount)}
                </span>
              </Button>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
