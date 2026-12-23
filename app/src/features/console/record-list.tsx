import { type AuditEntry } from '@/lib/api'
import { type Tone, when } from '@/lib/format'
import { Status } from './ui'

const DECISION: Record<string, [string, Tone]> = {
  allow: ['Allowed', 'good'],
  deny: ['Refused', 'bad'],
  approval: ['Held', 'wait'],
  rule: ['Changed', 'plain'],
}

export function RecordList({ entries }: { entries: AuditEntry[] }) {
  return (
    <ol className='divide-y text-sm'>
      {entries.map((e) => {
        const [label, tone] = DECISION[e.decision] ?? [e.decision, 'plain']
        return (
          <li
            key={e.seq}
            className='grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 px-4 py-2.5 sm:grid-cols-[3.5rem_6rem_1fr_auto]'
          >
            <time
              dateTime={e.timestamp}
              className='order-2 text-end text-muted-foreground tabular-nums sm:order-none sm:text-start'
            >
              {when(e.timestamp)}
            </time>
            <span className='order-1 sm:order-none'>
              <Status label={label} tone={tone} />
            </span>
            <span className='order-3 col-span-2 min-w-0 break-words sm:order-none sm:col-span-1'>
              {e.detail}
            </span>
            <span className='order-4 col-span-2 text-xs text-muted-foreground sm:order-none sm:col-span-1 sm:pt-0.5'>
              {e.actor}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
