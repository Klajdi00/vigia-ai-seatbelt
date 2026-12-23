import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, Navigate } from '@tanstack/react-router'
import { apiGetAlerts, type AgentState } from '@/lib/api'
import { RUN_LABEL, when } from '@/lib/format'
import { useMe, useRecord } from '@/hooks/use-vigia'
import { PaymentSheet } from './payment-sheet'
import { PaymentsTable } from './payments-table'
import { RecordList } from './record-list'
import { SpendMeter } from './spend-meter'
import { AgentLoaded, Empty, Page, Panel, Status } from './ui'

const linkStyle = 'text-sm underline underline-offset-4 hover:no-underline'

function Notices({ state }: { state: AgentState }) {
  const { email } = useMe()
  const alerts = useQuery({
    queryKey: ['alerts', email],
    queryFn: apiGetAlerts,
    refetchInterval: 15_000,
  })
  const open = (alerts.data?.alerts ?? []).filter((a) => a.status === 'open')
  const change = state.pendingPolicy
  if (!open.length && !change) return null
  return (
    <ul className='divide-y rounded-md border bg-warning-surface text-sm'>
      {change && (
        <li className='flex flex-wrap items-center justify-between gap-3 px-4 py-2.5'>
          <span>
            {change.by === email ? 'Your' : `${change.by}'s`} change to the AI
            limits is waiting for a second admin.
          </span>
          <Link to='/limits' className={linkStyle}>
            {change.by === email ? 'See the change' : 'Review the change'}
          </Link>
        </li>
      )}
      {open.length > 0 && (
        <li className='flex flex-wrap items-center justify-between gap-3 px-4 py-2.5'>
          <span>
            {open.length === 1 ? '1 open alert' : `${open.length} open alerts`}:{' '}
            {open[0].title.toLowerCase()} ({open[0].actorRole})
          </span>
          <Link to='/alerts' className={linkStyle}>
            See alerts
          </Link>
        </li>
      )}
    </ul>
  )
}

function Activity({ state }: { state: AgentState }) {
  const { isAdmin } = useMe()
  const record = useRecord()
  if (isAdmin)
    return (
      <Panel
        title='Latest activity'
        side={
          <Link to='/record' className={linkStyle}>
            Full record
          </Link>
        }
      >
        <RecordList entries={(record.data?.entries ?? []).slice(0, 7)} />
      </Panel>
    )
  return (
    <Panel title='Your latest AI tasks'>
      {state.runs.length ? (
        <ul className='divide-y text-sm'>
          {state.runs.slice(0, 6).map((r) => (
            <li key={r.id} className='flex justify-between gap-4 px-4 py-2.5'>
              <Link
                to='/agent'
                search={{ run: r.id }}
                className='underline-offset-4 hover:underline'
              >
                {r.task}
              </Link>
              <span className='flex shrink-0 gap-4'>
                <Status
                  label={RUN_LABEL[r.status][0]}
                  tone={RUN_LABEL[r.status][1]}
                />
                <span className='text-muted-foreground'>
                  {when(r.startedAt)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>You haven't given the AI a task yet.</Empty>
      )}
    </Panel>
  )
}

export function Overview() {
  const { canUseAgent } = useMe()
  const [open, setOpen] = useState<string>()
  if (!canUseAgent) return <Navigate to='/documents' replace />
  return (
    <Page title='Overview'>
      <AgentLoaded>
        {(state) => {
          const waiting = state.payments.filter((p) => p.status === 'pending')
          return (
            <div className='space-y-6'>
              <Notices state={state} />
              <div className='grid items-start gap-6 @4xl/content:grid-cols-[minmax(0,2fr)_minmax(16rem,1fr)]'>
                <Panel
                  title='Waiting for a decision'
                  side={
                    <Link to='/payments' className={linkStyle}>
                      All payments
                    </Link>
                  }
                >
                  {waiting.length ? (
                    <PaymentsTable payments={waiting} onOpen={setOpen} />
                  ) : (
                    <Empty>
                      Nothing is waiting. Payments that need a person show up
                      here.
                    </Empty>
                  )}
                </Panel>
                <Panel title='Spending, last 24 hours'>
                  <SpendMeter state={state} />
                </Panel>
              </div>
              <Activity state={state} />
              <PaymentSheet
                state={state}
                payment={state.payments.find((p) => p.id === open)}
                onClose={() => setOpen(undefined)}
              />
            </div>
          )
        }}
      </AgentLoaded>
    </Page>
  )
}
