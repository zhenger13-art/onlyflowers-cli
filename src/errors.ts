export type Exit = 2 | 3 | 4 | 5 | 6

export class CliError extends Error {
  constructor(readonly exit: Exit, readonly code: string, message: string,
              readonly details?: unknown) {
    super(message)
  }
}

export function usage(message: string, code = 'USAGE'): never {
  throw new CliError(2, code, message)
}

export function invalidResponse(): never {
  throw new CliError(6, 'INVALID_RESPONSE', 'Unexpected API response.')
}

const KNOWN_MESSAGES: Record<string, string> = {
  WAREHOUSE_005_FORBIDDEN: 'Store 005 is an internal preparation warehouse and is not available for customer orders.',
  STORE_NOT_SELLABLE: 'Selected store is not available for customer orders.',
  COLD_STORAGE_004_SCHEDULED_ONLY: 'Store 004 (A06 cold hub) only supports scheduled_local delivery.',
  ADDRESS_OUTSIDE_BEIJING_SIXTH_RING: 'Delivery address must be within Beijing Sixth Ring Road.',
  INVALID_DELIVERY_ADDRESS: 'Delivery address is invalid or incomplete.',
  FORBIDDEN_RECEIPT_COPY: 'Greeting card or buyer note contains disallowed receipt phrasing.',
  TOO_MANY_PENDING_ORDERS: 'Too many unpaid pending orders. Pay or cancel an existing order first.',
  SMS_COOLDOWN: 'SMS was sent recently. Wait for the cooldown window before requesting another code.',
  SMS_COOLDOWN_ACTIVE: 'SMS was sent recently. Wait for the cooldown window before requesting another code.',
  SMS_RATE_LIMITED: 'Too many SMS verification requests. Try again later.',
  OTP_INVALID: 'Verification code is incorrect or expired.',
  OTP_ATTEMPTS_EXCEEDED: 'Too many failed verification attempts. Request a new SMS code.',
  SMS_LOGIN_UNAVAILABLE: 'SMS login is temporarily unavailable on the server.',
  PAYMENT_CHANNEL_UNAVAILABLE: 'The selected payment channel is not currently available.',
  LATE_DUPLICATE_PAYMENT: 'Order was already settled on another payment channel. Contact the store for duplicate payment handling.',
  PRICE_CHANGED: 'Item price or total changed since preview. Request a new quote and confirm again.',
  INSUFFICIENT_STOCK: 'Selected store does not have enough stock for this order.',
  DELIVERY_SLOT_EXPIRED: 'Selected delivery or pickup slot is expired or unavailable. Run onlyflowers slots.',
}

// Error bodies can include arbitrary customer input. Only carry a machine code
// across the boundary and supply our own diagnostic for each class of failure.
export function apiError(status: number, raw: unknown): CliError {
  const code = typeof raw === 'string' && /^[A-Z][A-Z0-9_]{0,79}$/.test(raw)
    ? raw : `HTTP_${status}`
  const known = KNOWN_MESSAGES[code]
  if (status === 429 || status >= 500) return new CliError(6, code, known ?? 'Service unavailable or rate limited.')
  if (/SIXTH_RING|6TH_RING|OUT_OF_RANGE|DELIVERY_AREA|DELIVERY_ADDRESS|WAREHOUSE_005|COLD_STORAGE_004|STORE_00[45]|STORE_NOT_SELLABLE|STORE_POLICY|INVALID_STORE_CODE|FORBIDDEN_RECEIPT_COPY/.test(code))
    return new CliError(2, code, known ?? 'Check the delivery address, store code, and fulfillment options.')
  if (status === 401 || status === 403 || code === 'EXPIRED_TOKEN')
    return new CliError(3, code, known ?? 'Authorization failed. Run onlyflowers auth login.')
  if (status === 409 || /^(PRICE_CHANGED|INSUFFICIENT_STOCK|DELIVERY_SLOT_EXPIRED|ORDER_NOT_PAYABLE|ORDER_NOT_CANCELLABLE|ORDER_ALREADY_SETTLED)$/.test(code))
    return new CliError(4, code, known ?? 'Order conflict. Check the current order or request a new quote.')
  if (/^PAYMENT_(FAILED|EXPIRED|CANCELLED|TIMEOUT)$/.test(code))
    return new CliError(5, code, known ?? 'Payment did not complete.')
  return new CliError(2, code, known ?? 'Request rejected. Check the supplied options.')
}
