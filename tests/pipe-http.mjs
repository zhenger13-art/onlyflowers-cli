// For hosts that prohibit listening sockets. Only replace the TCP connection:
// the compiled CLI still uses native fetch against a real Node HTTP parser.
import net from 'node:net'
import { syncBuiltinESMExports } from 'node:module'

let fd = 3
net.connect = net.createConnection = (options, onConnect) => {
  if (options.host !== '127.0.0.1') throw new Error('Unexpected test destination')
  const pipe = new net.Socket({ fd: fd++, readable: true, writable: true })
  if (onConnect) pipe.once('connect', onConnect)
  process.nextTick(() => pipe.emit('connect'))
  return pipe
}
syncBuiltinESMExports()
