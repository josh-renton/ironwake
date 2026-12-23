import test from 'node:test'
import assert from 'node:assert/strict'
import { Game } from '../shared/game.js'
import { DEFS, FACTIONS, canBuild } from '../shared/defs.js'
import { blocked, crossings, shore } from '../shared/map.js'

const frames = (g, seconds) => {
  for (let i = 0; i < Math.round(seconds * 20); i++) g.step(0.05)
}
const find = (g, kind, team = 0) => g.units.find(u => u.kind === kind && u.team === team)
const issue = (g, u, type, args = {}) => assert.equal(g.command(u.team, { type, ids: [u.id], ...args }), null)
const approx = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} != ${expected}`)

test('views conceal opposing units, orders and reserves, and cannot mutate the simulation', () => {
  const g = new Game()
  const scout = find(g, 'scout', 1)
  assert.equal(g.snapshot(0).units.length, 11)
  assert.ok(g.snapshot(0).units.every(u => u.team === 0))
  issue(g, scout, 'move', { x: 23, z: 23 })
  Object.assign(scout, { x: 17, z: 42 })
  g.updateVision()
  assert.deepEqual(g.snapshot(0).contacts, [{ x: 17, z: 42 }])
  assert.ok(!g.snapshot(0).units.some(u => u.id === scout.id))
  Object.assign(scout, { x: 16, z: 87 })
  g.updateVision()
  assert.deepEqual(g.snapshot(0).units.find(u => u.id === scout.id).orders, [])
  const state = g.snapshot(1)
  state.units.find(u => u.id === scout.id).orders[0].x = 0
  state.resources.metal = 0
  assert.equal(scout.orders[0].x, 23)
  assert.equal(g.resources[1].metal, 650)
})

test('invalid and foreign commands do not change orders or exploit fog of war', () => {
  const g = new Game()
  const factory = find(g, 'factory')
  const tank = find(g, 'tank')
  const other = find(g, 'commander', 1)
  const invalid = [
    undefined, null, { type: 'move', ids: [other.id], x: 50, z: 50 },
    { type: 'attack', ids: [tank.id], target: other.id },
    { type: 'attack', ids: [tank.id], target: factory.id },
    { type: 'build', ids: [tank.id], kind: 'turret', x: 56, z: 100 },
    { type: 'move', ids: [tank.id], x: NaN, z: 22 },
    { type: 'produce', ids: [factory.id], kind: '__proto__' },
    { type: 'produce', ids: [factory.id], kind: 'commander' },
    { type: 'cancel', ids: [factory.id], index: -1 },
  ]
  const before = JSON.stringify(g.snapshot(0))
  for (const order of invalid) assert.ok(g.command(0, order))
  assert.equal(JSON.stringify(g.snapshot(0)), before)
  assert.deepEqual(other.orders, [])
})

test('construction consumes resources over time and builders can resume unfinished work', () => {
  const g = new Game()
  const commander = find(g, 'commander')
  assert.ok(canBuild(g, 'extractor', 54, 105))
  assert.ok(canBuild(g, 'turret', 69, 121))
  assert.ok(canBuild(g, 'generator', 49, 95))
  assert.ok(canBuild(g, 'factory', 110, 80))
  assert.equal(canBuild(g, 'extractor', 69, 121), null)
  issue(g, commander, 'build', { kind: 'extractor', x: 69, z: 121 })
  frames(g, 5)
  const site = g.units.find(u => u.kind === 'extractor' && u.x === 69)
  assert.ok(site.progress > 0 && site.progress < 1)
  approx(g.resources[0].metal, 650 + 5 * 9 - DEFS.extractor.metal * site.progress)
  issue(g, commander, 'stop')
  const partial = site.progress
  frames(g, 1)
  assert.equal(site.progress, partial)
  issue(g, commander, 'repair', { target: site.id })
  frames(g, 8)
  assert.equal(site.progress, 1)
  assert.equal(site.hp, DEFS.extractor.hp)
  assert.equal(g.resources[0].metalRate, 15)
  assert.equal(g.resources[0].count, 12)
})

test('builders assist one another on one site and repair damaged units using energy', () => {
  const g = new Game()
  const commander = find(g, 'commander')
  const engineer = g.add('engineer', 0, 54, 106, 0)
  assert.equal(g.command(0, {
    type: 'build', ids: [commander.id, engineer.id], x: 55, z: 104, kind: 'turret',
  }), null)
  frames(g, 8)
  const sites = g.units.filter(u => u.kind === 'turret' && u.x === 55)
  assert.equal(sites.length, 1)
  assert.equal(sites[0].progress, 1)
  sites[0].hp -= 100
  issue(g, commander, 'repair', { target: sites[0].id })
  const start = g.resources[0].energy
  frames(g, 2)
  approx(sites[0].hp, DEFS.turret.hp)
  approx(g.resources[0].energy, start + 2 * 32 - 100 * 0.35)
})

test('factory queue streams cost, honors cancellation, stalls fairly and rallies new units', () => {
  const g = new Game()
  const f = find(g, 'factory')
  issue(g, f, 'rally', { x: 43, z: 127 })
  issue(g, f, 'produce', { kind: 'tank' })
  issue(g, f, 'produce', { kind: 'scout' })
  issue(g, f, 'cancel', { index: 1 })
  assert.deepEqual(f.queue, ['tank'])
  frames(g, 2)
  approx(f.production, 0.2)
  approx(g.resources[0].metal, 650 + 18 - DEFS.tank.metal * 0.2)
  g.resources[0].metal = 0
  frames(g, 1)
  approx(g.resources[0].metal, 0)
  approx(g.resources[0].working, 9 / (DEFS.tank.metal / DEFS.tank.time))
  approx(f.production, 0.2 + 9 / DEFS.tank.metal)
  g.resources[0].metal = 100
  frames(g, 8)
  assert.equal(f.queue.length, 0)
  const tank = g.units.at(-1)
  assert.equal(tank.kind, 'tank')
  assert.deepEqual(tank.orders, [{ type: 'move', x: 43, z: 127 }])
  frames(g, 4)
  assert.ok(Math.hypot(tank.x - 43, tank.z - 127) < 0.5)
})

test('formation movement crosses at a ford and queued orders run in sequence', () => {
  const g = new Game()
  const group = g.units.filter(u => u.team === 0 && DEFS[u.kind].speed)
  const ids = group.map(u => u.id)
  assert.equal(g.command(0, { type: 'move', ids, x: 136, z: 127 }), null)
  assert.equal(g.command(0, { type: 'move', ids, x: 160, z: 111, append: true }), null)
  let crossed = false
  for (let i = 0; i < 900; i++) {
    g.step(0.05)
    for (const u of group) {
      assert.ok(!blocked(u.x, u.z, DEFS[u.kind].radius))
      if (shore(u.x, u.z) < 0) {
        crossed = true
        assert.ok(crossings.some(z => Math.abs(z - u.z) <= 8.5))
      }
    }
  }
  assert.ok(crossed)
  for (const u of group) assert.ok(Math.hypot(u.x - 160, u.z - 111) < 9)
})

test('patrol repeats until stopped and a fresh order replaces it', () => {
  const g = new Game()
  const u = find(g, 'scout')
  issue(g, u, 'patrol', { x: 54, z: 118 })
  frames(g, 1.2)
  assert.equal(u.orders[0].x, 43)
  assert.equal(u.orders[0].type, 'patrol')
  frames(g, 1)
  assert.equal(u.orders[0].x, 54)
  issue(g, u, 'stop')
  const { x, z } = u
  frames(g, 2)
  assert.deepEqual({ x: u.x, z: u.z }, { x, z })
})

test('shells travel before impact, leave salvage and support reclaim', () => {
  const g = new Game()
  const commander = find(g, 'commander')
  const enemy = find(g, 'scout', 1)
  Object.assign(enemy, { x: 51, z: 118, hp: 10 })
  g.updateVision()
  issue(g, commander, 'attack', { target: enemy.id })
  frames(g, 0.05)
  assert.ok(g.snapshot(0).projectiles.length > 0)
  assert.equal(enemy.hp, 10)
  frames(g, 0.25)
  const wreck = g.snapshot(0).wrecks[0]
  assert.equal(wreck.kind, 'scout')
  assert.ok(g.snapshot(0).events.some(e => e.type === 'explode'))
  const initial = g.resources[0].metal
  issue(g, commander, 'reclaim', { target: wreck.id })
  frames(g, 3)
  assert.ok(!g.wrecks.some(w => w.id === wreck.id))
  approx(g.resources[0].metal, initial + 3 * 9 + wreck.metal * FACTIONS.combine.salvage)
})

test('cliffs block direct fire but not artillery, which cannot attack aircraft', () => {
  const g = new Game()
  const tank = g.add('tank', 0, 37, 69, 0)
  const artillery = g.add('artillery', 0, 37, 65, 0)
  const ground = g.add('tank', 1, 37, 89, 0)
  assert.equal(g.inRange(tank, ground), false)
  assert.equal(g.inRange(artillery, ground), true)
  const air = g.add('drone', 1, 37, 88, 0)
  g.updateVision()
  assert.ok(g.command(0, { type: 'attack', ids: [artillery.id], target: air.id }))
  assert.equal(g.inRange(tank, air), true)
})

test('commander destruction, simultaneous kills and surrender end the simulation', () => {
  for (const answer of [-1, 0, 1]) {
    const g = new Game()
    if (answer !== 0) find(g, 'commander', 0).hp = -10
    if (answer !== 1) find(g, 'commander', 1).hp = -10
    g.step(0.05)
    assert.equal(g.winner, answer)
    const time = g.time
    g.step(0.05)
    assert.equal(g.time, time)
    assert.ok(g.command(0, { type: 'surrender' }))
  }
  const g = new Game()
  assert.equal(g.command(1, { type: 'surrender' }), null)
  assert.equal(g.snapshot(0).winner, 0)
})

test('AI expands before attacking, crosses the river and eventually defeats idle opposition', () => {
  const g = new Game({ ai: true })
  frames(g, 45)
  assert.ok(g.resources[1].count > 11)
  assert.equal(g.resources[0].count, 11)
  assert.ok(g.units.filter(u => u.team === 1 && u.kind === 'extractor' && u.progress === 1).length > 1)
  frames(g, 205)
  assert.equal(g.winner, 1)
})
