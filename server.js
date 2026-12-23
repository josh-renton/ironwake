import { randomBytes, randomInt } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { WebSocket, WebSocketServer } from 'ws'
import { Game, prepareMaps } from './shared/game.js'
import { MAPS } from './shared/map.js'
import { isFaction } from './shared/defs.js'
import { Encoder } from './shared/wire.js'

const dist = fileURLToPath(new URL('./dist', import.meta.url))
const mime = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg',
}

async function serveDist(req, res) {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    const file = resolve(dist, '.' + (path === '/' ? '/index.html' : path))
    if (file.startsWith(dist + sep)) {
      const body = await readFile(file)
      res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream')
      res.setHeader('Cache-Control', file.startsWith(join(dist, 'assets') + sep)
        ? 'public, max-age=31536000, immutable' : 'no-cache')
      return res.end(body)
    }
  } catch { /* Malformed paths and missing files both return 404. */ }
  res.writeHead(404).end('Not found')
}

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const makeCode = () => Array.from({length: 6}, () => alphabet[randomInt(alphabet.length)]).join('')
const send = (ws, message) => {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message))
}
function reject(ws, message) {
  send(ws, {type: 'error', message, fatal: true})
  ws.close(1008)
}

// Units per side online. A small host sets the pace here, not the browser.
const UNIT_LIMIT = 300

// A seat belongs to its server-generated resume token, never to a client-supplied team.
export async function createGameServer({dev = false, disconnectMs = 30000, waitingMs = 900000} = {}) {
  prepareMaps()
  const rooms = new Map()
  const server = createServer((req, res) => {
    if (req.url === '/healthz') return res.end('ok')
    // Render provides the deployed commit, which lets CI recognize a finished deploy.
    if (req.url === '/version') return res.end(process.env.RENDER_GIT_COMMIT || 'development')
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end()
    if (vite) return vite.middlewares(req, res)
    return serveDist(req, res)
  })
  const wss = new WebSocketServer({
    noServer: true, maxPayload: 8192, perMessageDeflate: {zlibDeflateOptions: {level: 1}},
  })
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== '/ws') {
      if (!dev) socket.destroy()
      return
    }
    if (wss.clients.size >= 256) return socket.destroy()
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws))
  })
  let vite
  if (dev) {
    const {createServer: createViteServer} = await import('vite')
    vite = await createViteServer({server: {middlewareMode: true, hmr: {server}}})
  }

  function report(room) {
    const absent = room.seats.find(s => !s.ws)
    const interrupted = absent && !room.finished
    const state = room.game ? (interrupted ? 'disconnected' : 'playing')
      : (room.quick ? 'searching' : 'waiting')
    for (const {ws, token, team} of room.seats) {
      const status = {state, team, code: room.code, mapId: room.mapId}
      if (interrupted) status.seconds = Math.ceil((absent.lostAt + disconnectMs - Date.now()) / 1000)
      send(ws, {type: 'status', status, token})
    }
  }

  function publish(room) {
    if (room.game.winner !== null) room.finished ||= Date.now()
    for (const {ws, team, encoder} of room.seats) {
      // Slow clients can skip an intermediate frame, but must get the result.
      if (!ws || (!room.finished && ws.bufferedAmount > 256 * 1024)) continue
      const view = room.game.snapshot(team)
      // Each frame builds on the last one sent, so skipped frames are never encoded.
      send(ws, encoder ? {type: 'frame', data: encoder.encode(view)} : {type: 'snapshot', data: view})
    }
  }

  function enter(ws, msg) {
    let room
    const mapId = msg.mapId ?? 'talus'
    if (typeof mapId !== 'string' || !Object.hasOwn(MAPS, mapId)) return reject(ws, 'Unknown battlefield.')
    const faction = msg.faction ?? 'combine'
    if (!isFaction(faction)) return reject(ws, 'Unknown faction.')
    if (msg.type === 'resume') {
      room = rooms.get(msg.code)
      const seat = room?.seats.find(s => s.token === msg.token)
      if (!seat) return reject(ws, 'This session has expired.')
      seat.ws?.close(1008)
      seat.ws = ws
      ws.seat = seat
    } else {
      if (msg.type === 'join') {
        room = rooms.get(msg.code)
        if (!room || room.quick) return reject(ws, 'Room not found. Check the invite code.')
        if (room.game) return reject(ws, 'This match has already started.')
        if (!room.seats[0].ws) return reject(ws, 'Host disconnected. Try again in a moment.')
      } else if (msg.type === 'quick') {
        room = [...rooms.values()].find(r => r.quick && r.mapId === mapId && !r.game && r.seats[0].ws)
      } else if (msg.type !== 'host') {
        return reject(ws, 'Choose how to join a match.')
      }
      if (!room) {
        if (rooms.size >= 128) return reject(ws, 'Server full. Try again later.')
        let code = makeCode()
        while (rooms.has(code)) code = makeCode()
        room = {code, mapId, quick: msg.type === 'quick', created: Date.now(), seats: [], tick: 0}
        rooms.set(code, room)
      }
      ws.seat = {ws, room, token: randomBytes(24).toString('base64url'), team: room.seats.length, faction}
      room.seats.push(ws.seat)
      if (room.seats.length === 2) room.game = new Game({
        ai: false, cap: UNIT_LIMIT, mapId: room.mapId, factions: room.seats.map(s => s.faction),
      })
    }
    // Pages loaded before an update to the server still get full snapshots.
    ws.seat.encoder = msg.wire === 1 ? new Encoder() : null
    report(room)
    if (room.game) publish(room)
  }

  function forfeit({team, room}) {
    if (!room.game) return rooms.delete(room.code)
    if (room.finished) return
    room.game.command(team, {type: 'surrender'})
    publish(room)
  }

  wss.on('connection', ws => {
    let last = Date.now(), credits = 40
    ws.joinBy = last + 10000
    ws.alive = true
    ws.on('pong', () => { ws.alive = true })
    ws.on('error', () => ws.terminate())
    ws.on('close', () => {
      const seat = ws.seat
      if (seat?.ws !== ws) return
      seat.ws = null
      seat.lostAt = Date.now()
      if (!seat.room.finished) report(seat.room)
    })
    ws.on('message', (bytes, binary) => {
      if (ws.readyState !== WebSocket.OPEN) return
      const now = Date.now()
      credits = Math.min(40, credits + (now - last) / 40) - 1
      last = now
      if (credits < 0) return reject(ws, 'Too many commands.')
      let msg
      try { if (!binary) msg = JSON.parse(bytes.toString()) } catch {}
      if (!msg || typeof msg.type !== 'string') return reject(ws, 'Invalid message.')
      if (!ws.seat) return enter(ws, msg)
      const seat = ws.seat, room = seat.room
      if (seat.ws !== ws) return
      if (msg.type === 'leave') {
        forfeit(seat)
        return ws.close()
      }
      if (!room.game || room.finished || msg.type !== 'command') return
      const order = msg.order
      if (order?.type !== 'surrender' && room.seats.some(s => !s.ws)) return
      const error = room.game.command(seat.team, order)
      if (error) send(ws, {type: 'error', message: error})
      if (room.game.winner !== null) publish(room)
    })
  })

  // Authoritative 20 Hz simulation. A missing player freezes both economy and combat.
  // A late timer runs the missed steps, so a busy host doesn't slow the match.
  const timer = setInterval(() => {
    const now = Date.now()
    for (const room of rooms.values()) {
      if (room.finished) {
        if (now - room.finished > 60000 || room.seats.every(s => !s.ws)) {
          rooms.delete(room.code)
          for (const s of room.seats) s.ws?.close(1000)
        }
      } else if (!room.game && now - room.created > waitingMs) {
        rooms.delete(room.code)
        for (const s of room.seats) if (s.ws) reject(s.ws, 'Lobby expired. Create a new match.')
      } else {
        const absent = room.seats.find(s => !s.ws)
        if (absent) {
          room.stepped = undefined
          if (now - absent.lostAt >= disconnectMs) forfeit(absent)
        } else if (room.game) {
          room.behind = Math.min((room.behind ?? 0) + now - (room.stepped ?? now - 50), 250)
          room.stepped = now
          let due = false
          while (room.behind >= 45 && room.game.winner === null) {
            room.game.step(1 / 20)
            room.behind -= 50
            due ||= ++room.tick % 2 === 0
          }
          if (due || room.game.winner !== null) publish(room)
        }
      }
    }
  }, 50)

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive || (!ws.seat && Date.now() > ws.joinBy)) {
        ws.terminate()
      } else if (ws.readyState === WebSocket.OPEN) {
        ws.alive = false
        ws.ping()
        send(ws, {type: 'heartbeat'})
      }
    }
  }, 5000)

  async function close() {
    clearInterval(timer)
    clearInterval(heartbeat)
    for (const ws of wss.clients) ws.terminate()
    wss.close()
    await vite?.close()
    await new Promise(resolve => server.close(resolve))
  }
  return {server, close}
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const arg = flag => {
    const value = process.argv[process.argv.indexOf(flag) + 1]
    if (process.argv.includes(flag) && value && !value.startsWith('-')) return value
  }
  const port = Number(arg('--port') ?? process.env.PORT ?? 5173)
  const host = arg('--host') ?? process.env.HOST ?? '0.0.0.0'
  const {server} = await createGameServer({dev: process.argv.includes('--dev')})
  server.listen(port, host, () => {
    console.log('Ironwake running at http://' + (host === '0.0.0.0' ? 'localhost' : host) + ':' + server.address().port)
  })
}
