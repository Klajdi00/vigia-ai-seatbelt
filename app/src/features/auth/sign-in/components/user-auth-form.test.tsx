import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { userEvent } from 'vitest/browser'
import { ApiError, apiLogin } from '@/lib/api'
import { UserAuthForm } from './user-auth-form'

const navigate = vi.fn()
const setUser = vi.fn()

vi.mock('@/stores/auth-store', () => ({
  useAuthStore: () => ({ auth: { setUser, setAccessToken: vi.fn() } }),
}))

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => navigate,
}))

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiLogin: vi.fn(),
}))

const login = vi.mocked(apiLogin)

async function submit(redirectTo?: string) {
  const screen = await render(<UserAuthForm redirectTo={redirectTo} />)
  await userEvent.fill(
    screen.getByRole('textbox', { name: /^Email$/ }),
    'a@b.com'
  )
  await userEvent.fill(screen.getByLabelText(/^Password$/), 'long-password-1')
  await userEvent.click(screen.getByRole('button', { name: /^Sign in$/ }))
  return screen
}

describe('UserAuthForm', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('asks for the email and password', async () => {
    const screen = await render(<UserAuthForm />)
    await userEvent.click(screen.getByRole('button', { name: /^Sign in$/ }))
    await expect
      .element(screen.getByText('Please enter your email.'))
      .toBeInTheDocument()
    await expect
      .element(screen.getByText('Please enter your password.'))
      .toBeInTheDocument()
    expect(login).not.toHaveBeenCalled()
  })

  it('opens the requested page after the server accepts', async () => {
    login.mockResolvedValue({
      user: { email: 'a@b.com', name: 'A', role: 'Admin' },
    } as Awaited<ReturnType<typeof apiLogin>>)
    await submit('/payments')
    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({ to: '/payments', replace: true })
    )
    expect(setUser).toHaveBeenCalledOnce()
  })

  it.each([
    ['the server refuses', new ApiError(401, 'invalid_credentials')],
    ['the server is unreachable', new TypeError('Failed to fetch')],
  ])('lets nobody in when %s', async (_, error) => {
    login.mockRejectedValue(error)
    await submit()
    await vi.waitFor(() => expect(login).toHaveBeenCalledOnce())
    await new Promise((r) => setTimeout(r, 100))
    expect(navigate).not.toHaveBeenCalled()
    expect(setUser).not.toHaveBeenCalled()
  })
})
