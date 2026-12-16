import { setTimeout as sleep } from 'node:timers/promises'
import { type Deadline, field } from './client.js'
import { invalidResponse } from './errors.js'
import { renderAnsiTerminalQr, renderTerminalQr } from './qr.js'

export function showQr(raw: unknown, wechat: boolean) {
  const text = field(raw)
  if (Buffer.byteLength(text) > 2200 || /\s/.test(text)) invalidResponse()
  let url: URL
  try { url = new URL(text) } catch { return invalidResponse() }
  if (url.username || url.password ||
      !(url.protocol === 'https:' || (wechat && url.protocol === 'weixin:'))) invalidResponse()
  const useAnsi = Boolean(process.stderr.isTTY && !process.env.NO_COLOR)
  const rendered = useAnsi ? renderAnsiTerminalQr(text) : renderTerminalQr(text)
  process.stderr.write(rendered + '\n')
  console.error(text)
}

export async function pause(ms: number, deadline: Deadline) {
  await sleep(Math.min(ms, Math.max(0, deadline.end - Date.now())))
  if (Date.now() >= deadline.end) throw deadline.error
}
