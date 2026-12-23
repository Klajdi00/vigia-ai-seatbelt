import { type ReactNode } from 'react'
import { Ban, Check, Clock, Eye, EyeOff, Minus, ScanEye } from 'lucide-react'
import type { AgentState } from '@/lib/api'
import type { FieldEffect } from '@/lib/fields'
import { EFFECT_LABEL, errorText, type Tone } from '@/lib/format'
import { cn } from '@/lib/utils'
import { isAgentOff, useAgent } from '@/hooks/use-vigia'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Main } from '@/components/layout/main'

export function Page({
  title,
  intro,
  actions,
  children,
}: {
  title: string
  intro?: ReactNode
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <Main className='space-y-6 md:px-8'>
      <div className='flex flex-wrap items-end justify-between gap-x-6 gap-y-3'>
        <div className='max-w-2xl'>
          <h1 className='text-xl font-semibold'>{title}</h1>
          {intro && (
            <p className='mt-1 text-sm text-muted-foreground'>{intro}</p>
          )}
        </div>
        {actions}
      </div>
      {children}
    </Main>
  )
}

export function Panel({
  title,
  side,
  children,
  className,
}: {
  title?: ReactNode
  side?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cn('min-w-0 rounded-md border', className)}>
      {title && (
        <header className='flex min-h-11 flex-wrap items-center justify-between gap-2 border-b px-4 py-2'>
          <h2 className='text-sm font-semibold'>{title}</h2>
          <div className='text-sm'>{side}</div>
        </header>
      )}
      {children}
    </section>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className='px-4 py-8 text-sm text-muted-foreground'>{children}</p>
}

const TONE: Record<Tone, [typeof Check, string]> = {
  good: [Check, 'text-success'],
  wait: [Clock, 'text-warning'],
  bad: [Ban, 'text-destructive'],
  plain: [Minus, 'text-muted-foreground'],
}

export function Status({ label, tone }: { label: string; tone: Tone }) {
  const [Icon, color] = TONE[tone]
  return (
    <span className='inline-flex items-center gap-1.5 whitespace-nowrap'>
      <Icon aria-hidden className={cn('size-3.5 shrink-0', color)} />
      {label}
    </span>
  )
}

const EFFECT: Record<FieldEffect, [typeof Eye, string]> = {
  allow: [Eye, 'text-success'],
  mask: [ScanEye, 'text-warning'],
  approval: [Clock, 'text-warning'],
  deny: [EyeOff, 'text-muted-foreground'],
}

export function Effect({ effect }: { effect: FieldEffect }) {
  const [Icon, color] = EFFECT[effect]
  return (
    <span className='inline-flex items-center gap-1.5 whitespace-nowrap'>
      <Icon aria-hidden className={cn('size-3.5 shrink-0', color)} />
      {EFFECT_LABEL[effect]}
    </span>
  )
}

/** Loading, failed and empty-handed states shared by every page. */
export function Loaded<T>({
  query,
  children,
}: {
  query: {
    data?: T
    error: unknown
    isPending: boolean
    refetch: () => unknown
  }
  children: (data: T) => ReactNode
}) {
  if (query.data !== undefined) return children(query.data)
  if (query.isPending)
    return (
      <div className='space-y-3' aria-label='Loading'>
        <Skeleton className='h-24 w-full' />
        <Skeleton className='h-48 w-full' />
      </div>
    )
  if (isAgentOff(query.error))
    return (
      <Panel>
        <Empty>
          No AI is connected to this server yet. Once one is, its work, payments
          and limits appear here.
        </Empty>
      </Panel>
    )
  return (
    <Panel>
      <div className='space-y-3 px-4 py-6 text-sm'>
        <p>{errorText(query.error)}</p>
        <Button variant='outline' size='sm' onClick={() => query.refetch()}>
          Try again
        </Button>
      </div>
    </Panel>
  )
}

export function AgentLoaded({
  children,
}: {
  children: (state: AgentState) => ReactNode
}) {
  return <Loaded query={useAgent()}>{children}</Loaded>
}
