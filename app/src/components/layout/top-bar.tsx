import { CircleStop, Play } from 'lucide-react'
import { useAgent, useMe, useStop } from '@/hooks/use-vigia'
import { Button } from '@/components/ui/button'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { Search } from '@/components/search'

/** The stop control lives here so it is one click away on every page. */
export function TopBar() {
  const { data } = useAgent()
  const { isAdmin } = useMe()
  const stop = useStop()
  const working = data?.runs[0]?.status === 'running'

  return (
    <header className='sticky top-0 z-40 border-b bg-background'>
      <div className='flex h-13 items-center gap-3 px-4 md:px-8'>
        <SidebarTrigger className='-ms-2' />
        <Search placeholder='Go to…' className='hidden sm:flex' />
        {data && (
          <div className='ms-auto flex items-center gap-3 text-sm'>
            <span role='status' className='flex items-center gap-2'>
              <span
                aria-hidden
                className={`size-2 rounded-full ${data.stopped ? 'bg-destructive' : 'bg-success'} ${working && !data.stopped ? 'motion-safe:animate-pulse' : ''}`}
              />
              {data.stopped
                ? 'AI stopped'
                : working
                  ? 'AI working'
                  : 'AI ready'}
            </span>
            {data.stopped ? (
              isAdmin && (
                <Button
                  size='sm'
                  variant='outline'
                  disabled={stop.isPending}
                  onClick={() => stop.mutate(false)}
                >
                  <Play aria-hidden /> Resume
                </Button>
              )
            ) : (
              <Button
                size='sm'
                variant='outline'
                className='border-destructive/50 text-destructive hover:bg-danger-surface hover:text-destructive'
                disabled={stop.isPending}
                onClick={() => stop.mutate(true)}
              >
                <CircleStop aria-hidden /> Stop the AI
              </Button>
            )}
          </div>
        )}
      </div>
      {data?.stopped && (
        <p className='border-t bg-danger-surface px-4 py-2 text-sm md:px-8'>
          The AI can't read, ask or pay anything until{' '}
          {isAdmin ? 'you resume it' : 'an admin resumes it'}.
        </p>
      )}
    </header>
  )
}
