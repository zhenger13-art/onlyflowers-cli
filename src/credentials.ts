import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { homedir, platform } from 'node:os'
import { dirname, join } from 'node:path'
import { CliError } from './errors.js'

const service = 'cn.com.onlyflowers.cli'
const bearer = /^[A-Za-z0-9._~+/-]+=*$/
type Credentials = Record<string, string>

function storageError(): never {
  throw new CliError(3, 'CREDENTIALS_ERROR', 'Check local credential storage and permissions.')
}

function storage(origin: string) {
  const url = URL.canParse(origin) ? new URL(origin) : undefined
  // The account will also be a single, unquoted word in security's stdin.
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
      !/^[a-z0-9._:[\]-]+$/.test(url.host))
    throw new CliError(2, 'INVALID_ORIGIN', 'Invalid API origin.')
  const file = process.env.ONLYFLOWERS_CREDENTIALS_FILE
  if (file !== undefined && !file.trim()) storageError()
  return {
    account: url.origin,
    path: file ?? join(homedir(), '.config', 'onlyflowers', 'credentials.json'),
    keychain: file === undefined && platform() === 'darwin',
  }
}

function security(args: string[], input?: string) {
  return new Promise<{ status: number | string, stdout: string }>(resolve => {
    const child = execFile('/usr/bin/security', args, { env: {}, timeout: 10000 }, (error, stdout) => {
      resolve({ status: error ? error.code ?? -1 : 0, stdout })
    })
    // Send only after spawning. NODE_DEBUG may log launch options.
    child.stdin?.on('error', () => resolve({ status: -1, stdout: '' }))
    child.stdin?.end(input)
  })
}

async function findPassword(account: string): Promise<string | undefined> {
  const result = await security(['find-generic-password', '-s', service, '-a', account, '-w'])
  const token = result.stdout?.trim()
  return result.status === 0 && token && bearer.test(token) ? token : undefined
}

async function addPassword(account: string, token: string) {
  // Both values have been constrained to a single word. Neither the password
  // nor a shell command containing it ever appears in the process arguments.
  const command = `add-generic-password -U -s ${service} -a ${account} -w ${token}\n`
  const result = await security(['-i'], command)
  return result.status === 0 && await findPassword(account) === token
}

async function readFile(path: string): Promise<Credentials> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    .catch((error: NodeJS.ErrnoException) => error.code === 'ENOENT' ? undefined : storageError())
  if (!handle) return {}
  try {
    const info = await handle.stat()
    if (!info.isFile() || (platform() !== 'win32' && (info.mode & 0o077))) storageError()
    const data = JSON.parse(await handle.readFile('utf8'))
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        !Object.values(data).every(value => typeof value === 'string' && bearer.test(value)))
      storageError()
    return data
  } catch {
    // JSON parse errors can include snippets of the file.
    storageError()
  } finally {
    await handle.close()
  }
}

async function updateFile(path: string, account: string, token?: string) {
  const entries = await readFile(path)
  if (token === undefined) {
    if (!Object.hasOwn(entries, account)) return
    delete entries[account]
    if (!Object.keys(entries).length) return rm(path)
  } else {
    entries[account] = token
  }

  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temp = `${path}.${randomUUID()}.tmp`
  const handle = await open(temp, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(JSON.stringify(entries) + '\n')
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(temp, path)
  } finally {
    await rm(temp, { force: true })
  }
}

export async function saveCredentials(origin: string, token: string): Promise<void> {
  const { account, path, keychain } = storage(origin)
  if (typeof token !== 'string' || !bearer.test(token))
    throw new CliError(3, 'INVALID_TOKEN', 'Invalid authorization token.')
  const saved = keychain && await addPassword(account, token)
  await updateFile(path, account, saved ? undefined : token).catch(storageError)
}

export async function loadCredentials(origin: string): Promise<string | undefined> {
  const { account, path, keychain } = storage(origin)
  // A failed Keychain update may leave an older token there. A successful
  // update always removes the fallback for this account.
  const entries = await readFile(path)
  return entries[account] ?? (keychain ? findPassword(account) : undefined)
}

export async function clearCredentials(origin: string): Promise<void> {
  const { account, path, keychain } = storage(origin)
  await updateFile(path, account).catch(storageError)
  if (keychain) {
    const { status } = await security(['delete-generic-password', '-s', service, '-a', account])
    // errSecItemNotFound also satisfies logout.
    if (status !== 0 && status !== 44) storageError()
  }
}
