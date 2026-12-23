import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiAddPerson, apiGetPeople } from '@/lib/api'
import { FIELD_ROLES } from '@/lib/fields'
import { day } from '@/lib/format'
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
import { PasswordInput } from '@/components/password-input'
import { Empty, Loaded, Page, Panel } from './ui'

const BLANK = { name: '', email: '', role: 'Accountant', password: '' }

function AddPerson() {
  const [open, setOpen] = useState(false)
  const [p, setP] = useState(BLANK)
  const add = useAction(apiAddPerson, (_, v) => {
    setOpen(false)
    setP(BLANK)
    return `${v.name} can sign in now`
  })
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>Add a person</Button>
      </DialogTrigger>
      <DialogContent className='sm:max-w-md'>
        <form
          className='space-y-4'
          onSubmit={(e) => {
            e.preventDefault()
            add.mutate(p)
          }}
        >
          <DialogHeader>
            <DialogTitle>Add a person</DialogTitle>
            <DialogDescription>
              Give them the password yourself. VIGIA doesn't send emails.
            </DialogDescription>
          </DialogHeader>
          <div className='space-y-1.5'>
            <Label htmlFor='p-name'>Name</Label>
            <Input
              id='p-name'
              required
              value={p.name}
              onChange={(e) => setP({ ...p, name: e.target.value })}
            />
          </div>
          <div className='space-y-1.5'>
            <Label htmlFor='p-email'>Email</Label>
            <Input
              id='p-email'
              type='email'
              required
              value={p.email}
              onChange={(e) => setP({ ...p, email: e.target.value })}
            />
          </div>
          <div className='space-y-1.5'>
            <Label htmlFor='p-role'>Role</Label>
            <Select
              value={p.role}
              onValueChange={(role) => setP({ ...p, role })}
            >
              <SelectTrigger id='p-role' className='w-full'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FIELD_ROLES.map((r) => (
                  <SelectItem key={r} value={r}>
                    {r}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className='space-y-1.5'>
            <Label htmlFor='p-pass'>Password, at least 12 characters</Label>
            <PasswordInput
              id='p-pass'
              required
              minLength={12}
              autoComplete='new-password'
              value={p.password}
              onChange={(e) => setP({ ...p, password: e.target.value })}
            />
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

export function People() {
  const { isAdmin, email } = useMe()
  const query = useQuery({
    queryKey: ['people', email],
    queryFn: apiGetPeople,
    enabled: isAdmin,
  })
  if (!isAdmin)
    return (
      <Page title='People'>
        <Panel>
          <Empty>Only an admin can see who has an account.</Empty>
        </Panel>
      </Page>
    )
  return (
    <Page
      title='People'
      intro='Who can sign in, and with which role.'
      actions={<AddPerson />}
    >
      <Loaded query={query}>
        {({ users }) => (
          <Panel>
            <Table>
              <TableHeader>
                <TableRow className='hover:bg-transparent'>
                  <TableHead className='ps-4'>Name</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead className='pe-4'>Added</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.map((u) => (
                  <TableRow key={u.email}>
                    <TableCell className='ps-4'>
                      <span className='font-medium'>{u.name}</span>
                      <span className='block text-xs text-muted-foreground'>
                        {u.email}
                      </span>
                    </TableCell>
                    <TableCell>{u.role}</TableCell>
                    <TableCell className='pe-4'>{day(u.created_at)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Panel>
        )}
      </Loaded>
    </Page>
  )
}
