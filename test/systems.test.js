import test from 'node:test'
import assert from 'node:assert/strict'
import { Game } from '../shared/game.js'
import { DEFS, TECH, BUILD, TRAIN } from '../shared/defs.js'
import { MAPS } from '../shared/map.js'

const frames = (g, seconds) => { for (let i = 0; i < Math.round(seconds * 20); i++) g.step(0.05) }
const find = (g, kind, team = 0) => g.units.find(u => u.kind === kind && u.team === team)
const approx = (a, b, gap = 0.02) => assert.ok(Math.abs(a - b) < gap, a + ' is not close to ' + b)
const rich = g => Object.assign(g.resources[0], { metal: 1500, energy: 3000 })
const near = (g, kind, dx, dz, team = 0) => {
  const { x, z } = g.map.spawns[team]
  const u = g.add(kind, team, x + dx, z + dz, 0)
  g.nav.update(g.units)
  g.updateVision()
  return u
}

test('research needs a lab, charges its cost and unlocks designs in order', () => {
  const g = new Game()
  const factory = find(g, 'factory')
  const produce = kind => g.command(0, { type: 'produce', ids: [factory.id], kind })
  assert.match(g.command(0, { type: 'research' }), /lab/)
  assert.match(produce('walker'), /Mechanization/)
  const lab = near(g, 'lab', 1, 14)
  rich(g)
  assert.equal(g.command(0, { type: 'research' }), null)
  assert.match(g.command(0, { type: 'research' }), /already/)
  const before = g.resources[0].metal
  frames(g, 12)
  approx(g.tech[0].progress, 0.5)
  approx(g.resources[0].metal, before + 12 * 9 - TECH[2].metal / 2, 1)
  // Losing the only lab pauses the project without discarding it.
  lab.hp = 0
  frames(g, 3)
  approx(g.tech[0].progress, 0.5)
  for (const dx of [1, 10, 19]) near(g, 'lab', dx, 14)
  frames(g, 6.5)
  assert.equal(g.tech[0].tier, 2)
  assert.equal(g.tech[1].tier, 1)
  assert.equal(produce('walker'), null)
  assert.match(produce('colossus'), /Fusion/)
})

test('an opponent cannot see research, and cancelling resets it', () => {
  const g = new Game()
  near(g, 'lab', 1, 14)
  rich(g)
  g.command(0, { type: 'research' })
  frames(g, 4)
  assert.equal(g.snapshot(0).tech.researching, true)
  assert.deepEqual(g.snapshot(1).tech, { tier: 1, researching: false, progress: 0, labs: 0 })
  assert.equal(g.command(0, { type: 'cancelResearch' }), null)
  assert.equal(g.tech[0].progress, 0)
})

test('converters use surplus power only and obey their switch', () => {
  const g = new Game()
  const converter = near(g, 'converter', 1, 14)
  frames(g, 0.1)
  assert.equal(g.resources[0].converters, 0)
  near(g, 'fusion', 12, 16)
  frames(g, 0.1)
  assert.equal(converter.metalRate, DEFS.converter.conversionYield)
  assert.equal(g.command(0, { type: 'toggle', ids: [converter.id] }), null)
  frames(g, 0.1)
  assert.equal(converter.metalRate, 0)
  assert.ok(g.command(1, { type: 'toggle', ids: [converter.id] }))
})

test('depots raise storage and spill the excess when destroyed', () => {
  const g = new Game()
  const depot = near(g, 'depot', 1, 14)
  assert.equal(g.resources[0].metalCap, 2500)
  g.resources[0].metal = 2400
  depot.hp = 0
  g.step(0.05)
  assert.equal(g.resources[0].metalCap, 1500)
  assert.equal(g.resources[0].metal, 1500)
})

test('kills promote units, and ranks strengthen their shots', () => {
  const g = new Game()
  const tank = find(g, 'tank')
  const target = g.add('scout', 1, tank.x + 8, tank.z, 0)
  Object.assign(tank, { xp: 200 })
  g.updateVision()
  frames(g, 8)
  assert.ok(!g.byId.has(target.id))
  assert.ok(g.units.some(u => u.team === 0 && u.kills === 1))
  tank.rank = 3
  tank.cooldown = 0
  g.projectiles = []
  g.fire(tank, find(g, 'commander', 1))
  approx(g.projectiles[0].damage, DEFS.tank.damage * 1.24)
  approx(tank.cooldown, DEFS.tank.reload * 0.85)
})

test('weapon roles respect air, ground and armor', () => {
  const g = new Game()
  const at = (kind, team, dx) => g.add(kind, team, 60 + dx, 112, 0)
  const flak = at('flak', 0, 0), lancer = at('lancer', 0, 0), bomber = at('bomber', 1, 9), walker = at('walker', 1, 11)
  assert.equal(g.inRange(flak, bomber), true)
  assert.equal(g.inRange(flak, walker), false)
  assert.equal(g.inRange(lancer, bomber), false)
  g.units = [lancer, walker]
  g.updateVision()
  g.fire(lancer, walker)
  g.advanceShells(1)
  approx(walker.hp, DEFS.walker.hp - DEFS.lancer.damage * 2 * 0.85)
})

for (const map of Object.values(MAPS)) {
  test(map.name + ' is symmetric, buildable and connected', () => {
    const g = new Game({ mapId: map.id })
    for (const p of map.deposits) {
      assert.equal(map.blocked(p.x, p.z, DEFS.extractor.radius), false, 'deposit ' + p.x + ',' + p.z)
      assert.ok(map.deposits.some(q => q.x === map.WIDTH - p.x && q.z === map.HEIGHT - p.z && !q.rich === !p.rich))
    }
    for (const u of g.units) {
      assert.equal(map.blocked(u.x, u.z, DEFS[u.kind].radius), false, u.kind)
      if (u.kind === 'extractor') assert.ok(map.deposits.some(p => Math.hypot(p.x - u.x, p.z - u.z) < 0.5), 'extractor off its deposit')
    }
    // The widest ground unit must be able to reach the opposing base and
    // the edge of every deposit from its own base.
    const unit = near(g, 'colossus', 8, 8)
    for (const goal of [...map.deposits, map.spawns[1]]) {
      // Travel like a unit does, which plans the last stretch on arrival.
      let route = g.nav.path(unit, goal)
      for (let i = 0; route.partial && i < 6; i++) route = g.nav.path({ ...unit, ...route.at(-1) }, goal)
      const end = route.at(-1)
      assert.ok(Math.hypot(end.x - goal.x, end.z - goal.z) < 12, 'unreachable ' + goal.x + ',' + goal.z)
    }
  })

  test('AI techs up and wins on ' + map.name, () => {
    const g = new Game({ ai: true, mapId: map.id })
    let ticks = 0
    while (g.winner === null && ticks++ < 20 * 900) g.step(0.05)
    assert.equal(g.winner, 1, 'no result after ' + Math.round(g.time) + 's')
    assert.ok(g.tech[1].tier > 1)
  })
}

test('every design is listed, described and priced', () => {
  for (const kind of [...BUILD, ...TRAIN]) {
    const d = DEFS[kind]
    assert.ok(d.metal > 0 && d.energy > 0 && d.time > 0 && d.description, kind)
    assert.ok(d.tier === 1 || TECH[d.tier], kind)
  }
})

test('a huge order on the largest map is spread out, fair and still arrives', () => {
  const g = new Game({ mapId: 'crown' })
  const { spawns } = g.map
  const armies = [0, 1].map(team => {
    const list = []
    for (let r = 10; list.length < 60; r += 4) for (let a = 0; a < 6.28 && list.length < 60; a += 4 / r) {
      const p = { x: spawns[team].x + Math.sin(a) * r, z: spawns[team].z + Math.cos(a) * r }
      if (g.nav.clear(p, 2)) list.push(g.add('scout', team, p.x, p.z, 0))
    }
    return list
  })
  // Meet at opposite ends of the island so the armies never fight.
  const goals = [{ x: 500, z: 250 }, { x: 688, z: 614 }]
  const origins = armies.map(list => list.map(u => ({ x: u.x, z: u.z })))
  armies.forEach((list, team) => g.command(team, { type: 'move', ids: list.map(u => u.id), ...goals[team] }))
  for (let i = 0; i < 40; i++) {
    g.step(0.05)
    // Each side starts a step with the same allowance and can't overdraw it.
    assert.ok(g.nav.budget.every(left => left >= 0 && left <= 750), 'search budget ' + g.nav.budget)
  }
  armies.forEach((list, team) => {
    const waiting = list.filter((u, i) => Math.hypot(u.x - origins[team][i].x, u.z - origins[team][i].z) < 1).length
    assert.equal(waiting, 0, waiting + ' units still waiting after two seconds')
  })
  frames(g, 100)
  armies.forEach((list, team) => {
    const there = list.filter(u => Math.hypot(u.x - goals[team].x, u.z - goals[team].z) < 40).length
    assert.ok(there > 54, there + ' of 60 arrived')
  })
})

test('two armies at the unit limit fight without slowing the match', () => {
  const g = new Game({ mapId: 'sable', cap: 300 })
  const { WIDTH, HEIGHT } = g.map
  for (const team of [0, 1]) {
    const c = { x: WIDTH / 2 + (team ? 45 : -45), z: HEIGHT / 2 }
    let left = 280
    for (let r = 2; left; r += 4) for (let a = 0; a < 6.28 && left; a += 4 / r) {
      const p = { x: c.x + Math.sin(a) * r, z: c.z + Math.cos(a) * r }
      if (g.nav.clear(p, 2)) { g.add('tank', team, p.x, p.z, 0); left-- }
    }
    const ids = g.units.filter(u => u.team === team && u.kind === 'tank').map(u => u.id)
    assert.equal(g.command(team, { type: 'attackMove', ids, x: WIDTH / 2, z: HEIGHT / 2 }), null)
  }
  const before = g.units.length
  const ticks = Array.from({ length: 160 }, () => {
    const start = performance.now()
    g.step(0.05)
    return performance.now() - start
  }).sort((a, b) => a - b)
  assert.ok(g.units.length < before, 'nobody was destroyed')
  // Usually about 2 ms. The wide margin allows for slow test machines.
  assert.ok(ticks[80] < 25, 'median step took ' + ticks[80].toFixed(1) + ' ms')
})

test('the unit limit applies to production', () => {
  const g = new Game({ cap: 12 })
  const factory = g.units.find(u => u.kind === 'factory' && u.team === 0)
  for (let i = 0; i < 3; i++) g.command(0, { type: 'produce', ids: [factory.id], kind: 'scout' })
  frames(g, 60)
  assert.equal(g.units.filter(u => u.team === 0).length, 12)
})

test('long route searches are spread over several steps', () => {
  const g = new Game({ mapId: 'crown' })
  const { spawns } = g.map
  const tank = g.units.find(u => u.kind === 'tank' && u.team === 0)
  const budgets = []
  const explore = g.nav.explore.bind(g.nav)
  g.nav.explore = (job, search, team) => {
    const before = g.nav.budget[team], done = explore(job, search, team)
    budgets.push(before - g.nav.budget[team])
    return done
  }
  g.command(0, { type: 'move', ids: [tank.id], x: spawns[1].x - 40, z: spawns[1].z + 20 })
  let steps = 0
  while (!tank.route && steps < 60) { g.step(0.05); steps++ }
  assert.ok(steps > 1 && steps < 60, steps + ' steps to find a route')
  assert.ok(Math.max(...budgets) <= 750, 'one step searched too far')

  // A unit lost in the middle of a search must not block the others.
  const [first, second] = g.units.filter(u => u.kind === 'tank' && u.team === 0)
  g.command(0, { type: 'move', ids: [first.id], x: spawns[1].x, z: spawns[1].z + 60 })
  g.step(0.05)
  first.hp = 0
  g.command(0, { type: 'move', ids: [second.id], x: spawns[1].x - 60, z: spawns[1].z })
  frames(g, 2)
  assert.ok(second.route, 'the search was never handed on')
})

test('a large army shares one search and arrives at its own places', () => {
  const g = new Game({ mapId: 'crown' })
  const { spawns } = g.map
  const list = []
  for (let r = 10; list.length < 200; r += 4) for (let a = 0; a < 6.28 && list.length < 200; a += 4 / r) {
    const p = { x: spawns[0].x + Math.sin(a) * r, z: spawns[0].z + Math.cos(a) * r }
    if (g.nav.clear(p, 2)) list.push(g.add('scout', 0, p.x, p.z, 0))
  }
  g.command(0, { type: 'move', ids: list.map(u => u.id), x: 500, z: 250 })
  const places = list.map(u => ({ ...u.orders[0] }))
  frames(g, 2)
  const waiting = list.filter(u => !u.route).length
  assert.ok(waiting < 5, waiting + ' units still waiting')
  // Late arrivals may nudge parked units, so check each one as it stops.
  let settled = 0
  const moving = new Map(list.map((u, i) => [u, places[i]]))
  for (let i = 0; i < 20 * 98; i++) {
    g.step(0.05)
    for (const [u, place] of moving) {
      if (u.orders.length) continue
      moving.delete(u)
      if (Math.hypot(u.x - place.x, u.z - place.z) < 1) settled++
    }
  }
  assert.ok(settled > 190, settled + ' of 200 settled')
})

test('units far apart get timely routes from a single move order', () => {
  const g = new Game({ mapId: 'crown' })
  const western = find(g, 'tank')
  const eastern = g.add('tank', 0, 970, 705, 0)
  const tanks = [western, eastern]
  const starts = tanks.map(u => ({ x: u.x, z: u.z }))
  assert.equal(g.command(0, { type: 'move', ids: tanks.map(u => u.id), x: 560, z: 410 }), null)
  frames(g, 0.5)
  for (const [i, tank] of tanks.entries()) {
    assert.ok(tank.route && Math.hypot(tank.x - starts[i].x, tank.z - starts[i].z) > 1)
  }
})

test('a shared route adapts to followers starting behind the first tank', () => {
  for (const [x, z] of [[49, 782], [33, 749], [27, 713]]) {
    const g = new Game({ mapId: 'crown' })
    const leader = find(g, 'tank')
    const follower = g.add('tank', 0, x, z, 0)
    assert.equal(g.command(0, { type: 'move', ids: [leader.id, follower.id], x: 1016, z: 172 }), null)
    frames(g, 1.5)
    assert.ok(Math.hypot(follower.x - x, follower.z - z) > 0.5, 'waiting at ' + x + ',' + z)
  }
})

test('navigation allocates search pages on demand and releases unused pages', () => {
  const g = new Game({ mapId: 'crown' })
  const pages = () => g.nav.workspaces.reduce((total, search) => total + search.pages.filter(Boolean).length, 0)
  assert.equal(pages(), 0)
  const tank = g.units.find(u => u.kind === 'tank' && u.team === 0)
  assert.equal(g.command(0, { type: 'move', ids: [tank.id], x: 560, z: 410 }), null)
  frames(g, 0.5)
  assert.ok(tank.route && pages() > 0)
  assert.equal(g.command(0, { type: 'stop', ids: [tank.id] }), null)
  frames(g, 4)
  assert.equal(pages(), 0)
})

test('a group sent onto a cliff gets places on open ground around it', () => {
  const g = new Game({ mapId: 'ember' })
  const cliff = g.map.cliffs.find(p => p.x > 40 && p.x < 150 && p.z > 60 && p.z < 230)
  const list = Array.from({ length: 16 }, (_, i) => near(g, 'tank', 8 + i % 4 * 5, 12 + Math.floor(i / 4) * 5))
  assert.equal(g.command(0, { type: 'move', ids: list.map(u => u.id), x: cliff.x, z: cliff.z }), null)
  const places = list.map(u => u.orders[0])
  for (const p of places) assert.ok(!g.map.blocked(p.x, p.z, DEFS.tank.radius), 'place on a cliff')
  assert.equal(new Set(places.map(p => p.x + ',' + p.z)).size, 16, 'two units share a place')
})

test('simultaneous factory completions share the final population slot', () => {
  const g = new Game({ cap: 13 })
  const first = find(g, 'factory')
  const second = near(g, 'factory', -20, -55)
  const count = () => g.units.filter(u => u.team === 0).length
  assert.equal(count(), 12)
  assert.equal(g.command(0, { type: 'produce', ids: [first.id, second.id], kind: 'engineer' }), null)

  frames(g, DEFS.engineer.time)
  assert.equal(count(), 13)
  assert.equal(g.resources[0].count, 13)
  assert.deepEqual(first.queue, [])
  assert.deepEqual(second.queue, ['engineer'])

  find(g, 'engineer').hp = 0
  frames(g, 0.15)
  assert.equal(count(), 13)
  assert.equal(g.resources[0].count, 13)
  assert.deepEqual(second.queue, [])
})

test('a factory with no exit leaves the last slot for another factory', () => {
  const g = new Game({ mapId: 'crown', cap: 22 })
  const blocked = g.add('factory', 0, 60, 665, 0)
  const clear = g.add('factory', 0, 170, 715, 0)
  const ring = []
  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4 + Math.PI / 16
    ring.push(g.add('lab', 0, blocked.x + 11.7 * Math.sin(angle), blocked.z + 11.7 * Math.cos(angle), 0))
  }
  g.nav.update(g.units)
  assert.equal(g.exit(blocked, DEFS.engineer, 0), null)
  assert.equal(g.command(0, { type: 'produce', ids: [blocked.id, clear.id], kind: 'engineer' }), null)
  frames(g, DEFS.engineer.time + 1)
  assert.equal(g.resources[0].count, 22)
  assert.deepEqual(clear.queue, [])
  assert.deepEqual(blocked.queue, ['engineer'])

  // A free slot alone cannot release the blocked unit or charge for it twice.
  find(g, 'engineer').hp = 0
  frames(g, 0.2)
  assert.equal(g.resources[0].count, 21)
  assert.equal(g.resources[0].metalDemand, 0)
  assert.equal(g.resources[0].energyDemand, 0)
  ring[0].hp = 0
  frames(g, 0.2)
  assert.deepEqual(blocked.queue, [])
  assert.equal(g.resources[0].count, 21)
})
