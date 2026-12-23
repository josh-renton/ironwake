import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { createGameServer } from '../server.js'
import { Network } from '../src/network.js'

// Use actual loopback WebSockets and the same Network client that runs in the browser.
async function setup(t, options) {
  const {server, close} = await createGameServer(options)
  const clients = []
  t.after(async () => {
    for (const client of clients) client.net.close()
    await close()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'ws://127.0.0.1:' + server.address().port + '/ws'
  const player = () => {
    const p = {errors: []}
    p.net = new Network(
      status => { p.status = status },
      snapshot => { p.view = snapshot },
      text => p.errors.push(text),
      url,
    )
    clients.push(p)
    return p
  }
  return {player, url}
}

async function until(condition, timeout = 3500) {
  const end = Date.now() + timeout
  while (!condition()) {
    if (Date.now() > end) assert.fail('Timed out waiting for ' + condition)
    await delay(10)
  }
}

test('private rooms enforce two seats and authoritative, team-specific orders', async t => {
  const {player} = await setup(t)
  const a = player(), b = player(), c = player()
  a.net.host()
  await until(() => a.status.state === 'waiting')
  assert.match(a.status.code, /^[A-Z2-9]{6}$/)
  b.net.join(' ' + a.status.code.toLowerCase() + ' ')
  await until(() => a.view && b.view)
  assert.equal(a.status.team, 0)
  assert.equal(b.status.team, 1)
  const commander = view => view.units.find(u => u.kind === 'commander')
  const first = commander(a.view)
  assert.equal(first.team, 0)
  assert.equal(commander(b.view).team, 1)
  assert.ok(!b.view.units.some(u => u.id === first.id))
  c.net.join(a.status.code)
  await until(() => c.status.state === 'closed')
  assert.match(c.errors[0], /already started/)
  a.net.command({type: 'move', ids: [first.id], x: 63, z: 96})
  await until(() => Math.hypot(commander(a.view).x - first.x, commander(a.view).z - first.z) > 0.3)
  // Attempts to claim another team on the wire must not change which player forfeits.
  b.net.socket.send(JSON.stringify({type: 'command', team: 0, order: {type: 'surrender', team: 0}}))
  await until(() => a.view.winner === 0 && b.view.winner === 0)
  assert.equal(a.view.time, b.view.time)
})

test('quick play is separate from private lobbies, and leaving is an immediate forfeit', async t => {
  const {player} = await setup(t)
  const host = player(), a = player(), b = player()
  host.net.host()
  await until(() => host.status.state === 'waiting')
  a.net.quick()
  await until(() => a.status.state === 'searching')
  b.net.join(a.status.code)
  await until(() => b.status.state === 'closed')
  b.net.quick()
  await until(() => a.view && b.view)
  assert.equal(host.status.state, 'waiting')
  assert.equal(a.status.code, b.status.code)
  a.net.close()
  await until(() => b.view.winner === 1)
})

test('a broken connection pauses the match and only a valid session can resume', async t => {
  const {player, url} = await setup(t)
  const a = player(), b = player()
  a.net.quick()
  await until(() => a.status.state === 'searching')
  b.net.quick()
  await until(() => b.view?.time > 0)
  b.net.socket.close()
  await until(() => a.status.state === 'disconnected' && b.status.state === 'reconnecting')
  const paused = a.view.time
  const other = new WebSocket(url)
  await once(other, 'open')
  other.send(JSON.stringify({type: 'resume', code: a.status.code, token: 'incorrect'}))
  const [response] = await once(other, 'message')
  assert.equal(JSON.parse(response.data).fatal, true)
  await delay(200)
  assert.equal(a.view.time, paused)
  await until(() => a.status.state === 'playing' && b.status.state === 'playing' && b.view.time > paused)
  assert.equal(b.status.team, 1)
  assert.equal(b.status.code, a.status.code)
  assert.deepEqual(b.errors, [])
})

test('lost connections expire, and closing a lobby invalidates its code', async t => {
  const {player} = await setup(t, {disconnectMs: 150})
  const host = player(), b = player()
  host.net.host()
  await until(() => host.status.state === 'waiting')
  const {code} = host.status
  host.net.close()
  b.net.join(code)
  await until(() => b.status.state === 'closed')
  assert.match(b.errors[0], /not found/)
  host.net.host()
  await until(() => host.status.state === 'waiting')
  b.net.join(host.status.code)
  await until(() => b.view)
  host.net.socket.close()
  await until(() => b.status.state === 'disconnected')
  await until(() => b.view.winner === 1)
})

test('different maps coexist and the host chooses the battlefield', async t => {
  const {player} = await setup(t)
  const a=player(), b=player(), c=player(), d=player(), e=player()
  a.net.host('ember')
  c.net.quick('frost')
  e.net.quick('talus')
  await until(()=>a.status.state==='waiting' && c.status.state==='searching' && e.status.state==='searching')
  b.net.join(a.status.code)
  d.net.quick('frost')
  await until(()=>b.view?.time>0 && d.view?.time>0)
  assert.equal(a.status.mapId,'ember')
  assert.equal(b.view.mapId,'ember')
  assert.equal(c.status.mapId,'frost')
  assert.equal(d.view.mapId,'frost')
  assert.equal(e.status.state,'searching')
  assert.notEqual(a.view.units[0].x,c.view.units[0].x)
  assert.equal(a.view.tech.tier,1)
  const id=a.view.units.find(u=>u.kind==='factory').id
  a.net.command({type:'produce',ids:[id],kind:'colossus'})
  await until(()=>a.errors.length>0)
  assert.deepEqual(a.view.units.find(u=>u.id===id).queue,[])
  e.net.close()
  e.net.host('__proto__')
  await until(()=>e.status.state==='closed')
  assert.match(e.errors[0],/battlefield/)
})
