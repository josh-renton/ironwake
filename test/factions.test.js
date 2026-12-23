import test from 'node:test'
import assert from 'node:assert/strict'
import { Game } from '../shared/game.js'
import { MAPS } from '../shared/map.js'
import { DEFS, FACTIONS, TRAIN, roster, maxShield } from '../shared/defs.js'

const frames = (g, seconds) => { for (let i = 0; i < Math.round(seconds * 20); i++) g.step(0.05) }
const find = (g, kind, team = 0) => g.units.find(u => u.kind === kind && u.team === team)
const approx = (a, b, gap = 0.02) => assert.ok(Math.abs(a - b) < gap, a + ' is not close to ' + b)

test('each faction fields its own roster and cannot train the other', () => {
  const g = new Game({ factions: ['array', 'combine'] })
  assert.equal(g.units.filter(u => u.team === 0 && u.kind === 'skiff').length, 3)
  assert.equal(g.units.filter(u => u.team === 1 && u.kind === 'tank').length, 3)
  const produce = (team, kind) => g.command(team, { type: 'produce', ids: [find(g, 'factory', team).id], kind })
  assert.equal(produce(0, 'skiff'), null)
  assert.match(produce(0, 'tank'), /Invalid/)
  assert.match(produce(1, 'skiff'), /Invalid/)
  assert.deepEqual(g.snapshot(1).factions, ['array', 'combine'])
  assert.throws(() => new Game({ factions: ['array', '__proto__'] }), RangeError)
  for (const id of Object.keys(FACTIONS)) {
    assert.equal(roster(id).length, TRAIN.length)
    for (const [i, kind] of roster(id).entries()) assert.equal(DEFS[kind].tier, DEFS[TRAIN[i]].tier, kind)
  }
})

test('shields absorb damage first and recharge after a quiet spell', () => {
  const g = new Game({ factions: ['array', 'combine'] })
  const skiff = find(g, 'skiff'), full = maxShield('array', 'skiff')
  const strike = damage => {
    g.projectiles = [{ id: g.nextId++, kind: 'scout', team: 1, x: skiff.x, z: skiff.z, y: 1, startX: skiff.x, startZ: skiff.z,
      endX: skiff.x, endZ: skiff.z, damage, air: false, elapsed: 0, duration: 0.05 }]
    g.step(0.05)
  }
  assert.equal(skiff.shield, full)
  strike(full + 10)
  assert.equal(skiff.shield, 0)
  approx(skiff.hp, DEFS.skiff.hp - 10)
  frames(g, 5.5)
  assert.equal(skiff.shield, 0)
  frames(g, 11)
  approx(skiff.shield, full)
  approx(skiff.hp, DEFS.skiff.hp - 10)
  assert.equal(find(g, 'tank', 1).shield, 0)
  assert.equal(find(g, 'factory', 0).shield, 0)
})

test('Halden plating softens hits and its salvage pays more', () => {
  const metal = ['combine', 'array'].map(id => {
    const g = new Game({ factions: [id, 'combine'] })
    const commander = find(g, 'commander')
    g.wrecks.push({ id: 9999, kind: 'tank', x: commander.x + 5, z: commander.z, metal: 40, at: 0 })
    g.command(0, { type: 'reclaim', ids: [commander.id], target: 9999 })
    frames(g, 3)
    assert.equal(g.wrecks.length, 0)
    return g.resources[0].metal
  })
  approx(metal[0] - metal[1], 20)
})

test('hovercraft cross water, while tracked units take a bridge', () => {
  for (const mapId of Object.keys(MAPS)) {
    const g = new Game({ mapId, factions: ['array', 'combine'] })
    const { map } = g
    // Choose a wide stretch of water away from every bridge.
    const open = z => {
      const x = map.riverX(z)
      if (map.crossings.some(c => Math.abs(c - z) < 12) || map.shore(x + 4, z) > -2 || map.shore(x - 4, z) > -2) return false
      for (let dx = -20; dx <= 20; dx++) if (map.blocked(x + dx, z, 2, true)) return false
      return !map.blocked(x - 20, z, 2) && !map.blocked(x + 20, z, 2)
    }
    const z = Array.from({ length: map.HEIGHT }, (_, i) => i).find(open)
    assert.ok(z !== undefined, 'no open water on ' + mapId)
    const x = map.riverX(z)
    const skiff = g.add('skiff', 0, x - 20, z, 0), engineer = g.add('engineer', 0, x - 20, z, 0)
    const length = u => {
      let from = u, sum = 0
      for (const p of g.nav.path(u, { x: x + 20, z })) { sum += Math.hypot(p.x - from.x, p.z - from.z); from = p }
      return sum
    }
    approx(length(skiff), 40)
    assert.ok(length(engineer) > 41, mapId + ' ' + length(engineer))
    g.units = [skiff, ...g.units.filter(u => u.kind === 'commander')]
    g.byId = new Map(g.units.map(u => [u.id, u]))
    g.command(0, { type: 'move', ids: [skiff.id], x: x + 20, z })
    frames(g, 6)
    approx(skiff.x, x + 20, 0.5)
  }
})

test('equal spending gives neither faction a lopsided fight', () => {
  // Mixed armies at each tier, scaled to equal metal, meet in open ground.
  const army = { 1: ['tank', 'tank', 'scout'], 2: ['walker', 'tank', 'lancer'], 3: ['colossus', 'walker', 'tank'] }
  const edges = {}
  for (const [tier, mix] of Object.entries(army)) {
    let edge = 0
    for (const flip of [0, 1]) for (const gap of [24, 30, 36]) for (const budget of [1200, 1900]) {
      const factions = flip ? ['array', 'combine'] : ['combine', 'array']
      const g = new Game({ mapId: 'ember', factions })
      const leaders = g.units.filter(u => u.kind === 'commander')
      leaders.forEach((u, i) => Object.assign(u, { x: i ? 390 : 6, z: i ? 60 : 228 }))
      g.units = leaders
      const spent = [0, 0], start = [0, 0]
      for (const team of [0, 1]) for (let i = 0; ; i++) {
        const kind = roster(factions[team])[TRAIN.indexOf(mix[i % mix.length])]
        if (spent[team] + DEFS[kind].metal > budget) break
        spent[team] += DEFS[kind].metal
        g.add(kind, team, 62 + (team ? 1 : -1) * (gap / 2 + 5 * Math.floor(i / 5)), 215 + (i % 5) * 5, 0)
      }
      g.nav.update(g.units)
      g.updateVision()
      for (const team of [0, 1]) {
        const ids = g.units.filter(u => u.team === team && u.kind !== 'commander').map(u => u.id)
        start[team] = spent[team]
        g.command(team, { type: 'attackMove', ids, x: 62, z: 225 })
      }
      frames(g, 60)
      const left = [0, 1].map(team => g.units.filter(u => u.team === team && u.kind !== 'commander')
        .reduce((sum, u) => sum + DEFS[u.kind].metal * u.hp / DEFS[u.kind].hp, 0) / start[team])
      edge += (flip ? -1 : 1) * (left[0] - left[1]) / 12
    }
    edges[tier] = Number(edge.toFixed(2))
  }
  assert.ok(Object.values(edges).every(edge => Math.abs(edge) < 0.25), 'Edge to Halden by tier: ' + JSON.stringify(edges))
})

for (const mapId of ['talus', 'frost', 'ember']) {
  test('Vesper AI wins on ' + mapId, () => {
    const g = new Game({ ai: true, mapId, factions: ['combine', 'array'] })
    for (let i = 0; i < 20 * 900 && g.winner === null; i++) g.step(0.05)
    assert.equal(g.winner, 1)
  })
}
