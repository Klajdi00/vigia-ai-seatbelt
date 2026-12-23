import { useState } from 'react'
import {
  apiDecidePolicy,
  apiHackTest,
  apiPutPolicy,
  type AccessEffect,
  type AgentPolicy,
  type AgentState,
  type PendingPolicy,
  type PolicyLimits,
} from '@/lib/api'
import { EFFECT_LABEL, when } from '@/lib/format'
import { useAction, useMe } from '@/hooks/use-vigia'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { HackFigures } from './hack-test'
import { AgentLoaded, Effect, Page, Panel } from './ui'

const FIELDS: [keyof PolicyLimits, string, string][] = [
  [
    'autoApproveUpTo',
    'Paid without asking, up to',
    'Above this, a person has to approve.',
  ],
  [
    'maxPerPayment',
    'Most for one payment',
    'Above this it is refused. Nobody can approve it.',
  ],
  [
    'maxPerDay',
    'Most in one day',
    'Counts paid and waiting payments together.',
  ],
]

const nice = (v: string) =>
  v in EFFECT_LABEL ? EFFECT_LABEL[v as AccessEffect] : v

function Pending({ change }: { change: PendingPolicy }) {
  const { email } = useMe()
  const mine = change.by === email
  const decide = useAction(
    (approve: boolean) => apiDecidePolicy(change.id, approve),
    (r) =>
      r.status === 'applied' ? 'The new limits apply now' : 'Change dropped'
  )
  return (
    <Panel title='Waiting for a second admin' className='bg-warning-surface'>
      <div className='space-y-4 p-4 text-sm'>
        <p>
          Asked by {mine ? 'you' : change.by}, {when(change.at)}. The current
          limits stay in force until another admin confirms.
        </p>
        <ul className='space-y-1'>
          {change.changes.map((c) => (
            <li key={c.what}>
              <span className='font-medium first-letter:uppercase'>
                {c.what}
              </span>
              : {nice(c.from)} → {nice(c.to)}
            </li>
          ))}
        </ul>
        <div className='flex gap-2'>
          {!mine && (
            <Button
              disabled={decide.isPending}
              onClick={() => decide.mutate(true)}
            >
              Confirm the change
            </Button>
          )}
          <Button
            variant='outline'
            disabled={decide.isPending}
            onClick={() => decide.mutate(false)}
          >
            {mine ? 'Withdraw it' : 'Drop it'}
          </Button>
        </div>
      </div>
    </Panel>
  )
}

function Form({ state }: { state: AgentState }) {
  const { isAdmin } = useMe()
  const start = {
    limits: Object.fromEntries(
      FIELDS.map(([k]) => [k, String(state.limits[k])])
    ) as Record<keyof PolicyLimits, string>,
    access: Object.fromEntries(
      state.access.map((a) => [a.field, a.effect])
    ) as Record<string, AccessEffect>,
  }
  const [draft, setDraft] = useState(start)
  const save = useAction(apiPutPolicy, (r) =>
    r.status === 'applied'
      ? 'Saved. Stricter limits apply now'
      : r.status === 'waiting_for_second_admin'
        ? 'Sent to a second admin'
        : 'Nothing changed'
  )
  // The figures disappear as soon as a limit changes: they'd be about old limits.
  const [tested, setTested] = useState('')
  const test = useAction(apiHackTest, () => {
    setTested(JSON.stringify(draft))
    return undefined
  })
  const policy = (): AgentPolicy => ({
    limits: Object.fromEntries(
      FIELDS.map(([k]) => [k, Number(draft.limits[k] || NaN)])
    ) as unknown as PolicyLimits,
    access: draft.access,
  })
  const locked = !isAdmin || !!state.pendingPolicy
  const changed = JSON.stringify(draft) !== JSON.stringify(start)
  return (
    <form
      className='space-y-6'
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate(policy())
      }}
    >
      <Panel
        title='Spending'
        side={
          !locked && (
            <Button
              type='button'
              size='sm'
              variant='outline'
              disabled={test.isPending}
              onClick={() => test.mutate(policy())}
            >
              Test these limits
            </Button>
          )
        }
      >
        <div className='divide-y'>
          {FIELDS.map(([k, label, help]) => (
            <div
              key={k}
              className='flex flex-wrap items-center justify-between gap-3 px-4 py-3'
            >
              <div>
                <Label htmlFor={k}>{label}</Label>
                <p
                  id={`${k}-help`}
                  className='mt-1 text-sm text-muted-foreground'
                >
                  {help}
                </p>
              </div>
              <div className='relative w-40'>
                <span
                  aria-hidden
                  className='absolute top-1/2 left-3 -translate-y-1/2 text-sm text-muted-foreground'
                >
                  €
                </span>
                <Input
                  id={k}
                  aria-describedby={`${k}-help`}
                  inputMode='numeric'
                  className='ps-7 text-end tabular-nums'
                  disabled={locked}
                  value={draft.limits[k]}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      limits: {
                        ...draft.limits,
                        [k]: e.target.value.replace(/\D/g, ''),
                      },
                    })
                  }
                />
              </div>
            </div>
          ))}
        </div>
      </Panel>

      {test.data && tested === JSON.stringify(draft) && (
        <Panel title='Hack test with these limits' side='Nothing is saved'>
          <HackFigures result={test.data} />
        </Panel>
      )}

      <Panel title='What the AI sees on a supplier invoice'>
        <div className='divide-y'>
          {state.access.map(({ field, effect }) => (
            <div
              key={field}
              className='flex items-center justify-between gap-3 px-4 py-2'
            >
              <span id={`f-${field}`} className='text-sm font-medium'>
                {field}
              </span>
              {locked ? (
                <span className='py-2 text-sm'>
                  <Effect effect={effect} />
                </span>
              ) : (
                <Select
                  value={draft.access[field]}
                  onValueChange={(v) =>
                    setDraft({
                      ...draft,
                      access: { ...draft.access, [field]: v as AccessEffect },
                    })
                  }
                >
                  <SelectTrigger
                    className='w-40'
                    aria-labelledby={`f-${field}`}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(['allow', 'mask', 'deny'] as const).map((e) => (
                      <SelectItem key={e} value={e}>
                        <Effect effect={e} />
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          ))}
        </div>
      </Panel>

      {!locked && (
        <div className='flex flex-wrap gap-2'>
          <Button type='submit' disabled={!changed || save.isPending}>
            Save changes
          </Button>
          {changed && (
            <Button
              type='button'
              variant='ghost'
              onClick={() => setDraft(start)}
            >
              Undo
            </Button>
          )}
        </div>
      )}
    </form>
  )
}

export function Limits() {
  const { isAdmin } = useMe()
  return (
    <Page
      title='AI limits'
      intro={
        isAdmin
          ? 'Making a limit stricter applies at once. Loosening anything needs a second admin.'
          : 'What the AI may spend and see. Only an admin can change this.'
      }
    >
      <AgentLoaded>
        {(state) => (
          <div className='max-w-3xl space-y-6'>
            {state.pendingPolicy && <Pending change={state.pendingPolicy} />}
            <Form
              // A change on the server restarts the form from the new values.
              key={JSON.stringify([
                state.limits,
                state.access,
                state.pendingPolicy?.id,
              ])}
              state={state}
            />
          </div>
        )}
      </AgentLoaded>
    </Page>
  )
}
