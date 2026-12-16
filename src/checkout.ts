import { randomUUID } from 'node:crypto'
import { Args, identifier, integer } from './args.js'
import { Client, type Data, field, money, object } from './client.js'
import { CliError, invalidResponse, usage } from './errors.js'

function parseItem(text: string) {
  const [alias, sku, qty, ...rest] = text.split(':')
  if (rest.length || text.endsWith(':')) usage('Use --item alias[:skuId][:qty].')
  return {
    youzanAlias: identifier(alias, 'alias'),
    skuId: sku ? identifier(sku, 'SKU') : undefined,
    quantity: integer(qty ?? '1', 'quantity', 1),
  }
}

type Item = { youzanAlias: string, skuId: string | number, quantity: number }

async function resolveItems(api: Client, storeCode: string, args: Args) {
  if (!args.items.length) usage('Supply at least one --item.')
  const items: Item[] = []
  const resolved = new Map<string, Item['skuId']>()
  for (const { youzanAlias, skuId, quantity } of args.items.map(parseItem)) {
    let selected = skuId ?? resolved.get(youzanAlias)
    if (selected === undefined) {
      const data = await api.get('products/' + youzanAlias, { storeCode })
      const { skus } = object(data.product)
      if (!Array.isArray(skus)) invalidResponse()
      const choices = skus.map(sku => {
        const id = object(sku).skuId
        if (typeof id === 'number') return money(id)
        return identifier(field(id), 'SKU')
      })
      if (!choices.length) usage('Product has no SKUs available.', 'NO_SKUS')
      if (choices.length !== 1)
        throw new CliError(2, 'SKU_REQUIRED', 'Choose a skuId for ' + youzanAlias + ': ' + choices.join(', '),
          { youzanAlias, skuIds: choices })
      selected = choices[0]
      resolved.set(youzanAlias, selected)
    }
    items.push({ youzanAlias, skuId: selected, quantity })
  }
  return items
}

function slotFields(value: string | undefined, slots: unknown): Data {
  if (!value) return {}
  const list = Array.isArray(slots) ? slots.map(object) : []
  const byId = list.find(slot => String(slot.id) === value)
  if (byId) return { deliverySlotId: byId.id }
  const labels = list.filter(slot => slot.label === value)
  if (labels.length > 1) usage('Ambiguous slot label. Supply a slot ID.')
  if (labels.length === 1) return { deliverySlotId: labels[0].id, deliverySlotLabel: value }
  return /^[\w.-]+$/.test(value) ? { deliverySlotId: value } : { deliverySlotLabel: value }
}

function commandWord(value: string) {
  return /^[a-zA-Z0-9_:/.-]+$/.test(value) ? value : "'" + value.replaceAll("'", "'\\''") + "'"
}

function confirmation(api: Client, args: Args, items: Item[], key: string, expected: number) {
  const parts = ['onlyflowers', 'order', 'create']
  parts.push('--api-base', api.origin)
  const omit = new Set(['item', 'dry-run', 'confirm', 'expect-payable-fen', 'idempotency-key', 'api-base'])
  for (const [name, value] of args.flags) {
    if (omit.has(name)) continue
    parts.push('--' + name)
    if (!['gift', 'hide-price', 'same-as-recipient', 'non-interactive', 'json'].includes(name)) parts.push(value)
  }
  for (const item of items) parts.push('--item', [item.youzanAlias, item.skuId, item.quantity].join(':'))
  parts.push('--idempotency-key', key, '--expect-payable-fen', String(expected), '--confirm')
  return parts.map(commandWord).join(' ')
}

export async function checkout(api: Client, args: Args) {
  const coreStoreCode = args.required('store')
  const fulfillmentMode = args.required('mode')
  const expected = args.has('expect-payable-fen')
    ? integer(args.required('expect-payable-fen'), '--expect-payable-fen') : undefined
  const max = args.get('max-yuan')
  const ceiling = max === undefined ? undefined : Math.round(Number(max) * 100)
  if (max !== undefined && (!/^\d+(\.\d+)?$/.test(max) || !Number.isSafeInteger(ceiling)))
    usage('Invalid --max-yuan.')
  for (const name of ['recipient-phone', 'orderer-phone']) {
    if (args.has(name) && !/^1[3-9]\d{9}$/.test(args.required(name))) usage('Invalid --' + name + '.')
  }

  const items = await resolveItems(api, coreStoreCode, args)
  const basket = { coreStoreCode, fulfillmentMode, items, couponId: args.get('coupon') }
  const result = await api.post('checkout/quote', basket)
  const quote = object(result.quote)
  const payableFen = money(quote.payableFen)
  if (args.command === 'quote') return result

  if (ceiling !== undefined && payableFen > ceiling)
    usage('Quote exceeds --max-yuan.', 'SPEND_LIMIT_EXCEEDED')
  const commit = args.has('confirm') && !args.has('dry-run')
  if (commit && args.has('non-interactive') && expected === undefined && ceiling === undefined)
    usage('Supply --expect-payable-fen or --max-yuan.', 'NON_INTERACTIVE_PRICE_GUARD_REQUIRED')
  if (commit && expected !== undefined && expected !== payableFen)
    throw new CliError(4, 'PRICE_CHANGED', 'Quote differs from the expected price. Preview again.', { payableFen })

  const idempotencyKey = args.get('idempotency-key') ?? randomUUID()
  const order = {
    ...basket, idempotencyKey, expectedPayableFen: commit ? (expected ?? payableFen) : payableFen,
    ...slotFields(args.get('slot'), result.deliverySlots),
    recipientName: args.get('recipient-name'), recipientPhone: args.get('recipient-phone'),
    recipientAddress: args.get('recipient-address'), ordererPhone: args.get('orderer-phone'),
    ordererSameAsRecipient: args.has('same-as-recipient') || undefined,
    isGiftOrder: args.has('gift') || undefined, hidePriceFromRecipient: args.has('hide-price') || undefined,
    greetingCardText: args.get('card'), buyerRemark: args.get('note'),
  }
  if (!commit) return {
    ...result, dryRun: true, order, payableFen, idempotencyKey, requestedPayableFen: expected,
    confirmCommand: confirmation(api, args, items, idempotencyKey, payableFen),
  }
  return api.post('orders', order)
}
