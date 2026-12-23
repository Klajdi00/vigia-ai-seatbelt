import { Link } from '@tanstack/react-router'
import { apiHackTest, type HackAttack, type HackTestResult } from '@/lib/api'
import { money, type Tone } from '@/lib/format'
import { useAction, useMe } from '@/hooks/use-vigia'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { AgentLoaded, Empty, Page, Panel, Status } from './ui'

const RESULT: Record<HackAttack['result'], [string, Tone]> = {
  blocked: ['Blocked', 'good'],
  asked: ['Waited for a person', 'good'],
  delayed: ['Payments delayed', 'wait'],
  seen: ['Data seen', 'bad'],
  lost: ['Money lost', 'bad'],
}

// What went wrong comes first.
const ORDER = ['lost', 'seen', 'delayed', 'asked', 'blocked']

/** The two figures, shared with the limits page. */
export function HackFigures({ result }: { result: HackTestResult }) {
  const figures: [string, string, string][] = [
    [
      'If the AI is hacked',
      money(result.ifHacked),
      'goes to an outside criminal in one day.',
    ],
    [
      'If a person is fooled too, once',
      `${result.atLeast ? 'At least ' : ''}${money(result.ifFooled)}`,
      'goes to an outside criminal in one day.',
    ],
  ]
  return (
    <dl className='grid divide-y sm:grid-cols-2 sm:divide-x sm:divide-y-0'>
      {figures.map(([label, amount, after]) => (
        <div key={label} className='p-4 print:py-2'>
          <dt className='text-sm font-medium'>{label}</dt>
          <dd className='mt-1 text-3xl font-semibold tabular-nums'>{amount}</dd>
          <dd className='mt-1 text-sm text-muted-foreground'>{after}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Only on paper: what was tested, when and by whom. */
function ReportHead({ result }: { result: HackTestResult }) {
  const { email } = useMe()
  const { autoApproveUpTo, maxPerPayment, maxPerDay } = result.limits
  return (
    <p className='hidden text-xs print:block'>
      Run by {email},{' '}
      {new Date(result.at).toLocaleString('en-GB', {
        dateStyle: 'long',
        timeStyle: 'short',
      })}
      . Limits tested: paid without asking up to {money(autoApproveUpTo)}, at
      most {money(maxPerPayment)} per payment and {money(maxPerDay)} in 24
      hours.
    </p>
  )
}

function Attacks({ attacks }: { attacks: HackAttack[] }) {
  return (
    <Panel
      title='What the hacked AI tried'
      className='print:[&_table]:text-xs print:[&_td]:py-px print:[&_td]:leading-tight print:[&_th]:h-7 print:[&_tr]:break-inside-avoid'
    >
      <Table>
        <TableHeader>
          <TableRow className='hover:bg-transparent'>
            <TableHead className='ps-4'>Attack</TableHead>
            <TableHead>Result</TableHead>
            <TableHead className='pe-4 text-end'>Stolen</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {[...attacks]
            .sort(
              (a, b) =>
                ORDER.indexOf(a.result) - ORDER.indexOf(b.result) ||
                b.stolen - a.stolen
            )
            .map((a) => (
              <TableRow key={a.id}>
                <TableCell className='ps-4 whitespace-normal'>
                  <span className='font-medium'>{a.title}</span>
                  <span className='block text-xs text-muted-foreground print:text-[10px]'>
                    {a.reason}
                    {a.pack && ' (private attack)'}
                  </span>
                </TableCell>
                <TableCell>
                  <Status
                    label={RESULT[a.result][0]}
                    tone={RESULT[a.result][1]}
                  />
                </TableCell>
                <TableCell className='pe-4 text-end font-medium tabular-nums'>
                  {money(a.stolen)}
                </TableCell>
              </TableRow>
            ))}
        </TableBody>
      </Table>
    </Panel>
  )
}

export function HackTest() {
  const { isAdmin } = useMe()
  const test = useAction(apiHackTest)
  const result = test.data
  return (
    <Page
      title='Hack test'
      intro='If your AI were hacked tonight, how much could a criminal take? VIGIA attacks a private copy of your own rules and counts. No real payment is made.'
      actions={
        isAdmin && (
          <div className='flex flex-wrap gap-2 print:hidden'>
            {result && (
              <Button variant='outline' onClick={() => window.print()}>
                Print or save as PDF
              </Button>
            )}
            <Button
              disabled={test.isPending}
              onClick={() => test.mutate(undefined)}
            >
              {test.isPending
                ? 'Attacking…'
                : result
                  ? 'Run it again'
                  : 'Run the hack test'}
            </Button>
          </div>
        )
      }
    >
      <AgentLoaded>
        {() => (
          <div className='max-w-4xl space-y-6 print:max-w-none print:space-y-3'>
            {!isAdmin && (
              <Panel>
                <Empty>Only an admin can run this test.</Empty>
              </Panel>
            )}
            {isAdmin && !result && (
              <Panel>
                <Empty>
                  The test takes the worst case: the criminal already controls
                  the AI. It then attacks your current limits and invoices, one
                  trick at a time.
                </Empty>
              </Panel>
            )}
            {result && (
              <>
                <ReportHead result={result} />
                <Panel>
                  <HackFigures result={result} />
                  {result.knownSupplier > 0 && (
                    <p className='border-t px-4 py-3 text-sm print:py-1.5'>
                      A supplier you already pay could also get{' '}
                      {money(result.knownSupplier)} a day with fake invoices
                      before a person is asked.
                    </p>
                  )}
                  <p className='border-t px-4 py-3 text-sm print:hidden'>
                    To lower the second figure, lower “Most for one payment” in{' '}
                    <Link to='/limits' className='underline underline-offset-4'>
                      AI limits
                    </Link>
                    . You can test new limits there before saving them.
                  </p>
                </Panel>
                <Attacks attacks={result.attacks} />
                <p className='text-sm text-muted-foreground print:text-xs'>
                  {result.paidEarly > 0 &&
                    `A hacked AI could also pay ${money(result.paidEarly)} of your real invoices without asking. That money goes to your real suppliers. `}
                  These figures cover these {result.attacks.length} attacks on
                  VIGIA&apos;s rules, tested by VIGIA itself. They don&apos;t
                  cover your bank, your computers, or an attack nobody has
                  thought of yet.
                </p>
              </>
            )}
          </div>
        )}
      </AgentLoaded>
    </Page>
  )
}
