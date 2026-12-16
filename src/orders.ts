import { Args } from './args.js'
import { Client, field, money, object } from './client.js'
import { CliError, invalidResponse, usage } from './errors.js'
import { redact } from './redact.js'
import { pause, showQr } from './terminal.js'

const paymentFailure = (code: string) =>
  new CliError(5, code, 'Payment did not complete. Check order status before retrying.')

export async function pay(api: Client, args: Args) {
  const channel = args.required('channel')
  if (channel !== 'alipay' && channel !== 'wechat') usage('Choose wechat or alipay.')
  const timeout = args.seconds('timeout', 300)
  const path = 'orders/' + args.target
  const payment = await api.post(path + '/pay', { channel })
  if (payment.channel !== channel || payment.orderNo !== args.target) invalidResponse()
  const expires = Date.parse(field(payment.expiresAt))
  if (!Number.isFinite(expires)) invalidResponse()
  if (expires <= Date.now()) throw paymentFailure('PAYMENT_EXPIRED')
  const amount = money(payment.payableFen)
  const remaining = () => Math.max(0, Math.ceil((expires - Date.now()) / 1000))
  const name = channel === 'wechat' ? 'WeChat Pay' : 'Alipay'
  console.error(name + '  ¥' + (amount / 100).toFixed(2) + '  •  expires in ' + remaining() + 's')
  showQr(payment.qrCodeUrl, channel === 'wechat')
  if (args.has('no-wait')) return payment

  const end = Math.min(Date.now() + timeout, expires)
  const deadline = { end, error: paymentFailure(end === expires ? 'PAYMENT_EXPIRED' : 'PAYMENT_TIMEOUT') }
  try {
    for (;;) {
      const status = await api.get(path + '/payment-status', {}, deadline)
      if (status.orderNo !== args.target || typeof status.paid !== 'boolean') invalidResponse()
      if (status.paid) return status
      if (/^(?:PAYMENT_)?(?:CANCELLED|CANCELED|CLOSED|FAILED|EXPIRED|REFUNDED)$/.test(field(status.status)))
        throw paymentFailure('PAYMENT_FAILED')
      if (process.stderr.isTTY) process.stderr.write('\rExpires in ' + remaining() + 's    ')
      await pause(2500, deadline)
    }
  } finally {
    if (process.stderr.isTTY) console.error()
  }
}

export async function watch(api: Client, args: Args) {
  const interval = args.seconds('interval', 5)
  const deadline = {
    end: Date.now() + args.seconds('timeout', 600),
    error: new CliError(5, 'WATCH_TIMEOUT', 'Timed out waiting for fulfillment.'),
  }
  let previous = ''
  for (;;) {
    const snapshot = await api.get('orders/' + args.target, {}, deadline)
    const { orderStatus, milestones } = object(snapshot.fulfillment)
    const status = field(orderStatus)
    const update = JSON.stringify({ orderStatus: status, milestones })
    if (update !== previous) console.error(redact(update))
    previous = update
    if (['COMPLETED', 'CANCELLED', 'REFUNDED'].includes(status)) return snapshot
    await pause(interval, deadline)
  }
}
