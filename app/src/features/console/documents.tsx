import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  apiAsk,
  apiDepositInvoice,
  apiGetRecords,
  type FieldView,
  type RecordView,
} from '@/lib/api'
import { DOCUMENTS } from '@/lib/fields'
import { AGENT_ROLES, EFFECT_LABEL } from '@/lib/format'
import { useAction, useMe } from '@/hooks/use-vigia'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Empty, Loaded, Page, Panel } from './ui'

const QUESTIONS = [
  'Which invoices are more than 30 days overdue?',
  'What is the total by client?',
  'What is the average margin?',
]
const INVOICE = DOCUMENTS.find((d) => d.name === 'Client Invoices')!.fields
const NEW_INVOICE: Record<string, string> = { Status: 'Unpaid' }

function AddInvoice() {
  const [open, setOpen] = useState(false)
  const [values, setValues] = useState(NEW_INVOICE)
  const add = useAction(apiDepositInvoice, (r) => {
    setOpen(false)
    setValues(NEW_INVOICE)
    return `Added ${r.label}`
  })
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>Add an invoice</Button>
      </DialogTrigger>
      <DialogContent className='sm:max-w-lg'>
        <form
          className='space-y-4'
          onSubmit={(e) => {
            e.preventDefault()
            add.mutate(
              Object.fromEntries(
                Object.entries(values).filter(([, v]) => v.trim())
              )
            )
          }}
        >
          <DialogHeader>
            <DialogTitle>Add a client invoice</DialogTitle>
            <DialogDescription>
              Each role then sees only its own fields.
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-4 sm:grid-cols-2'>
            {INVOICE.map(({ name }) => (
              <div key={name} className='space-y-1.5'>
                <Label htmlFor={`i-${name}`}>{name}</Label>
                <Input
                  id={`i-${name}`}
                  type={name.endsWith('Date') ? 'date' : 'text'}
                  required={['Number', 'Client', 'Amount'].includes(name)}
                  value={values[name] ?? ''}
                  onChange={(e) =>
                    setValues({ ...values, [name]: e.target.value })
                  }
                />
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button type='submit' disabled={add.isPending}>
              Add
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Ask() {
  const [question, setQuestion] = useState('')
  const ask = useAction(apiAsk)
  const send = (q: string) => {
    setQuestion(q)
    if (q.trim()) ask.mutate(q.trim())
  }
  return (
    <Panel title='Ask about these documents'>
      <form
        className='space-y-3 p-4 text-sm'
        onSubmit={(e) => {
          e.preventDefault()
          send(question)
        }}
      >
        <div className='flex gap-2'>
          <Input
            aria-label='Your question'
            maxLength={500}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <Button type='submit' disabled={!question.trim() || ask.isPending}>
            Ask
          </Button>
        </div>
        <div className='flex flex-wrap gap-x-4 gap-y-1'>
          {QUESTIONS.map((q) => (
            <button
              key={q}
              type='button'
              className='text-start text-muted-foreground underline underline-offset-4 hover:text-foreground'
              onClick={() => send(q)}
            >
              {q}
            </button>
          ))}
        </div>
        {ask.data && (
          <div className='space-y-2 border-t pt-3' aria-live='polite'>
            <p className='whitespace-pre-wrap'>{ask.data.answer}</p>
            {ask.data.hidden.length > 0 && (
              <p className='text-muted-foreground'>
                Kept from the assistant because of your role:{' '}
                {ask.data.hidden.map((h) => h.field).join(', ')}.
              </p>
            )}
          </div>
        )}
      </form>
    </Panel>
  )
}

function Cell({ view }: { view?: FieldView }) {
  if (!view) return null
  if (view.effect === 'allow') return <>{view.display}</>
  if (view.effect === 'mask')
    return (
      <span className='text-muted-foreground' title='Masked for your role'>
        {view.display}
      </span>
    )
  return (
    <span className='text-muted-foreground italic'>
      {EFFECT_LABEL[view.effect]}
    </span>
  )
}

function DocumentTable({ type, rows }: { type: string; rows: RecordView[] }) {
  const fields = [...new Set(rows.flatMap((r) => r.fields.map((f) => f.field)))]
  return (
    <Panel title={type}>
      <Table>
        <TableHeader>
          <TableRow className='hover:bg-transparent'>
            {fields.map((f) => (
              <TableHead key={f} className='px-4'>
                {f}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id}>
              {fields.map((f) => (
                <TableCell key={f} className='px-4 tabular-nums'>
                  <Cell view={r.fields.find((x) => x.field === f)} />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Panel>
  )
}

export function Documents() {
  const { email, role } = useMe()
  const query = useQuery({
    queryKey: ['documents', email],
    queryFn: apiGetRecords,
  })
  return (
    <Page
      title='Documents'
      intro={`Shown exactly as the assistant receives them for your role, ${role}.`}
      actions={AGENT_ROLES.includes(role) && <AddInvoice />}
    >
      <Loaded query={query}>
        {({ records, deniedDocuments }) => (
          <div className='space-y-6'>
            <Ask />
            {[...new Set(records.map((r) => r.type))].map((type) => (
              <DocumentTable
                key={type}
                type={type}
                rows={records.filter((r) => r.type === type)}
              />
            ))}
            {records.length === 0 && (
              <Panel>
                <Empty>
                  {deniedDocuments.length
                    ? `Your role can't open: ${deniedDocuments.join(', ')}.`
                    : 'No documents yet.'}
                </Empty>
              </Panel>
            )}
          </div>
        )}
      </Loaded>
    </Page>
  )
}
