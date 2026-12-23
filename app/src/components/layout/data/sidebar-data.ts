import {
  Bot,
  FileText,
  LayoutDashboard,
  ListChecks,
  ScrollText,
  ShieldAlert,
  SlidersHorizontal,
  TableProperties,
  TriangleAlert,
  Users,
} from 'lucide-react'
import { ADMIN_ROLES, AGENT_ROLES } from '@/lib/format'
import { type NavGroup } from '../types'

const groups: (NavGroup & { roles?: Record<string, string[]> })[] = [
  {
    title: 'Work',
    roles: {
      '/': AGENT_ROLES,
      '/payments': AGENT_ROLES,
      '/agent': AGENT_ROLES,
    },
    items: [
      { title: 'Overview', url: '/', icon: LayoutDashboard },
      { title: 'Payments', url: '/payments', icon: ListChecks },
      { title: 'AI tasks', url: '/agent', icon: Bot },
      { title: 'Documents', url: '/documents', icon: FileText },
    ],
  },
  {
    title: 'Control',
    roles: {
      '/limits': AGENT_ROLES,
      '/hack-test': ADMIN_ROLES,
      '/record': ADMIN_ROLES,
      '/people': ADMIN_ROLES,
    },
    items: [
      { title: 'AI limits', url: '/limits', icon: SlidersHorizontal },
      { title: 'Hack test', url: '/hack-test', icon: ShieldAlert },
      { title: 'Access by role', url: '/access', icon: TableProperties },
      { title: 'Alerts', url: '/alerts', icon: TriangleAlert },
      { title: 'Record', url: '/record', icon: ScrollText },
      { title: 'People', url: '/people', icon: Users },
    ],
  },
]

/** Only the pages this role can use. The server checks every request anyway. */
export function navFor(role: string): NavGroup[] {
  return groups.map(({ title, items, roles }) => ({
    title,
    items: items.filter((i) => {
      const allowed = i.url && roles?.[i.url]
      return !allowed || allowed.includes(role)
    }),
  }))
}
