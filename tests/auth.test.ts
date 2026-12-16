import { randomUUID } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { Args } from '../src/args.js'
import { login } from '../src/auth.js'
import { Client } from '../src/client.js'
import { saveCredentials } from '../src/credentials.js'
import { apiError } from '../src/errors.js'
import { pause } from '../src/terminal.js'

vi.mock('../src/terminal.js', () => ({ pause: vi.fn(), showQr: vi.fn() }))
vi.mock('../src/credentials.js', () => ({ saveCredentials: vi.fn() }))

afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

const args = new Args(['auth', 'login', '--wechat'])
function device() {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const api = new Client('https://example.invalid')
  const post = vi.spyOn(api, 'post').mockResolvedValueOnce({
    deviceCode: randomUUID(), userCode: 'TEST', verificationUrl: 'https://example.invalid/verify',
    expiresInSec: 120, intervalSec: 2,
  })
  return { api, post }
}

it('adds five seconds for each slowdown and retains the delay while pending', async () => {
  const { api, post } = device()
  post.mockRejectedValueOnce(apiError(429, 'SLOW_DOWN'))
    .mockRejectedValueOnce(apiError(202, 'AUTHORIZATION_PENDING'))
    .mockRejectedValueOnce(apiError(429, 'SLOW_DOWN'))
    .mockResolvedValueOnce({ accessToken: randomUUID(), authMethod: 'wechat' })
  await login(api, args)
  expect(vi.mocked(pause).mock.calls.map(([ms]) => ms)).toEqual([2000, 7000, 7000, 12000])
  expect(saveCredentials).toHaveBeenCalledTimes(1)
})

it.each([[410, 'EXPIRED_TOKEN'], [403, 'ACCESS_DENIED']] as const)(
  'stops polling on %i without saving a session', async (status, code) => {
    const { api, post } = device()
    post.mockRejectedValueOnce(apiError(status, code))
    await expect(login(api, args)).rejects.toMatchObject({ exit: 3, code })
    expect(post).toHaveBeenCalledTimes(2)
    expect(saveCredentials).not.toHaveBeenCalled()
  },
)
