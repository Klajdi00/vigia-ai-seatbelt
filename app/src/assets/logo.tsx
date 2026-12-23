import { type SVGProps } from 'react'
import { cn } from '@/lib/utils'

export function Logo({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox='0 0 24 24'
      xmlns='http://www.w3.org/2000/svg'
      aria-hidden='true'
      className={cn('size-6', className)}
      {...props}
    >
      <rect width='24' height='24' rx='4' className='fill-primary' />
      <path
        d='m6.2 8.2 5.8 9.6 5.8-9.6'
        fill='none'
        strokeWidth='2.4'
        strokeLinecap='square'
        className='stroke-primary-foreground'
      />
      <circle cx='12' cy='7.6' r='1.9' className='fill-primary-foreground' />
    </svg>
  )
}
