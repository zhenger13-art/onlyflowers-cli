import { Args, help } from './args.js'
import { login, logout } from './auth.js'
import { checkout } from './checkout.js'
import { Client, type Data, defaultOrigin, originFor, schemaVersion, version } from './client.js'
import { loadCredentials } from './credentials.js'
import { CliError, usage } from './errors.js'
import { pay, watch } from './orders.js'
import { redact } from './redact.js'

async function run(args: Args): Promise<Data> {
  const origin = originFor(args.get('api-base') ?? process.env.ONLYFLOWERS_API_BASE ?? defaultOrigin)
  if (args.command === 'auth login') return login(new Client(origin), args)
  const token = await loadCredentials(origin)
  const api = new Client(origin, token)
  const storeCode = args.get('store')
  const page = { limit: args.get('limit'), offset: args.get('offset') }
  const orderPath = 'orders/' + args.target
  switch (args.command) {
    case 'auth status': return api.get('auth/whoami')
    case 'auth logout': return logout(api)
    case 'stores': return api.get('stores')
    case 'catalog': return api.get('catalog', { storeCode, query: args.get('query'), tag: args.get('tag'), ...page })
    case 'product': return api.get('products/' + args.target, { storeCode })
    case 'slots': return api.get('slots', { storeCode: args.required('store'), mode: args.get('mode') })
    case 'quote':
    case 'order create': return checkout(api, args)
    case 'order pay': return pay(api, args)
    case 'order list': return api.get('orders', { ...page, status: args.get('status') })
    case 'order status': return api.get(orderPath)
    case 'order watch': return watch(api, args)
    case 'order cancel':
      if (!args.has('confirm')) return { dryRun: true, orderNo: args.target, action: 'cancel', requires: '--confirm' }
      return api.post(orderPath + '/cancel')
    default: return usage('See --help.')
  }
}

export async function main(argv: string[]): Promise<number> {
  const json = argv.includes('--json')
  try {
    const args = new Args(argv)
    const data = args.has('version') ? version : args.has('help') || !argv.length ? help : await run(args)
    if (json) console.log(JSON.stringify({ schemaVersion, ok: true, data }))
    else if (typeof data === 'string') console.log(data)
    else if (args.command === 'order create' && (args.has('dry-run') || !args.has('confirm'))) {
      const { confirmCommand, ...preview } = data
      console.log(JSON.stringify(preview, undefined, 2))
      console.log('\nTo confirm:\n' + confirmCommand)
    } else console.log(JSON.stringify(data, undefined, 2))
    return 0
  } catch (e) {
    const error = e instanceof CliError ? e : new CliError(6, 'CLI_ERROR', 'Unable to complete command.')
    const { code, details } = error
    const message = redact(error.message)
    if (json) console.log(JSON.stringify({ schemaVersion, ok: false, code, message, details }))
    else console.error(code + ': ' + message)
    return error.exit
  }
}
