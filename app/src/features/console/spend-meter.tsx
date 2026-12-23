import { type AgentState } from '@/lib/api'
import { money } from '@/lib/format'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'

/** The budget for 24 hours: paid, held for approval, and what is left. */
export function SpendMeter({ state }: { state: AgentState }) {
  const { paid, waiting } = state.today
  const max = state.limits.maxPerDay
  const left = Math.max(0, max - paid - waiting)
  const parts = [
    { name: 'Paid', value: paid, color: 'bg-chart-1' },
    { name: 'Held for approval', value: waiting, color: 'bg-chart-2' },
    { name: 'Left', value: left, color: 'bg-secondary' },
  ]
  return (
    <div className='space-y-4 p-4 text-sm'>
      <div>
        <p className='text-3xl font-semibold tabular-nums'>{money(left)}</p>
        <p className='text-muted-foreground'>
          left of the {money(max)} the AI may spend in 24 hours
        </p>
      </div>
      <div className='flex h-3 gap-0.5'>
        {parts
          .filter((p) => p.value > 0)
          .map((p) => (
            <Tooltip key={p.name}>
              <TooltipTrigger
                aria-label={`${p.name}: ${money(p.value)}`}
                className={`min-w-1 rounded-xs outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring ${p.color}`}
                style={{ flexGrow: p.value, flexBasis: 0 }}
              />
              <TooltipContent>
                {p.name}: {money(p.value)}
              </TooltipContent>
            </Tooltip>
          ))}
      </div>
      <dl className='space-y-1.5'>
        {parts.map((p) => (
          <div key={p.name} className='flex items-center gap-2'>
            <span aria-hidden className={`size-2.5 rounded-xs ${p.color}`} />
            <dt>{p.name}</dt>
            <dd className='ms-auto tabular-nums'>{money(p.value)}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
