import { useQuery } from '@tanstack/react-query'
import { TriangleAlert } from 'lucide-react'
import { apiGetAlerts, apiSetAlertStatus } from '@/lib/api'
import { when } from '@/lib/format'
import type { AlertStatus } from '@/lib/siem'
import { cn } from '@/lib/utils'
import { useAction, useMe } from '@/hooks/use-vigia'
import { Button } from '@/components/ui/button'
import { Empty, Loaded, Page, Panel } from './ui'

const STATUS: Record<AlertStatus, string> = {
  open: 'Open',
  acknowledged: 'Being looked at',
  resolved: 'Closed',
}

export function Alerts() {
  const { isAdmin, email } = useMe()
  const query = useQuery({
    queryKey: ['alerts', email],
    queryFn: apiGetAlerts,
    refetchInterval: 15_000,
  })
  const set = useAction(({ id, status }: { id: string; status: AlertStatus }) =>
    apiSetAlertStatus(id, status)
  )
  return (
    <Page
      title='Alerts'
      intro='Patterns worth a look, such as an AI or a role that keeps being refused.'
    >
      <Loaded query={query}>
        {({ alerts }) => (
          <Panel>
            {alerts.length === 0 && <Empty>No alerts.</Empty>}
            <ul className='divide-y text-sm'>
              {alerts.map((a) => (
                <li
                  key={a.id}
                  className={cn(
                    'flex flex-wrap items-start gap-x-6 gap-y-3 px-4 py-4',
                    a.status === 'resolved' && 'text-muted-foreground'
                  )}
                >
                  <div className='min-w-0 flex-1 basis-80'>
                    <p className='flex items-center gap-2 font-medium'>
                      <TriangleAlert
                        aria-hidden
                        className={cn(
                          'size-4 shrink-0',
                          a.status === 'resolved'
                            ? ''
                            : a.severity === 'critical' || a.severity === 'high'
                              ? 'text-destructive'
                              : 'text-warning'
                        )}
                      />
                      {a.title}
                    </p>
                    <p className='mt-1'>{a.summary}</p>
                    <p className='mt-1 text-muted-foreground'>
                      <span className='capitalize'>{a.severity}</span> severity,
                      last seen {when(a.lastSeen)}. {STATUS[a.status]}.
                    </p>
                  </div>
                  {isAdmin && (
                    <div className='flex gap-2'>
                      {a.status === 'open' && (
                        <Button
                          size='sm'
                          variant='outline'
                          disabled={set.isPending}
                          onClick={() =>
                            set.mutate({ id: a.id, status: 'acknowledged' })
                          }
                        >
                          I'm on it
                        </Button>
                      )}
                      <Button
                        size='sm'
                        variant='outline'
                        disabled={set.isPending}
                        onClick={() =>
                          set.mutate({
                            id: a.id,
                            status:
                              a.status === 'resolved' ? 'open' : 'resolved',
                          })
                        }
                      >
                        {a.status === 'resolved' ? 'Reopen' : 'Close'}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </Loaded>
    </Page>
  )
}
