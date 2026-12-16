import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it } from 'vitest'

const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
const schemaVersion = 'cli.v1'
const orderNo = 'TEST001'
const payableFen = 1234
const product = { youzanAlias: 'rose', skus: [{ skuId: 'sku-rose' }] }
const order = { orderNo, payableFen }
const customer = { customerId: 'test-customer' }
const item = ['--store', '001', '--mode', 'self_pickup', '--item', 'rose']
const createOrder = ['order', 'create', ...item]
const pay = ['order', 'pay', orderNo, '--channel']
const phone = '13800000000'
const code = '000000'

const success = (data: unknown) => ({ status: 200, body: { schemaVersion, ok: true, data } })
const failure = (status: number, code: string) => ({
  status, body: { schemaVersion, ok: false, code, message: code },
})
type Reply = ReturnType<typeof success | typeof failure>
type Request = { route: string, query: URLSearchParams, body: Record<string, unknown>, safeHeaders: boolean, authenticated: boolean, version?: string | string[] }
const routes = new Map<string, () => Reply>()
const requests: Request[] = []
const calls = (route: string) => requests.filter(request => request.route === route)
let pipeServer: ReturnType<typeof createServer> | undefined
let base: string
let home: string
let accessToken: string

beforeEach(async () => {
  routes.clear()
  requests.length = 0
  accessToken = randomUUID()
  home = await mkdtemp(join(tmpdir(), 'onlyflowers-test-'))
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, base)
    const route = `${req.method} ${url.pathname.replace(/^\/v1\/cli\//, '')}`
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) body += chunk
    requests.push({
      safeHeaders: req.headers['user-agent'] === 'onlyflowers-cli/' + version &&
        req.headers.accept === 'application/json' && !url.href.includes(accessToken),
      route, query: url.searchParams, body: body ? JSON.parse(body) : {},
      authenticated: req.headers.authorization === `Bearer ${accessToken}`,
      version: req.headers['x-cli-version'],
    })
    const reply = routes.get(route)?.() ?? failure(404, 'UNEXPECTED_ROUTE')
    res.writeHead(reply.status, {
      'content-type': 'application/json', 'x-cli-schema-version': schemaVersion, 'x-cli-min-version': '99.0.0',
    })
    res.end(JSON.stringify(reply.body))
  })
  server.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
  } catch (error) {
    if (process.env.CI || (error as NodeJS.ErrnoException).code !== 'EPERM') throw error
    pipeServer = server
    server.keepAliveTimeout = 30000
    base = 'http://127.0.0.1'
    return async () => {
      pipeServer = undefined
      await rm(home, { recursive: true, force: true })
    }
  }
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing loopback address')
  base = `http://127.0.0.1:${address.port}`
  return async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    await rm(home, { recursive: true, force: true })
  }
})

async function cli(args: string[], exit = 0, input = '') {
  const start = requests.length
  const child = spawn(process.execPath, [...(pipeServer ? ['--import', './tests/pipe-http.mjs'] : []), 'bin/onlyflowers.js', '--json', ...args], {
    stdio: ['pipe', 'pipe', 'pipe', 'pipe', 'pipe', 'pipe'], timeout: 8000,
    env: {
      HOME: home, USERPROFILE: home,
      ONLYFLOWERS_API_BASE: base,
      ONLYFLOWERS_CREDENTIALS_FILE: join(home, 'credentials.json'),
    },
  })
  if (pipeServer) for (const socket of child.stdio.slice(3)) pipeServer.emit('connection', socket)
  child.stdin!.end(input)
  let stdout = ''
  let stderr = ''
  child.stdout!.setEncoding('utf8').on('data', chunk => { stdout += chunk })
  child.stderr!.setEncoding('utf8').on('data', chunk => { stderr += chunk })
  const [status, signal] = await once(child, 'close')
  expect(stdout + stderr).not.toContain(accessToken)
  for (const request of requests.slice(start)) {
    expect(routes.has(request.route), request.route).toBe(true)
    expect(request.safeHeaders).toBe(true)
    expect(request.version).toBe(version)
  }
  expect(signal).toBeNull()
  expect(status, stdout + stderr).toBe(exit)
  // Parsing the entire stream catches prompts, QR art and extra JSON documents.
  const json = JSON.parse(stdout)
  expect(json).toMatchObject(exit === 0
    ? { schemaVersion, ok: true, data: expect.anything() }
    : { schemaVersion, ok: false, code: expect.any(String), message: expect.any(String) })
  return { data: json.data, error: json.code, details: json.details, stderr }
}

function session(authMethod: string) {
  return { accessToken, tokenType: 'Bearer', expiresAt: new Date(Date.now() + 3600000).toISOString(), authMethod, customer }
}

async function login() {
  routes.set('POST auth/sms/send', () => success({ sent: true }))
  routes.set('POST auth/sms/verify', () => success(session('sms')))
  await cli(['auth', 'login', '--phone', phone, '--code', code])
}

function shopping() {
  routes.set('GET products/rose', () => success({ product }))
  routes.set('POST checkout/quote', () => success({
    quote: { payableFen, subtotalFen: payableFen },
    lineItems: [{ skuId: 'sku-rose', quantity: 1 }], deliverySlots: [],
  }))
}

it('polls WeChat through pending authorization and reuses the session across processes', async () => {
  const deviceCode = randomUUID()
  routes.set('POST auth/device/start', () => success({
    deviceCode, userCode: 'TEST', verificationUrl: 'https://example.invalid/verify',
    expiresInSec: 60, intervalSec: 0,
  }))
  routes.set('POST auth/device/poll', () => calls('POST auth/device/poll').length === 1
    ? failure(202, 'AUTHORIZATION_PENDING') : success(session('wechat')))
  routes.set('GET auth/whoami', () => success({ customer }))
  const result = await cli(['auth', 'login', '--wechat'])
  expect(result.stderr).toMatch(/[▀▄█]/)
  expect(result.stderr).toContain('TEST')
  expect(result.stderr.match(/update onlyflowers-cli/g)).toHaveLength(1)
  expect(calls('POST auth/device/poll').map(r => r.body.deviceCode)).toEqual([deviceCode, deviceCode])
  await cli(['auth', 'status'])
  expect(calls('GET auth/whoami')).toMatchObject([{ authenticated: true }])
}, 12000)

it('supports two-step SMS login (--send-only + --code / --verify-only) without re-sending OTP, then logs out', async () => {
  routes.set('POST auth/sms/send', () => success({ challengeId: 'ch_1', phoneMasked: '138****8000', expiresInSec: 300, cooldownSec: 60 }))
  routes.set('POST auth/sms/verify', () => success(session('SMS_OTP')))
  const sent = await cli(['auth', 'login', '--phone', phone, '--send-only'])
  expect(sent.data).toMatchObject({ challengeId: 'ch_1', cooldownSec: 60 })
  await cli(['auth', 'login', '--phone', phone, '--code', code])
  expect(requests).toMatchObject([
    { route: 'POST auth/sms/send', body: { phone } },
    { route: 'POST auth/sms/verify', body: { phone, code } },
  ])
  routes.set('POST auth/logout', () => success({ revoked: true }))
  await cli(['auth', 'logout'])
  expect(calls('POST auth/logout')).toMatchObject([{ authenticated: true }])
  await expect(readFile(join(home, 'credentials.json'))).rejects.toMatchObject({ code: 'ENOENT' })

  // Verify --verify-only reads code from stdin without triggering a duplicate sms/send
  requests.length = 0
  await cli(['auth', 'login', '--phone', phone, '--verify-only', '--non-interactive'], 0, code + '\n')
  expect(requests).toMatchObject([{ route: 'POST auth/sms/verify', body: { phone, code } }])
})

it('browses stores, catalog, product and slots and resolves the alias before quoting', async () => {
  const stores = [{ coreStoreCode: '001' }]
  const slots = [{ id: 'morning' }]
  routes.set('GET stores', () => success({ stores }))
  routes.set('GET catalog', () => success({ items: [product] }))
  routes.set('GET slots', () => success({ slots }))
  shopping()
  expect((await cli(['stores'])).data).toEqual({ stores })
  expect((await cli(['catalog'])).data).toEqual({ items: [product] })
  expect((await cli(['product', 'rose'])).data).toEqual({ product })
  expect((await cli(['slots', '--store', '001'])).data).toEqual({ slots })
  expect(calls('GET slots')[0].query.get('storeCode')).toBe('001')
  await login()
  expect((await cli(['quote', ...item])).data).toMatchObject({ quote: { payableFen } })
  expect(calls('GET products/rose')).toHaveLength(2)
  expect(calls('POST checkout/quote')).toMatchObject([{
    body: { coreStoreCode: '001', items: [{ skuId: 'sku-rose', quantity: 1 }] },
  }])
})

it('previews the price, blocks unguarded and over-budget creation, then sends a single confirmed order', async () => {
  await login()
  shopping()
  routes.set('POST orders', () => success({ order }))
  const { data } = await cli([...createOrder, '--dry-run'])
  expect(data).toMatchObject({
    payableFen, idempotencyKey: expect.stringMatching(/\S/), confirmCommand: expect.stringContaining('--confirm'),
  })
  const confirm = [...createOrder, '--non-interactive', '--confirm']
  expect((await cli(confirm, 2)).error).toBe('NON_INTERACTIVE_PRICE_GUARD_REQUIRED')
  expect((await cli([...confirm, '--max-yuan', '12.33'], 2)).error).toBe('SPEND_LIMIT_EXCEEDED')
  expect(calls('POST checkout/quote')).toHaveLength(3)
  expect(calls('POST orders')).toHaveLength(0)
  await cli([...confirm, '--expect-payable-fen', String(payableFen), '--idempotency-key', data.idempotencyKey,
    '--card', '生日快乐', '--note', '下午取花'])
  expect(calls('POST orders')).toMatchObject([{
    authenticated: true,
    body: {
      coreStoreCode: '001', expectedPayableFen: payableFen, idempotencyKey: data.idempotencyKey,
      greetingCardText: '生日快乐', buyerRemark: '下午取花',
    },
  }])
})

it('does not resubmit a price conflict', async () => {
  await login()
  shopping()
  routes.set('POST orders', () => failure(409, 'PRICE_CHANGED'))
  const result = await cli([...createOrder, '--confirm', '--expect-payable-fen', String(payableFen)], 4)
  expect(result.error).toBe('PRICE_CHANGED')
  expect(calls('POST orders')).toHaveLength(1)
})

const paymentStatus = `GET orders/${orderNo}/payment-status`
const payment = `POST orders/${orderNo}/pay`
function payments(channel: string, paid: boolean) {
  routes.set(payment, () => success({
    ...order, channel, qrCodeUrl: `https://example.invalid/${channel}`,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  }))
  routes.set(paymentStatus, () => success({ orderNo, paid, status: paid ? 'PAID' : 'PENDING' }))
}

it.each(['wechat', 'alipay'])('renders %s QR on stderr and checks for payment', async channel => {
  await login()
  payments(channel, true)
  if (channel === 'wechat') routes.set(paymentStatus, () => {
    const paid = calls(paymentStatus).length > 1
    return success({ orderNo, paid, status: paid ? 'PAID' : 'PENDING' })
  })
  const result = await cli([...pay, channel, '--timeout', '5'])
  expect(result.stderr).toMatch(/[▀▄█]/)
  expect(calls(payment)).toMatchObject([{ authenticated: true, body: { channel } }])
  expect(result.data.paid).toBe(true)
  expect(calls(paymentStatus)).toHaveLength(channel === 'wechat' ? 2 : 1)
  expect(calls(paymentStatus).every(r => r.authenticated)).toBe(true)
}, 10000)

it('skips polling for --no-wait and exits 5 on an unpaid timeout', async () => {
  await login()
  payments('wechat', false)
  expect((await cli([...pay, 'wechat', '--no-wait'])).data.qrCodeUrl).toBe('https://example.invalid/wechat')
  expect(calls(payment)).toHaveLength(1)
  expect(calls(paymentStatus)).toHaveLength(0)
  await cli([...pay, 'wechat', '--timeout', '1'], 5)
  expect(calls(payment)).toHaveLength(2)
}, 10000)

it('lists and reads orders, watches until completion and confirms cancellation', async () => {
  await login()
  const detail = `GET orders/${orderNo}`
  const cancel = `POST orders/${orderNo}/cancel`
  routes.set('GET orders', () => success({ orders: [order] }))
  routes.set(detail, () => success({
    order, fulfillment: { orderStatus: calls(detail).length < 3 ? 'PROCESSING' : 'COMPLETED', milestones: [] },
  }))
  routes.set(cancel, () => success({ cancelled: true }))
  expect((await cli(['order', 'list'])).data).toEqual({ orders: [order] })
  expect((await cli(['order', 'status', orderNo])).data).toMatchObject({ order })
  const result = await cli(['order', 'watch', orderNo, '--interval', '1', '--timeout', '5'])
  expect(result.data).toMatchObject({ fulfillment: { orderStatus: 'COMPLETED' } })
  expect(calls(detail)).toHaveLength(3)
  expect((await cli(['order', 'cancel', orderNo])).data.dryRun).toBe(true)
  expect(calls(cancel)).toHaveLength(0)
  await cli(['order', 'cancel', orderNo, '--confirm'])
  expect(calls(cancel)).toMatchObject([{ authenticated: true }])
}, 10000)

it.each([
  [401, 'UNAUTHORIZED', 3],
  [403, 'WAREHOUSE_005_FORBIDDEN', 2],
  [422, 'COLD_STORAGE_004_SCHEDULED_ONLY', 2],
  [400, 'FORBIDDEN_RECEIPT_COPY', 2],
  [429, 'TOO_MANY_PENDING_ORDERS', 6],
  [429, 'RATE_LIMITED', 6],
  [503, 'SERVICE_UNAVAILABLE', 6],
] as const)('maps HTTP %i (%s) to exit %i', async (status, code, exit) => {
  await login()
  routes.set('GET orders', () => failure(status, code))
  expect((await cli(['order', 'list'], exit)).error).toBe(code)
})

it('accepts Windows CRLF multiline greeting cards and normalizes to LF', async () => {
  shopping()
  routes.set('POST orders', () => success({ order }))
  await cli([...createOrder, '--card', '生日快乐\r\n花常开', '--note', '放前台\r\n电联', '--confirm', '--expect-payable-fen', String(payableFen)])
  expect(calls('POST orders')[0].body).toMatchObject({
    greetingCardText: '生日快乐\n花常开',
    buyerRemark: '放前台\n电联',
  })
})

it('validates login options before sending SMS and reads an OTP from stdin', async () => {
  await cli(['auth', 'login', '--non-interactive'], 2)
  await cli(['auth', 'login', '--phone', phone, '--wechat'], 2)
  await cli(['auth', 'login', '--phone', phone, '--code', 'abc'], 2)
  expect(requests).toHaveLength(0)
  routes.set('POST auth/sms/send', () => success({ challengeId: 'test', cooldownSec: 30 }))
  routes.set('POST auth/sms/verify', () => success(session('sms')))
  await cli(['auth', 'login', '--phone', phone, '--non-interactive'], 0, code + '\n')
  expect(calls('POST auth/sms/verify')[0].body).toEqual({ phone, code })
})

it('lists exact skuId choices and stops before quoting an ambiguous SKU', async () => {
  shopping()
  routes.set('GET products/rose', () => success({ product: { skus: [{ skuId: 'small' }, { skuId: 42 }] } }))
  const result = await cli(createOrder, 2)
  expect(result.details.skuIds).toEqual(['small', 42])
  expect(calls('POST checkout/quote')).toHaveLength(0)
  await cli(['quote', ...item.slice(0, -1), 'rose:small:2', '--item', 'rose:42'])
  expect(calls('POST checkout/quote')[0].body.items).toEqual([
    { youzanAlias: 'rose', skuId: 'small', quantity: 2 },
    { youzanAlias: 'rose', skuId: '42', quantity: 1 },
  ])
})

it('pins the preview and honors the maximum to the fen, even with omitted SKUs', async () => {
  shopping()
  routes.set('POST orders', () => success({ order }))
  const args = [...createOrder, '--non-interactive', '--max-yuan', '12.34', '--gift', '--hide-price']
  const { data } = await cli(args)
  expect(data.confirmCommand).toContain('--item rose:sku-rose:1')
  expect(data.confirmCommand).toContain('--expect-payable-fen 1234')
  expect(data.confirmCommand).toContain('--idempotency-key ' + data.idempotencyKey)
  await cli([...args, '--dry-run', '--confirm'])
  expect(calls('POST orders')).toHaveLength(0)
  await cli([...args, '--confirm'])
  expect(calls('POST orders')[0].body).toMatchObject({
    expectedPayableFen: payableFen, isGiftOrder: true, hidePriceFromRecipient: true,
  })
})

it('fails closed on price drift and an invalid quote amount', async () => {
  shopping()
  expect((await cli([...createOrder, '--confirm', '--expect-payable-fen', '1'], 4)).error).toBe('PRICE_CHANGED')
  routes.set('POST checkout/quote', () => success({ quote: { payableFen: '1234' } }))
  expect((await cli([...createOrder, '--confirm'], 6)).error).toBe('INVALID_RESPONSE')
  expect(calls('POST orders')).toHaveLength(0)
})

it('stops on cancelled payment and never retries a failed write', async () => {
  payments('alipay', false)
  routes.set(paymentStatus, () => success({ orderNo, paid: false, status: 'CANCELLED' }))
  await cli([...pay, 'alipay'], 5)
  expect(calls(payment)).toHaveLength(1)
  expect(calls(paymentStatus)).toHaveLength(1)
})

it('rejects unsafe origins and invalid command options before making requests', async () => {
  await cli(['stores', '--api-base', 'http://example.invalid'], 2)
  await cli(['stores', '--api-base', 'https://example.invalid/?debug=true'], 2)
  await cli(['product', '..'], 2)
  await cli([...createOrder, '--max-yuan', 'NaN', '--confirm'], 2)
  await cli([...createOrder, '--confim'], 2)
  expect(requests).toHaveLength(0)
})
