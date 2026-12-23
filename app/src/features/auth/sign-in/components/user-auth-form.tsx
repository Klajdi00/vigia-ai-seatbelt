import { useState } from 'react'
import { z } from 'zod'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useNavigate } from '@tanstack/react-router'
import { Loader2, LogIn } from 'lucide-react'
import { toast } from 'sonner'
import { useAuthStore } from '@/stores/auth-store'
import { useSessionStore } from '@/stores/session-store'
import { ApiError, ApiUnreachableError, apiLogin } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PasswordInput } from '@/components/password-input'

const formSchema = z.object({
  email: z.email({
    error: (iss) => (iss.input === '' ? 'Please enter your email.' : undefined),
  }),
  password: z
    .string()
    .min(1, 'Please enter your password.')
    .min(7, 'Password must be at least 7 characters long.'),
})

interface UserAuthFormProps extends React.HTMLAttributes<HTMLFormElement> {
  redirectTo?: string
}

const ERROR_MESSAGES: Record<string, string> = {
  invalid_credentials: 'Incorrect email or password.',
  too_many_attempts: 'Too many attempts. Please try again in a few minutes.',
  invalid_totp: 'Invalid two-factor authentication code.',
  mfa_required: 'Enter the 6-digit code from your authenticator app.',
}

// Outside the component: reads the clock only when a login actually succeeds.
const sessionExpiry = (hours: number) => Date.now() + hours * 60 * 60 * 1000

export function UserAuthForm({
  className,
  redirectTo,
  ...props
}: UserAuthFormProps) {
  const [isLoading, setIsLoading] = useState(false)
  const [needsTotp, setNeedsTotp] = useState(false)
  const [totp, setTotp] = useState('')
  const navigate = useNavigate()
  const { auth } = useAuthStore()
  const session = useSessionStore()

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      email: '',
      password: '',
    },
  })

  async function onSubmit(data: z.infer<typeof formSchema>) {
    setIsLoading(true)
    try {
      const res = await apiLogin(data.email, data.password, totp || undefined)
      if (res?.user) {
        session.setUser(res.user)
        session.setMode('online')
        auth.setUser({
          accountNo: res.user.email,
          email: res.user.email,
          role: [res.user.role],
          exp: sessionExpiry(8),
        })
        auth.setAccessToken('vigia-session')
        toast.success(
          `Signed in: ${res.user.name || res.user.email} (${res.user.role})`
        )
        navigate({ to: redirectTo || '/', replace: true })
        setIsLoading(false)
        return
      }
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'mfa_required') {
          setNeedsTotp(true)
          toast.info(ERROR_MESSAGES.mfa_required)
        } else {
          toast.error(ERROR_MESSAGES[err.code] ?? `API error: ${err.code}`)
        }
        setIsLoading(false)
        return
      }
      if (!(err instanceof ApiUnreachableError)) {
        setIsLoading(false)
        return
      }
      toast.error("Can't reach the VIGIA server. Try again in a moment.")
      setIsLoading(false)
    }
  }

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className={cn('grid gap-3', className)}
        {...props}
      >
        <FormField
          control={form.control}
          name='email'
          render={({ field }) => (
            <FormItem>
              <FormLabel>Email</FormLabel>
              <FormControl>
                <Input placeholder='name@example.com' {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name='password'
          render={({ field }) => (
            <FormItem className='relative'>
              <FormLabel>Password</FormLabel>
              <FormControl>
                <PasswordInput placeholder='********' {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        {needsTotp && (
          <div className='grid gap-2'>
            <Label htmlFor='totp-code'>Two-factor code (6 digits)</Label>
            <Input
              id='totp-code'
              inputMode='numeric'
              autoComplete='one-time-code'
              maxLength={6}
              placeholder='123456'
              value={totp}
              onChange={(e) => setTotp(e.target.value.replace(/\D/g, ''))}
            />
          </div>
        )}
        <Button className='mt-2' disabled={isLoading}>
          {isLoading ? <Loader2 className='animate-spin' /> : <LogIn />}
          Sign in
        </Button>
      </form>
    </Form>
  )
}
