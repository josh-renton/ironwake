// Run from a checkout with npm ci, then node scripts/check-deployment.mjs https://your-service.onrender.com
import assert from 'node:assert/strict'
import { on, once } from 'node:events'
import { WebSocket } from 'ws'
import { Decoder } from '../shared/wire.js'

const [url, commit] = process.argv.slice(2)
if (!URL.canParse(url) || !/^https?:\/\//i.test(url)) {
  console.error('Usage: node scripts/check-deployment.mjs <http-or-https-url> [expected-commit]')
  process.exit(2)
}

// The old version keeps serving until a new deploy is ready.
if (commit) {
  const deadline = Date.now() + 15 * 60_000
  let live
  while (live !== commit) {
    if (Date.now() > deadline) {
      console.error(`Expected ${commit}, but the service is running ${live}. Check the deploy log in Render.`)
      process.exit(1)
    }
    if (live !== undefined) await new Promise(resolve => setTimeout(resolve, 10_000))
    try {
      const res = await fetch(new URL('/version', url), { signal: AbortSignal.timeout(30_000) })
      live = res.ok ? (await res.text()).trim() : `an older version (HTTP ${res.status})`
    } catch (error) { live = `unreachable (${error.message})` }
  }
  console.log('Deployed commit', commit)
}

// Give a sleeping service time to start. Use the final origin after HTTPS redirects.
const health = await fetch(new URL('/healthz', url), { signal: AbortSignal.timeout(150_000) })
assert.equal(health.status, 200, 'Health check failed')
assert.equal((await health.text()).trim(), 'ok', 'Unexpected health response')
const { origin } = new URL(health.url)
console.log('Health check passed on', origin)

async function asset(path, mime) {
  const target = new URL(path, origin)
  assert.equal(target.origin, origin, 'Expected a same-origin asset')
  const res = await fetch(target, { signal: AbortSignal.timeout(20_000) })
  assert.equal(res.status, 200, `Could not load ${path}`)
  assert.match(res.headers.get('content-type') || '', mime, `Unexpected content type for ${path}`)
  const body = await res.text()
  assert.ok(body.trim(), `Empty response for ${path}`)
  return body
}

const html = await asset('/', /^text\/html/i)
assert.match(html, /<title>Ironwake/i)
const scripts = [...html.matchAll(/<(script|link)\b[^>]*?\b(?:src|href)=["']([^"']+\.js(?:\?[^"']*)?)["']/gi)]
assert.ok(scripts.some(([, tag]) => tag === 'script'), 'Missing game script')
await Promise.all(scripts.map(([, , path]) => asset(path, /^(?:application|text)\/javascript/i)))
console.log('Game HTML and JavaScript loaded')

const endpoint = new URL('/ws', origin)
endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:'
const sockets = []
const signal = AbortSignal.timeout(25_000)

async function connect(request) {
  const socket = new WebSocket(endpoint, { origin, handshakeTimeout: 10_000 })
  sockets.push(socket)
  // Queue frames before sending the request. Status and snapshot can arrive together.
  const frames = on(socket, 'message', { signal, close: ['close'] })
  await once(socket, 'open', { signal })
  const send = message => socket.send(JSON.stringify(message))
  send({ ...request, wire: 1 })
  const decoder = new Decoder()
  async function read(type) {
    while (true) {
      const { value, done } = await frames.next()
      assert.ok(!done, `Socket closed while waiting for ${type}`)
      const message = JSON.parse(value[0])
      if (message.type === 'error') throw new Error(message.message)
      if (message.type === 'frame') {
        const view = decoder.decode(message.data)
        if (type === 'snapshot') return view
      } else if (message.type === type) return message.status
    }
  }
  return { send, read }
}

try {
  const host = await connect({ type: 'host' })
  const { code, state } = await host.read('status')
  assert.equal(state, 'waiting')
  assert.match(code, /^[A-Z2-9]{6}$/)
  const guest = await connect({ type: 'join', code })
  const players = [host, guest]
  await Promise.all(players.map(async ({ read }, team) => {
    const status = await read('status')
    assert.equal(status.code, code)
    assert.equal(status.state, 'playing')
    assert.equal(status.team, team)
    const first = await read('snapshot')
    assert.ok(first.units.some(u => u.kind === 'commander' && u.team === team))
    assert.ok(first.units.every(u => u.team === team), 'Enemy base leaked through fog of war')
    const next = await read('snapshot')
    assert.ok(next.time > first.time, 'Simulation clock stalled')
  }))
  guest.send({ type: 'command', order: { type: 'surrender' } })
  const results = await Promise.all(players.map(async ({ read }) => {
    let snapshot
    do { snapshot = await read('snapshot') } while (snapshot.winner === null)
    assert.equal(snapshot.winner, 0)
    return snapshot.time
  }))
  assert.equal(results[0], results[1], 'Final match clocks differ')
  console.log('Private 1v1 match passed with team-specific views, advancing clocks and a shared result')
} finally {
  for (const socket of sockets) {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'leave' }))
      socket.close(1000)
    }
    setTimeout(() => socket.terminate(), 2000).unref()
  }
}
