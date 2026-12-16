import { readFileSync } from 'node:fs'
import { apiError, CliError, invalidResponse, usage } from './errors.js'

export const version: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
export const schemaVersion = 'cli.v1'
export const defaultOrigin = 'https://api.onlyflowers.com.cn'
export type Data = Record<string, unknown>

export function object(value: unknown): Data {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalidResponse()
  return value as Data
}

export function field(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || /[\x00-\x1f\x7f-\x9f]/.test(value)) invalidResponse()
  return value
}

export function money(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) invalidResponse()
  return value
}

export function originFor(base: string): string {
  let url: URL
  try { url = new URL(base) } catch { return usage('Invalid API base URL.') }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      !(url.protocol === 'https:' || (local && url.protocol === 'http:')))
    usage('Use an HTTPS origin without credentials, path or query. HTTP is allowed on loopback.')
  return url.origin
}

function newer(minimum: string): boolean {
  const actual = version.split('.').map(Number)
  for (const [i, n] of minimum.split('.').map(Number).entries()) {
    if (actual[i] !== n) return n > actual[i]
  }
  return false
}

export interface Deadline {
  end: number
  error: CliError
}

export class Client {
  private warned = false
  constructor(readonly origin: string, private token?: string) {}

  get(path: string, query: Record<string, string | undefined> = {}, deadline?: Deadline) {
    const url = new URL('/v1/cli/' + path, this.origin)
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, value)
    }
    return this.request(url, undefined, deadline)
  }

  post(path: string, body: Data = {}, deadline?: Deadline) {
    return this.request(new URL('/v1/cli/' + path, this.origin), body, deadline)
  }

  private async request(url: URL, body?: Data, deadline?: Deadline): Promise<Data> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'X-CLI-Version': version,
      'User-Agent': 'onlyflowers-cli/' + version,
    }
    if (body) headers['Content-Type'] = 'application/json'
    if (this.token) headers.Authorization = 'Bearer ' + this.token
    const remaining = deadline ? Math.ceil(deadline.end - Date.now()) : Infinity
    if (deadline && remaining <= 0) throw deadline.error
    const timeout = Math.min(20000, remaining)
    const signal = AbortSignal.timeout(Math.max(1, timeout))
    try {
      const response = await fetch(url, {
        headers, method: body ? 'POST' : 'GET', body: JSON.stringify(body),
        redirect: 'error', signal,
      })
      const minimum = response.headers.get('x-cli-min-version')
      if (!this.warned && minimum && /^\d+\.\d+\.\d+$/.test(minimum) && newer(minimum)) {
        this.warned = true
        console.error('Please update onlyflowers-cli to version ' + minimum + ' or later.')
      }
      const result: unknown = await response.json().catch(error => {
        if (signal.aborted) throw error
        return null
      })
      if (!response.ok) throw apiError(response.status, (result as Data | null)?.code)
      const envelope = object(result)
      if ((response.headers.get('x-cli-schema-version') ?? schemaVersion) !== schemaVersion ||
          envelope.schemaVersion !== schemaVersion) invalidResponse()
      if (envelope.ok === false) throw apiError(response.status, envelope.code)
      if (envelope.ok !== true) invalidResponse()
      return object(envelope.data)
    } catch (e) {
      if (e instanceof CliError) throw e
      if (deadline && signal.aborted && timeout === remaining) throw deadline.error
      throw new CliError(6, 'NETWORK_ERROR', 'Request failed. Check order state before retrying a write.')
    }
  }
}
