import { useEffect } from 'react'
import { Outlet, useNavigate } from '@tanstack/react-router'
import { Logo } from '@/assets/logo'
import { useSessionStore } from '@/stores/session-store'
import { apiMe } from '@/lib/api'
import { getCookie } from '@/lib/cookies'
import { cn } from '@/lib/utils'
import { LayoutProvider } from '@/context/layout-provider'
import { SearchProvider } from '@/context/search-provider'
import { Button } from '@/components/ui/button'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { AppSidebar } from '@/components/layout/app-sidebar'
import { TopBar } from '@/components/layout/top-bar'
import { SkipToMain } from '@/components/skip-to-main'

type AuthenticatedLayoutProps = {
  children?: React.ReactNode
}

export function AuthenticatedLayout({ children }: AuthenticatedLayoutProps) {
  const defaultOpen = getCookie('sidebar_state') !== 'false'
  const { mode, user, setMode, setUser } = useSessionStore()
  const navigate = useNavigate()

  // Probe the real API once: online → a signed-in user is required;
  // unreachable → say so. Nothing is ever shown without the server.
  useEffect(() => {
    let cancelled = false
    apiMe()
      .then((u) => {
        if (cancelled) return
        if (u) setUser(u)
        setMode('online')
      })
      .catch(() => {
        if (!cancelled) setMode('offline')
      })
    return () => {
      cancelled = true
    }
  }, [setMode, setUser])

  useEffect(() => {
    if (mode !== 'online' || user) return
    // Read the live URL at redirect time instead of subscribing to the
    // router location: while the router leaves this layout for /sign-in the
    // component can render once more, and re-running with the sign-in URL
    // as target would create a redirect loop.
    const here = window.location.pathname + window.location.search
    if (here.startsWith('/sign-in') || here.startsWith('/sign-up')) return
    navigate({
      to: '/sign-in',
      search: { redirect: here },
      replace: true,
    })
  }, [mode, user, navigate])

  if (mode === 'checking' || (mode === 'online' && !user)) {
    return (
      <div className='flex h-svh items-center justify-center text-sm text-muted-foreground'>
        Opening VIGIA…
      </div>
    )
  }

  if (mode === 'offline') {
    return (
      <div className='mx-auto flex h-svh max-w-sm flex-col justify-center gap-3 px-4'>
        <Logo />
        <h1 className='text-lg font-semibold'>Can't reach the VIGIA server</h1>
        <p className='text-sm text-muted-foreground'>
          Nothing is shown while the server is away, because access is checked
          there. Payments that were waiting are still waiting.
        </p>
        <Button className='w-fit' onClick={() => window.location.reload()}>
          Try again
        </Button>
      </div>
    )
  }

  return (
    <SearchProvider>
      <LayoutProvider>
        <SidebarProvider defaultOpen={defaultOpen}>
          <SkipToMain />
          <AppSidebar />
          <SidebarInset
            className={cn(
              // Set content container, so we can use container queries
              '@container/content',

              // If layout is fixed, set the height
              // to 100svh to prevent overflow
              'has-data-[layout=fixed]:h-svh',

              // If layout is fixed and sidebar is inset,
              // set the height to 100svh - spacing (total margins) to prevent overflow
              'peer-data-[variant=inset]:has-data-[layout=fixed]:h-[calc(100svh-(var(--spacing)*4))]'
            )}
          >
            <TopBar />
            {children ?? <Outlet />}
          </SidebarInset>
        </SidebarProvider>
      </LayoutProvider>
    </SearchProvider>
  )
}
