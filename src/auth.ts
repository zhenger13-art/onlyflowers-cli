import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { Args } from './args.js'
import { Client, type Data, field } from './client.js'
import { clearCredentials, saveCredentials } from './credentials.js'
import { CliError, invalidResponse, usage } from './errors.js'
import { pause, showQr } from './terminal.js'

async function answer(prompt: string, hidden = false): Promise<string> {
  if (prompt) process.stderr.write(prompt)
  const input = process.stdin
  const output = hidden ? new Writable({ write(_chunk, _encoding, done) { done() } }) : process.stderr
  const reader = createInterface({ input, output, terminal: Boolean(input.isTTY) })
  try {
    for await (const line of reader) return line.trim()
    return usage('Missing input.')
  } finally {
    reader.close()
    if (hidden && input.isTTY) console.error()
  }
}

async function scan(api: Client): Promise<Data> {
  const start = await api.post('auth/device/start')
  const deviceCode = field(start.deviceCode)
  const userCode = field(start.userCode)
  if (typeof start.expiresInSec !== 'number' || !(start.expiresInSec > 0 && start.expiresInSec <= 2147483)
      || typeof start.intervalSec !== 'number' || !(start.intervalSec >= 0)) invalidResponse()
  const deadline = {
    end: Date.now() + start.expiresInSec * 1000,
    error: new CliError(3, 'EXPIRED_TOKEN', 'Scan expired. Start a new login.'),
  }
  showQr(start.verificationUrl, true)
  console.error('WeChat verification code: ' + userCode)
  let interval = Math.max(100, start.intervalSec * 1000)
  for (;;) {
    await pause(interval, deadline)
    try {
      return await api.post('auth/device/poll', { deviceCode }, deadline)
    } catch (e) {
      if (!(e instanceof CliError)) throw e
      if (e.code === 'SLOW_DOWN') interval += 5000
      else if (e.code !== 'AUTHORIZATION_PENDING') throw e
    }
  }
}

export async function login(api: Client, args: Args) {
  const interactive = process.stdin.isTTY && !args.has('non-interactive')
  let wechat = args.has('wechat')
  let phone = args.get('phone')
  let code = args.get('code')
  const sendOnly = args.has('send-only')
  const verifyOnly = args.has('verify-only')
  if (wechat && (phone || code || sendOnly || verifyOnly)) usage('Choose either --wechat or --phone.')
  if (sendOnly && (code || verifyOnly)) usage('Cannot combine --send-only with --code or --verify-only.')
  if ((sendOnly || verifyOnly) && !phone) usage('Supply --phone <mobile> with --send-only or --verify-only.')
  if (!wechat && !phone) {
    if (!interactive || code) usage('Choose --wechat or --phone <mobile>.')
    const choice = await answer('[1] WeChat Scan (推荐，同步小程序会员权益)\n[2] Phone SMS OTP\nSelect 1 or 2: ')
    if (choice === '1') wechat = true
    else if (choice === '2') phone = await answer('Mobile: ')
    else usage('Choose 1 or 2.')
  }
  let session: Data
  if (wechat) {
    session = await scan(api)
  } else {
    if (!phone || !/^1[3-9]\d{9}$/.test(phone)) usage('Enter an 11-digit mobile number.')
    if (code && !/^\d{6}$/.test(code)) usage('Enter six digits for --code.')
    if (sendOnly) {
      return api.post('auth/sms/send', { phone })
    }
    if (!code && !interactive && process.stdin.isTTY) usage('Supply --send-only, --code, or pipe the code to stdin.')
    // Only send a fresh SMS when neither --code nor --verify-only was passed; otherwise verify the already-received OTP.
    if (!code && !verifyOnly) {
      await api.post('auth/sms/send', { phone })
    }
    code ??= await answer(interactive ? 'SMS code: ' : '', true)
    if (!/^\d{6}$/.test(code)) usage('Enter a six-digit SMS code.')
    session = await api.post('auth/sms/verify', { phone, code })
  }
  const { accessToken, authMethod, customer, expiresAt } = session
  await saveCredentials(api.origin, field(accessToken))
  return { authMethod, customer, expiresAt }
}

export async function logout(api: Client) {
  // Keep the local session after a transport failure so revocation can be retried.
  const result = await api.post('auth/logout').catch(async error => {
    if (error instanceof CliError && error.exit === 3) await clearCredentials(api.origin)
    throw error
  })
  if (result.revoked !== true) invalidResponse()
  await clearCredentials(api.origin)
  return result
}
