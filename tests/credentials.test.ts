import { randomUUID } from 'node:crypto'
import { chmod, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearCredentials, loadCredentials, saveCredentials } from '../src/credentials.js'
import { redact } from '../src/redact.js'

const { security, stdin } = vi.hoisted(() => ({ security: vi.fn(), stdin: vi.fn() }))
vi.mock('node:child_process', () => ({
  execFile(path: string, args: string[], options: object, callback: (error: { code: number } | null, output: string) => void) {
    const { status, stdout } = security(path, args, options)
    callback(status ? { code: status } : null, stdout)
    return { stdin: { on: vi.fn(), end: stdin } }
  },
}))
vi.mock('node:os', async importOriginal => ({
  ...await importOriginal<typeof import('node:os')>(),
  platform: () => 'darwin',
  homedir: vi.fn(),
}))

const origin = 'https://example.test'
const token = () => ['ofc', 'cli', randomUUID()].join('_')
let home: string
let file: string

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'onlyflowers-'))
  file = join(home, 'config', 'credentials.json')
  vi.mocked(homedir).mockReturnValue(home)
  vi.stubEnv('ONLYFLOWERS_CREDENTIALS_FILE', file)
  security.mockReset()
  stdin.mockReset()
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(home, { recursive: true, force: true })
})

describe('credential file', () => {
  it('bypasses Keychain, rotates privately, and clears idempotently', async () => {
    expect(await loadCredentials(origin)).toBeUndefined()
    const first = token()
    const second = token()
    await saveCredentials(origin, first)
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    expect(await loadCredentials(origin)).toBe(first)
    await saveCredentials(origin, second)
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    expect(await loadCredentials(origin)).toBe(second)
    expect((await readFile(file, 'utf8')).includes(first)).toBe(false)
    expect(await readdir(join(home, 'config'))).toEqual(['credentials.json'])
    await clearCredentials(origin)
    await clearCredentials(origin)
    expect(await loadCredentials(origin)).toBeUndefined()
    expect(security).not.toHaveBeenCalled()
  })

  it('isolates scheme, host and port across reads, writes and logout', async () => {
    const other = origin + ':8443'
    const a = token()
    const b = token()
    await saveCredentials(origin, a)
    expect(await loadCredentials('https://EXAMPLE.test:443/')).toBe(a)
    expect(await loadCredentials('http://example.test')).toBeUndefined()
    expect(await loadCredentials('https://other.example.test')).toBeUndefined()
    expect(await loadCredentials(other)).toBeUndefined()
    await saveCredentials(other, b)
    await clearCredentials(origin)
    expect(await loadCredentials(origin)).toBeUndefined()
    expect(await loadCredentials(other)).toBe(b)
  })

  it('rejects malformed files without exposing their contents or overwriting them', async () => {
    const secret = token()
    await saveCredentials(origin, secret)
    await writeFile(file, secret)
    await expect(saveCredentials(origin, token())).rejects.toMatchObject({ code: 'CREDENTIALS_ERROR' })
    await expect(loadCredentials(origin)).rejects.toThrow(/^Check local credential storage and permissions\.$/)
    expect(await readFile(file, 'utf8')).toBe(secret)
  })

  it('refuses world-readable files and symlinks', async () => {
    await saveCredentials(origin, token())
    await chmod(file, 0o644)
    await expect(loadCredentials(origin)).rejects.toMatchObject({ code: 'CREDENTIALS_ERROR' })
    await chmod(file, 0o600)
    const link = join(home, 'link')
    await symlink(file, link)
    vi.stubEnv('ONLYFLOWERS_CREDENTIALS_FILE', link)
    await expect(loadCredentials(origin)).rejects.toMatchObject({ code: 'CREDENTIALS_ERROR' })
  })
})

describe('Keychain', () => {
  const result = (status: number, stdout = '') => ({ status, stdout })
  beforeEach(() => {
    vi.stubEnv('ONLYFLOWERS_CREDENTIALS_FILE', undefined)
  })

  it('sends the token only via stdin, verifies persistence and deletes by origin', async () => {
    const secret = token()
    security.mockReturnValueOnce(result(0)).mockReturnValueOnce(result(0, secret + '\n'))
      .mockReturnValueOnce(result(0, secret + '\n')).mockReturnValueOnce(result(0))
      .mockReturnValueOnce(result(44))
    await saveCredentials(origin, secret)
    expect(await readdir(home)).toEqual([])
    expect(await loadCredentials(origin)).toBe(secret)
    await clearCredentials(origin)
    await clearCredentials(origin)
    const [[path, args]] = security.mock.calls
    expect(path).toBe('/usr/bin/security')
    expect(args).toEqual(['-i'])
    expect(JSON.stringify(security.mock.calls).includes(secret)).toBe(false)
    expect(stdin.mock.calls[0][0] === `add-generic-password -U -s cn.com.onlyflowers.cli -a ${origin} -w ${secret}\n`).toBe(true)
    expect(security.mock.calls.map(([, argv]) => argv?.[0])).toEqual([
      '-i', 'find-generic-password', 'find-generic-password', 'delete-generic-password', 'delete-generic-password',
    ])
    for (const [, argv] of security.mock.calls.slice(1)) {
      expect(argv).toContain(origin)
      expect(argv).toContain('cn.com.onlyflowers.cli')
    }
  })

  it('prefers a newer fallback token and removes it once Keychain recovers', async () => {
    const secret = token()
    const rotated = token()
    security.mockReturnValueOnce(result(1)).mockReturnValueOnce(result(0))
      .mockReturnValueOnce(result(0, rotated))
    await saveCredentials(origin, secret)
    const path = join(home, '.config', 'onlyflowers', 'credentials.json')
    expect((await stat(path)).mode & 0o777).toBe(0o600)
    expect(await loadCredentials(origin)).toBe(secret)
    expect(security).toHaveBeenCalledTimes(1)
    await saveCredentials(origin, rotated)
    await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('falls back when the interactive command succeeds but readback disagrees', async () => {
    const secret = token()
    security.mockReturnValueOnce(result(0)).mockReturnValueOnce(result(0, token()))
    await saveCredentials(origin, secret)
    expect(await loadCredentials(origin)).toBe(secret)
  })

  it('rejects command delimiters before opening Keychain', async () => {
    await expect(saveCredentials(origin, token() + '\nhelp')).rejects.toMatchObject({ code: 'INVALID_TOKEN' })
    await expect(saveCredentials('file:///tmp', token())).rejects.toMatchObject({ code: 'INVALID_ORIGIN' })
    await expect(loadCredentials('blob:' + origin + '/test')).rejects.toMatchObject({ code: 'INVALID_ORIGIN' })
    expect(security).not.toHaveBeenCalled()
  })

  it('reports failed deletion', async () => {
    security.mockReturnValueOnce(result(1))
    await expect(clearCredentials(origin)).rejects.toMatchObject({ code: 'CREDENTIALS_ERROR' })
  })
})

it('redacts tokens, bearer headers, mobile numbers and street addresses from errors', () => {
  const phone = ['138', '0000', '0000']
  for (const sensitive of [token(), 'Bearer ' + randomUUID(), phone.join(''), '+86 ' + phone.join(' '),
    '示例市示例区虚构街23号1栋2室', '示例区虚构路三号', '1 Example Street', '地址：示例花园甲座', '"address":"Example House"']) {
    const message = redact('Failure: ' + sensitive)
    expect(message).toContain('Failure: ')
    expect(message).toContain('[REDACTED]')
    expect(message.includes(sensitive)).toBe(false)
  }
  expect(redact('Check the delivery address and store options.')).toBe('Check the delivery address and store options.')
  expect(redact('SKU_REQUIRED: Choose a skuId for 2ok9nva0i7yul: yz_sku_36679716, yz_sku_14840248689, yz_sku_14800333313')).toBe(
    'SKU_REQUIRED: Choose a skuId for 2ok9nva0i7yul: yz_sku_36679716, yz_sku_14840248689, yz_sku_14800333313',
  )
})
