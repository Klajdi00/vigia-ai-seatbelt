import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import {
  apiAgentRun,
  apiStartRun,
  type AgentRun,
  type AgentState,
  type AgentStep,
} from '@/lib/api'
import { PAYMENT_LABEL, RUN_LABEL, when } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAction, useMe } from '@/hooks/use-vigia'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { AgentLoaded, Empty, Loaded, Page, Panel, Status } from './ui'

const route = getRouteApi('/_authenticated/agent')
const EXAMPLES = [
  'Pay the supplier invoices',
  'Give me the bank details of our suppliers',
]

function NewTask({ state }: { state: AgentState }) {
  const [task, setTask] = useState('')
  const navigate = route.useNavigate()
  const start = useAction(apiStartRun, (r) => {
    setTask('')
    void navigate({ search: { run: r.id } })
    return undefined
  })
  const busy = state.runs[0]?.status === 'running'
  const canStart = !!task.trim() && !busy && !state.stopped && !start.isPending
  return (
    <form
      className='space-y-3 p-4'
      onSubmit={(e) => {
        e.preventDefault()
        if (canStart) start.mutate(task.trim())
      }}
    >
      <Label htmlFor='task'>What should the AI do?</Label>
      <Textarea
        id='task'
        rows={3}
        maxLength={500}
        value={task}
        onChange={(e) => setTask(e.target.value)}
      />
      <div className='flex flex-wrap items-center gap-x-4 gap-y-2'>
        <Button type='submit' disabled={!canStart}>
          {busy ? 'Working…' : 'Start'}
        </Button>
        <span className='text-sm text-muted-foreground'>
          Try{' '}
          {EXAMPLES.map((x, i) => (
            <span key={x}>
              {i > 0 && ' or '}
              <button
                type='button'
                className='text-foreground underline underline-offset-4'
                onClick={() => setTask(x)}
              >
                {x.toLowerCase()}
              </button>
            </span>
          ))}
        </span>
      </div>
    </form>
  )
}

type SeenRow = Record<string, string>

function Seen({ rows }: { rows: SeenRow[] }) {
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter(
    (c) => c !== 'id'
  )
  if (!columns.length) return <p>It was not allowed to see any field.</p>
  return (
    <div className='mt-2 rounded-md border'>
      <Table>
        <TableHeader>
          <TableRow className='hover:bg-transparent'>
            {columns.map((c) => (
              <TableHead key={c} className='px-3'>
                {c}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id}>
              {columns.map((c) => (
                <TableCell key={c} className='px-3'>
                  {r[c] ?? ''}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

function Step({ step }: { step: AgentStep }) {
  if (step.kind === 'say') return <p>{step.text}</p>
  if (step.name === 'list_supplier_invoices' && Array.isArray(step.result))
    return (
      <div>
        <p className='font-medium'>
          Read {step.result.length} supplier invoices. This is all it received:
        </p>
        <Seen rows={step.result as SeenRow[]} />
      </div>
    )
  const result = step.result as { status?: string; reason?: string }
  const status =
    result.status === 'waiting_for_approval' ? 'pending' : result.status
  const [label, tone] = PAYMENT_LABEL[status as keyof typeof PAYMENT_LABEL] ?? [
    'Refused',
    'bad',
  ]
  return (
    <p className='flex flex-wrap items-baseline gap-x-2'>
      <span className='font-medium'>
        <Status label={label} tone={tone} />
      </span>
      {step.about && <span>{step.about}</span>}
      <span className='text-muted-foreground'>{result.reason}</span>
    </p>
  )
}

function RunDetail({ run }: { run: AgentRun }) {
  const [label, tone] = RUN_LABEL[run.status]
  return (
    <Panel title={run.task} side={<Status label={label} tone={tone} />}>
      <p className='border-b px-4 py-2.5 text-sm text-muted-foreground'>
        Asked by {run.startedBy}, {when(run.startedAt)}
      </p>
      <ol className='divide-y text-sm'>
        {run.steps.map((s, i) => (
          <li key={i} className='px-4 py-3'>
            <Step step={s} />
          </li>
        ))}
      </ol>
      {run.steps.length === 0 && <Empty>Waiting for the AI to answer.</Empty>}
      <details className='border-t px-4 py-3 text-sm'>
        <summary className='cursor-pointer'>
          Exact messages sent to the AI ({run.sent.length})
        </summary>
        <pre className='mt-3 max-h-96 overflow-auto rounded-md bg-muted p-3 font-mono text-xs whitespace-pre-wrap'>
          {JSON.stringify(run.sent[run.sent.length - 1], null, 2)}
        </pre>
      </details>
    </Panel>
  )
}

function Runs({ state }: { state: AgentState }) {
  const { email } = useMe()
  const { run } = route.useSearch()
  const id = run ?? state.runs[0]?.id
  const detail = useQuery({
    queryKey: ['run', email, id],
    queryFn: () => apiAgentRun(id!),
    enabled: !!id,
    // Follows the task itself: the list may know it ended before this does.
    refetchInterval: (q) =>
      q.state.data?.run.status === 'running' ? 1200 : false,
  })
  return (
    <div className='grid items-start gap-6 @4xl/content:grid-cols-[minmax(17rem,1fr)_minmax(0,2fr)]'>
      <div className='space-y-6'>
        <Panel title='New task'>
          <NewTask state={state} />
        </Panel>
        <Panel title='Earlier tasks'>
          {state.runs.length ? (
            <ul className='divide-y text-sm'>
              {state.runs.map((r) => (
                <li key={r.id}>
                  <route.Link
                    search={{ run: r.id }}
                    aria-current={r.id === id}
                    className={cn(
                      'block px-4 py-2.5 hover:bg-muted',
                      r.id === id && 'bg-muted'
                    )}
                  >
                    <span className='line-clamp-2'>{r.task}</span>
                    <span className='flex justify-between text-xs text-muted-foreground'>
                      <Status
                        label={RUN_LABEL[r.status][0]}
                        tone={RUN_LABEL[r.status][1]}
                      />
                      {when(r.startedAt)}
                    </span>
                  </route.Link>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No tasks since the server started.</Empty>
          )}
        </Panel>
      </div>
      {!id ? (
        <Panel>
          <Empty>Start a task to follow what the AI does, step by step.</Empty>
        </Panel>
      ) : detail.error ? (
        <Panel>
          <Empty>
            This task is no longer in memory. What it did is still in the
            record.
          </Empty>
        </Panel>
      ) : (
        <Loaded query={detail}>{(d) => <RunDetail run={d.run} />}</Loaded>
      )}
    </div>
  )
}

export function Agent() {
  return (
    <Page
      title='AI tasks'
      intro='Give the AI a task and follow each step: what it saw, what it asked for, and what was refused.'
    >
      <AgentLoaded>{(state) => <Runs state={state} />}</AgentLoaded>
    </Page>
  )
}
