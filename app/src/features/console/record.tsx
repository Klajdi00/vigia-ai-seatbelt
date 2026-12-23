import { useState } from 'react'
import { Download, ShieldAlert, ShieldCheck } from 'lucide-react'
import { type AuditEntry } from '@/lib/api'
import { csvLine } from '@/lib/format'
import { useMe, useRecord } from '@/hooks/use-vigia'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { RecordList } from './record-list'
import { Empty, Loaded, Page, Panel } from './ui'

function download(entries: AuditEntry[]) {
  const keys = [
    'seq',
    'timestamp',
    'actor',
    'request',
    'decision',
    'detail',
    'prev_hash',
    'hash',
  ] as const
  const csv = [
    csvLine([...keys]),
    ...entries.map((e) => csvLine(keys.map((k) => e[k]))),
  ].join('\r\n')
  const url = URL.createObjectURL(
    new Blob([`\uFEFF${csv}`], { type: 'text/csv' })
  )
  const a = document.createElement('a')
  a.href = url
  a.download = `vigia-record-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

export function RecordPage() {
  const { isAdmin } = useMe()
  const [text, setText] = useState('')
  const query = useRecord()
  if (!isAdmin)
    return (
      <Page title='Record'>
        <Panel>
          <Empty>Only an admin can read the record.</Empty>
        </Panel>
      </Page>
    )
  return (
    <Page
      title='Record'
      intro='Everything people and the AI did. Each entry is sealed to the one before it, so an edit or a deletion in the middle shows.'
    >
      <Loaded query={query}>
        {({ entries, verification }) => {
          const q = text.trim().toLowerCase()
          const shown = entries.filter((e) =>
            `${e.actor} ${e.request} ${e.detail}`.toLowerCase().includes(q)
          )
          return (
            <div className='space-y-3'>
              <div className='flex flex-wrap items-center gap-3 text-sm'>
                {verification.valid ? (
                  <p className='flex items-center gap-2'>
                    <ShieldCheck aria-hidden className='size-4 text-success' />
                    Intact. {verification.checked} entries checked.
                  </p>
                ) : (
                  <p className='flex items-center gap-2 font-medium text-destructive'>
                    <ShieldAlert aria-hidden className='size-4' />
                    Altered at entry {verification.brokenAtSeq}. Don't rely on
                    anything after it.
                  </p>
                )}
                <div className='flex w-full gap-2 sm:ms-auto sm:w-auto'>
                  <Input
                    aria-label='Search the record'
                    placeholder='Search'
                    className='h-8 sm:w-56'
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                  />
                  <Button
                    size='sm'
                    variant='outline'
                    disabled={!shown.length}
                    onClick={() => download(shown)}
                  >
                    <Download aria-hidden /> Download
                  </Button>
                </div>
              </div>
              <Panel>
                {shown.length ? (
                  <RecordList entries={shown} />
                ) : (
                  <Empty>Nothing matches.</Empty>
                )}
              </Panel>
              {entries.length >= 500 && (
                <p className='text-sm text-muted-foreground'>
                  Showing the latest 500 entries.
                </p>
              )}
            </div>
          )
        }}
      </Loaded>
    </Page>
  )
}
