import { ChevronsUpDown, Laptop, LogOut, Moon, Sun } from 'lucide-react'
import { getDisplayNameInitials } from '@/lib/utils'
import { useTheme } from '@/context/theme-provider'
import useDialogState from '@/hooks/use-dialog-state'
import { useMe } from '@/hooks/use-vigia'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar'
import { SignOutDialog } from '@/components/sign-out-dialog'

export function NavUser() {
  const { isMobile } = useSidebar()
  const { theme, setTheme } = useTheme()
  const [open, setOpen] = useDialogState()
  const { name, email, role } = useMe()

  return (
    <>
      <SidebarMenu>
        <SidebarMenuItem>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <SidebarMenuButton size='lg' tooltip={name}>
                <span className='flex size-8 shrink-0 items-center justify-center rounded-md bg-sidebar-accent text-xs font-semibold text-sidebar-accent-foreground'>
                  {getDisplayNameInitials(name)}
                </span>
                <span className='grid flex-1 text-start leading-tight'>
                  <span className='truncate text-sm font-medium'>{name}</span>
                  <span className='truncate text-xs text-muted-foreground'>
                    {role}
                  </span>
                </span>
                <ChevronsUpDown aria-hidden className='ms-auto size-4' />
              </SidebarMenuButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              className='min-w-56'
              side={isMobile ? 'bottom' : 'right'}
              align='end'
            >
              <DropdownMenuLabel className='font-normal text-muted-foreground'>
                {email}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuRadioGroup
                value={theme}
                onValueChange={(v) => setTheme(v as typeof theme)}
              >
                <DropdownMenuRadioItem value='light'>
                  <Sun aria-hidden /> Light
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value='dark'>
                  <Moon aria-hidden /> Dark
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value='system'>
                  <Laptop aria-hidden /> Same as this device
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setOpen(true)}>
                <LogOut aria-hidden /> Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarMenuItem>
      </SidebarMenu>
      <SignOutDialog open={!!open} onOpenChange={setOpen} />
    </>
  )
}
