import { useEffect, useState } from 'react'
import { apiAddSupplierInvoice, type UnpaidInvoice } from '@/lib/api'
import { day, money } from '@/lib/format'
import {
  readInvoiceText,
  type InvoiceDraft,
  type InvoiceField,
} from '@/lib/invoice-text'
import { PdfProblem, readPdfLines } from '@/lib/read-pdf'
import { useAction } from '@/hooks/use-vigia'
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
import { Panel } from './ui'

const FIELDS: InvoiceField[] = [
  'Supplier',
  'Number',
  'Amount',
  'Due Date',
  'Supplier IBAN',
]

function InvoiceForm({ onDone }: { onDone: () => void }) {
  const [values, setValues] = useState<InvoiceDraft>({})
  const [note, setNote] = useState('')
  const [reading, setReading] = useState(false)
  const [link, setLink] = useState('')
  useEffect(() => () => URL.revokeObjectURL(link), [link])
  const add = useAction(apiAddSupplierInvoice, () => {
    onDone()
    return 'Invoice added'
  })

  async function read(file?: File) {
    if (!file) return
    setReading(true)
    setValues({})
    setLink('')
    try {
      const draft = readInvoiceText(await readPdfLines(file))
      const missing = FIELDS.filter((f) => !draft[f])
      setValues(draft)
      setLink(
        URL.createObjectURL(new Blob([file], { type: 'application/pdf' }))
      )
      setNote(
        missing.length
          ? `Not found in the PDF: ${missing.join(', ')}. Fill these in and check the rest.`
          : 'Check every field against the PDF, above all the account number.'
      )
    } catch (e) {
      setNote(e instanceof PdfProblem ? e.message : "This file can't be read.")
    } finally {
      setReading(false)
    }
  }

  return (
    <form
      className='space-y-4'
      onSubmit={(e) => {
        e.preventDefault()
        add.mutate(values)
      }}
    >
      <DialogHeader>
        <DialogTitle>Add a supplier invoice</DialogTitle>
        <DialogDescription>
          The PDF is read on this computer and is not uploaded. Only the fields
          below are saved.
        </DialogDescription>
      </DialogHeader>
      <div className='space-y-1.5'>
        <Label htmlFor='pdf'>PDF invoice (optional)</Label>
        <Input
          id='pdf'
          type='file'
          accept='application/pdf,.pdf'
          disabled={reading}
          onChange={(e) => void read(e.target.files?.[0])}
        />
      </div>
      <div aria-live='polite' className='text-sm'>
        {reading ? (
          'Reading the PDF…'
        ) : (
          <>
            {note}{' '}
            {link && (
              <a
                href={link}
                target='_blank'
                rel='noreferrer'
                className='underline underline-offset-4'
              >
                Open the PDF
              </a>
            )}
          </>
        )}
      </div>
      <div className='grid gap-4 sm:grid-cols-2'>
        {FIELDS.map((name) => (
          <div
            key={name}
            className={
              name === 'Supplier IBAN'
                ? 'space-y-1.5 sm:col-span-2'
                : 'space-y-1.5'
            }
          >
            <Label htmlFor={`s-${name}`}>{name}</Label>
            <Input
              id={`s-${name}`}
              type={name === 'Due Date' ? 'date' : 'text'}
              className={name === 'Supplier IBAN' ? 'font-mono' : undefined}
              autoComplete='off'
              maxLength={100}
              required
              value={values[name] ?? ''}
              onChange={(e) => setValues({ ...values, [name]: e.target.value })}
            />
          </div>
        ))}
      </div>
      <DialogFooter>
        <Button type='submit' disabled={reading || add.isPending}>
          Add the invoice
        </Button>
      </DialogFooter>
    </form>
  )
}

export function AddSupplierInvoice() {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>Add a supplier invoice</Button>
      </DialogTrigger>
      <DialogContent className='sm:max-w-lg'>
        <InvoiceForm onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  )
}

export function UnpaidInvoices({ invoices }: { invoices: UnpaidInvoice[] }) {
  if (!invoices.length) return null
  return (
    <Panel title='Unpaid invoices the AI can ask to pay'>
      <Table>
        <TableHeader>
          <TableRow className='hover:bg-transparent'>
            <TableHead className='ps-4'>Supplier</TableHead>
            <TableHead className='text-end'>Amount</TableHead>
            <TableHead className='ps-6'>Due</TableHead>
            <TableHead className='hidden pe-4 md:table-cell'>
              Added by
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {invoices.map((i) => (
            <TableRow key={i.id}>
              <TableCell className='ps-4'>
                <span className='font-medium'>{i.supplier}</span>
                <span className='block text-xs text-muted-foreground'>
                  {i.number}
                </span>
              </TableCell>
              <TableCell className='text-end font-medium tabular-nums'>
                {money(i.amount)}
              </TableCell>
              <TableCell className='ps-6'>{day(i.dueDate)}</TableCell>
              <TableCell className='hidden pe-4 md:table-cell'>
                {i.addedBy ?? ''}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Panel>
  )
}
