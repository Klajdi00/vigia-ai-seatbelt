import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiGetDocumentTypes, apiGetRules, apiPutRule } from '@/lib/api'
import { evaluateDocument, type FieldEffect } from '@/lib/fields'
import { EFFECT_LABEL } from '@/lib/format'
import { useAction, useMe } from '@/hooks/use-vigia'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Effect, Loaded, Page, Panel } from './ui'

const EFFECTS: FieldEffect[] = ['allow', 'mask', 'approval', 'deny']

export function Access() {
  const { isAdmin, email } = useMe()
  const [doc, setDoc] = useState('Client Invoices')
  const query = useQuery({
    queryKey: ['access', email],
    queryFn: async () => {
      const [types, rules] = await Promise.all([
        apiGetDocumentTypes(),
        apiGetRules(),
      ])
      return { ...types, rules: rules.rules }
    },
  })
  const save = useAction(
    apiPutRule,
    (_, r) =>
      `${r.role}: ${r.field} is now ${EFFECT_LABEL[r.effect].toLowerCase()}`
  )

  return (
    <Page
      title='Access by role'
      intro={`Which fields each role can see. Anything without a rule is hidden.${isAdmin ? ' Choose a cell to change it. Changes apply at once and go in the record.' : ''}`}
      actions={
        <Select value={doc} onValueChange={setDoc}>
          <SelectTrigger className='w-56' aria-label='Document type'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(query.data?.documents ?? [{ name: doc }]).map((d) => (
              <SelectItem key={d.name} value={d.name}>
                {d.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    >
      <Loaded query={query}>
        {({ documents, roles, rules }) => {
          const fields = documents.find((d) => d.name === doc)?.fields ?? []
          const byRole = roles.map((role) => ({
            role,
            cells: evaluateDocument(rules, role, doc).fields,
          }))
          const change = (role: string, field: string, effect: FieldEffect) => {
            const existing = rules.filter(
              (r) =>
                r.role === role &&
                r.document === doc &&
                r.field === field &&
                r.action === 'View'
            )
            const base = {
              role,
              document: doc,
              field,
              action: 'View',
              effect,
              enabled: true,
            }
            // Several rules for one cell: the strictest wins, so move them all.
            const ids = existing.length
              ? existing.map((r) => r.id)
              : [`cell-${role}-${doc}-${field}`]
            ids.forEach((id) => save.mutate({ ...base, id }))
          }
          return (
            <Panel>
              <Table>
                <TableHeader>
                  <TableRow className='hover:bg-transparent'>
                    <TableHead className='sticky left-0 bg-background ps-4'>
                      Role
                    </TableHead>
                    {fields.map((f) => (
                      <TableHead key={f.name} className='px-3'>
                        {f.name}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {byRole.map(({ role, cells }) => (
                    <TableRow key={role} className='hover:bg-transparent'>
                      <TableCell className='sticky left-0 bg-background ps-4 font-medium'>
                        {role}
                      </TableCell>
                      {cells.map((c) => (
                        <TableCell key={c.field} className='px-1'>
                          {isAdmin ? (
                            <DropdownMenu>
                              <DropdownMenuTrigger
                                className='rounded-md px-2 py-1.5 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring'
                                aria-label={`${role}, ${c.field}: ${EFFECT_LABEL[c.effect]}. Change`}
                              >
                                <Effect effect={c.effect} />
                              </DropdownMenuTrigger>
                              <DropdownMenuContent>
                                {EFFECTS.map((e) => (
                                  <DropdownMenuItem
                                    key={e}
                                    disabled={e === c.effect}
                                    onSelect={() => change(role, c.field, e)}
                                  >
                                    <Effect effect={e} />
                                  </DropdownMenuItem>
                                ))}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          ) : (
                            <span className='px-2'>
                              <Effect effect={c.effect} />
                            </span>
                          )}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Panel>
          )
        }}
      </Loaded>
    </Page>
  )
}
