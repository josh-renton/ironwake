import test from 'node:test'
import assert from 'node:assert/strict'
import { Game } from '../shared/game.js'
import { Encoder, Decoder } from '../shared/wire.js'

const near = (a, b, path = '') => {
  if (typeof a === 'number' && typeof b === 'number') return assert.ok(Math.abs(a - b) <= 0.51, `${path}: ${a} != ${b}`)
  if (a && b && typeof a === 'object') {
    const keys = o => Object.keys(o).filter(k => o[k] !== undefined).sort()
    assert.deepEqual(keys(a), keys(b), path)
    for (const key of keys(a)) near(a[key], b[key], path + '.' + key)
  } else assert.equal(a, b, path)
}

test('changes add up to the full view through a whole battle', () => {
  const g = new Game({ ai: true, factions: ['array', 'combine'] })
  const seats = [0, 1].map(team => ({ team, encoder: new Encoder(), decoder: new Decoder() }))
  const factory = g.units.find(u => u.kind === 'factory' && u.team === 0)
  g.command(0, { type: 'produce', ids: [factory.id], kind: 'engineer' })
  g.command(0, { type: 'rally', ids: [factory.id], x: 60, z: 120 })
  let frames = 0
  for (let i = 0; i < 20 * 400 && g.winner === null; i++) {
    g.step(0.05)
    // Uneven gaps, like those of a slow connection.
    if (i % 7 && g.winner === null) continue
    frames++
    for (const { team, encoder, decoder } of seats) {
      const view = g.snapshot(team)
      const got = decoder.decode(JSON.parse(JSON.stringify(encoder.encode(view))))
      const byId = list => Object.fromEntries(list.map(u => [u.id, u]))
      near({ ...got, units: byId(got.units) }, JSON.parse(JSON.stringify({ ...view, units: byId(view.units) })), 'team ' + team)
    }
  }
  assert.ok(frames > 100 && g.winner !== null)
})

test('an idle army costs almost nothing to update', () => {
  const g = new Game({ mapId: 'sable' })
  for (let i = 0; i < 300; i++) g.add('tank', 0, 200 + i % 20 * 4, 300 + Math.floor(i / 20) * 4, 0)
  const encoder = new Encoder()
  encoder.encode(g.snapshot(0))
  assert.ok(JSON.stringify(encoder.encode(g.snapshot(0))).length < 600)
  assert.ok(JSON.stringify(new Encoder().encode(g.snapshot(0))).length > 10000)
})
