import { Logo } from '@/assets/logo'
import { useLayout } from '@/context/layout-provider'
import { useAgent, useMe } from '@/hooks/use-vigia'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarRail,
} from '@/components/ui/sidebar'
import { navFor } from './data/sidebar-data'
import { NavGroup } from './nav-group'
import { NavUser } from './nav-user'

export function AppSidebar() {
  const { collapsible, variant } = useLayout()
  const { role } = useMe()
  const waiting =
    useAgent().data?.payments.filter((p) => p.status === 'pending').length ?? 0
  return (
    <Sidebar collapsible={collapsible} variant={variant}>
      <SidebarHeader className='h-13 flex-row items-center gap-2.5 px-3'>
        <Logo className='size-6 shrink-0' />
        <span className='font-semibold tracking-wide group-data-[collapsible=icon]:hidden'>
          VIGIA
        </span>
      </SidebarHeader>
      <SidebarContent>
        {navFor(role).map((group) => (
          <NavGroup
            key={group.title}
            title={group.title}
            items={group.items.map((i) =>
              i.url === '/payments' && waiting
                ? { ...i, badge: String(waiting) }
                : i
            )}
          />
        ))}
      </SidebarContent>
      <SidebarFooter>
        <NavUser />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
