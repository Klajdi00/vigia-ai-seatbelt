import { useState } from 'react'
import { type PaymentStatus } from '@/lib/api'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PaymentSheet } from './payment-sheet'
import { PaymentsTable } from './payments-table'
import { AddSupplierInvoice, UnpaidInvoices } from './supplier-invoices'
import { AgentLoaded, Empty, Page, Panel } from './ui'

const FILTERS: [string, PaymentStatus[] | null][] = [
  ['All', null],
  ['Waiting', ['pending']],
  ['Paid', ['paid', 'paying', 'approved']],
  ['Not paid', ['refused', 'failed', 'expired']],
]

export function Payments() {
  const [filter, setFilter] = useState('All')
  const [open, setOpen] = useState<string>()
  return (
    <Page
      title='Payments'
      intro='Every payment the AI has asked for, and what happened to it.'
      actions={<AddSupplierInvoice />}
    >
      <AgentLoaded>
        {(state) => {
          const count = (s: PaymentStatus[] | null) =>
            state.payments.filter((p) => !s || s.includes(p.status)).length
          const wanted = FILTERS.find(([name]) => name === filter)?.[1]
          const shown = state.payments
            .filter((p) => !wanted || wanted.includes(p.status))
            .reverse()
          return (
            <div className='space-y-4'>
              <Tabs value={filter} onValueChange={setFilter}>
                <TabsList>
                  {FILTERS.map(([name, s]) => (
                    <TabsTrigger key={name} value={name}>
                      {name}
                      <span className='text-muted-foreground tabular-nums'>
                        {count(s)}
                      </span>
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
              <Panel>
                {shown.length ? (
                  <PaymentsTable payments={shown} onOpen={setOpen} />
                ) : (
                  <Empty>No payments here.</Empty>
                )}
              </Panel>
              <UnpaidInvoices invoices={state.unpaid} />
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
