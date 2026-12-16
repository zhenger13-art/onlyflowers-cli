import { usage } from './errors.js'

const modes = ['scheduled_local', 'self_pickup', 'instant_local', 'express']
const basket = 'store mode item coupon'
const options = new Map(Object.entries({
  'auth login': 'wechat phone code send-only verify-only',
  'auth logout': '',
  'auth status': '',
  stores: '',
  catalog: 'store query tag limit offset',
  product: 'store',
  slots: 'store mode',
  quote: basket,
  'order create': basket + ' slot recipient-name recipient-phone recipient-address orderer-phone same-as-recipient card note gift hide-price expect-payable-fen max-yuan idempotency-key dry-run confirm',
  'order pay': 'channel timeout no-wait',
  'order cancel': 'confirm',
  'order list': 'status limit offset',
  'order status': '',
  'order watch': 'interval timeout',
}))
const globalFlags = 'json api-base non-interactive version help'
const switches = new Set('json non-interactive version help wechat send-only verify-only same-as-recipient gift hide-price dry-run confirm no-wait'.split(' '))

export const help = `OnlyFlowers • onlyflowers <command> [options]
  auth login [--wechat | --phone <mobile> [--send-only | --verify-only | --code <6digits>]]
  auth status | auth logout
  stores
  catalog [--store <code>] [--query <text>] [--tag <tag>] [--limit <n>] [--offset <n>]
  product <alias> [--store <code>]
  slots --store <code> [--mode <mode>]
  quote --store <code> --mode <mode> --item <alias[:skuId][:qty]>... [--coupon <id>]
  order create <quote options> [--slot <id|label>] [--recipient-name <name>]
      [--recipient-phone <mobile>] [--recipient-address <address>] [--orderer-phone <mobile>]
      [--same-as-recipient] [--card <text>] [--note <text>] [--gift] [--hide-price]
      [--expect-payable-fen <n>] [--max-yuan <n>] [--idempotency-key <key>] [--dry-run] [--confirm]
  order pay <orderNo> --channel wechat|alipay [--timeout <sec>] [--no-wait]
  order cancel <orderNo> [--confirm]
  order list [--status <status>] [--limit <n>] [--offset <n>]
  order status <orderNo>
  order watch <orderNo> [--interval <sec>] [--timeout <sec>]

Modes: scheduled_local | self_pickup | instant_local | express
Global: --json --api-base <url> --non-interactive --version --help
Creation and cancellation preview by default. Supply --confirm to commit.
Automated creation requires --expect-payable-fen or --max-yuan.`

export function integer(value: string, field: string, min = 0): number {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < min)
    usage('Expected an integer >= ' + min + ' for ' + field + '.')
  return Number(value)
}

export function identifier(value: string, field: string): string {
  if (!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(value)) usage('Invalid ' + field + '.')
  return value
}

export class Args {
  readonly command: string
  readonly target: string
  readonly flags = new Map<string, string>()
  readonly items: string[] = []

  constructor(argv: string[]) {
    const words: string[] = []
    for (let i = 0; i < argv.length; i++) {
      const word = argv[i]
      if (!word.startsWith('--')) {
        words.push(word)
        continue
      }
      const key = word.slice(2)
      if (this.has(key) && key !== 'item') usage('Duplicate option.')
      const rawValue = switches.has(key) ? 'true' : argv[++i]
      const value = rawValue?.replace(/\r\n/g, '\n')
      if (!value?.trim() || value.startsWith('--') || /[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(value))
        usage('Missing or invalid option value. See --help.')
      if (key === 'item') this.items.push(value)
      this.flags.set(key, value)
    }
    this.command = words.splice(0, ['order', 'auth'].includes(words[0]) ? 2 : 1).join(' ')
    this.target = words[0]
    if (this.has('version') || this.has('help') || !argv.length) return
    const allowed = options.get(this.command)
    if (allowed === undefined) usage('Unknown command. See --help.')
    const keys = new Set((globalFlags + ' ' + allowed).split(' '))
    for (const key of this.flags.keys()) if (!keys.has(key)) usage('Unknown option for this command. See --help.')
    const target = ['product', 'order cancel', 'order watch', 'order status', 'order pay'].includes(this.command)
    if (words.length !== Number(target)) usage('Check positional arguments. See --help.')
    if (target) identifier(this.target, 'product alias or order number')
    if (this.has('mode') && !modes.includes(this.required('mode'))) usage('Unknown fulfillment mode.')
    if (this.has('store')) identifier(this.required('store'), 'store code')
    if (this.has('limit')) integer(this.required('limit'), '--limit', 1)
    if (this.has('offset')) integer(this.required('offset'), '--offset')
  }

  has(key: string) { return this.flags.has(key) }
  get(key: string) { return this.flags.get(key) }
  required(key: string) { return this.get(key) ?? usage('Missing --' + key + '.') }

  seconds(key: string, fallback: number): number {
    const n = this.get(key) ?? String(fallback)
    if (!/^\d+(\.\d+)?$/.test(n) || Number(n) < 0.001 || Number(n) > 2147483)
      usage('Invalid --' + key + ' duration.')
    return Math.ceil(Number(n) * 1000)
  }
}
