// Lay out the large battlefields. Run after changing an outline in shared/map.js:
//   node scripts/make-maps.mjs
// The results are stored instead of being generated in play, so every browser
// and the server agree on them exactly.
import { writeFileSync } from 'node:fs'
import { defineMap, OUTLINES } from '../shared/map.js'
import { Game } from '../shared/game.js'

const plans = {
  greyfen: { seed: 11, ridges: 46, deposits: 38, rich: 4, groves: 70, trees: 24 },
  sable: { seed: 23, ridges: 74, deposits: 56, rich: 7, groves: 90, trees: 9 },
  crown: { seed: 5, ridges: 120, deposits: 82, rich: 10, groves: 120, trees: 22 },
}
// The first deposits sit at the same distances from every Commander. The very
// first lies under the extractor each side starts with.
const opening = [[-23,3],[20,11],[9,-28],[35,-19],[-42,-34],[-40,38],[17,46]]
const gap = (a, x, z) => Math.hypot(a[0]-x, a[1]-z)
const round = n => Math.round(n)

const result = {}
for (const outline of OUTLINES) {
  const plan = plans[outline.id], { WIDTH: W, HEIGHT: H, spawn, crossings, riverX } = outline
  let state = plan.seed
  const rand = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296)
  const bare = defineMap({ ...outline, deposits: [], rich: [], cliffs: [] })
  // Work on the half that holds the first base. The other half mirrors it.
  const half = (x, z) => x < riverX(z)
  const lane = (x, z, r) => crossings.some(c => Math.abs(z-c) < r+15 && Math.abs(x-riverX(z)) < 75+r) ||
    (outline.causeway && Math.abs(z-H/2) < outline.causeway+r && Math.abs(x-riverX(z)) < 90)
  const deposits = opening.map(([x, z]) => [spawn.x+x, spawn.z+z])
  const cliffs = []

  for (let n = 0, tries = 0; n < plan.ridges && tries < 9000; tries++) {
    let x = rand()*W, z = rand()*H, yaw = rand()*6.28
    const chain = []
    for (let i = 0, length = 3+rand()*7; i < length; i++) {
      const r = round(5+rand()**1.4*9)
      if (!half(x, z) || bare.shore(x, z) < r+7 || lane(x, z, r) || Math.hypot(x-spawn.x, z-spawn.z) < 64+r) break
      if (deposits.some(d => gap(d, x, z) < r+11) || cliffs.some(c => gap(c, x, z) < c[2]+r+13)) break
      chain.push([round(x), round(z), r])
      yaw += (rand()-.5)*1.1
      x += Math.sin(yaw)*r*1.35; z += Math.cos(yaw)*r*1.35
      if (x < 0 || z < 0 || x > W || z > H) break
    }
    if (chain.length < 3) continue
    cliffs.push(...chain); n++
  }

  // Expansions come in small clusters. Rich ones favor the contested middle.
  const rich = []
  const place = (list, count, test) => {
    for (let tries = 0; list.length < count && tries < 60000; tries++) {
      const x = round(rand()*W), z = round(rand()*H)
      if (x < 10 || z < 10 || z > H-10 || !half(x, z) || bare.shore(x, z) < 9 || !test(x, z)) continue
      if (cliffs.some(c => gap(c, x, z) < c[2]+8) || crossings.some(c => Math.abs(z-c) < 14 && Math.abs(x-riverX(z)) < 50)) continue
      const near = [...deposits, ...rich].map(d => gap(d, x, z)).sort((a, b) => a-b)
      if (near[0] < 17 || near[1] < 24 || near[2] < 42 || Math.hypot(x-spawn.x, z-spawn.z) < 56) continue
      if (Math.hypot(W-2*x, H-2*z) < 17) continue
      list.push([x, z])
    }
  }
  if (outline.island) place(rich, Math.ceil(plan.rich*.6), (x, z) => Math.abs(x-riverX(z)) < outline.island(z)-9)
  place(rich, plan.rich, (x, z) => Math.abs(x-riverX(z)) < W*.17)
  place(deposits, plan.deposits, () => true)

  // Roads follow the routes that units really take between base and bridges.
  const game = new Game({ mapId: outline.id })
  const map = defineMap({ ...outline, deposits, rich, cliffs })
  game.map = map
  const nav = new game.nav.constructor(map)
  nav.update([])
  const walker = { kind: 'colossus', team: 0, ...spawn }
  // Forget earlier journeys, so that every route leads all the way.
  const route = to => { nav.update([]); return nav.path(walker, to) }
  const point = p => [round(p.x), round(p.z)]
  const tracks = map.spans.concat(outline.causeway ? [{ z: H/2, left: riverX(H/2)-30, right: riverX(H/2)+30 }] : [])
    .filter(s => s.left < W/2+20).map(s => [point(spawn), ...route({ x: s.left-4, z: s.z }).map(point), [round(s.right+8), round(s.z)]])

  const reach = [...deposits, ...rich].filter(([x, z]) => {
    const end = route({ x, z }).at(-1)
    return Math.hypot(end.x-x, end.z-z) > 3
  })
  if (reach.length) throw new Error(outline.id + ' has deposits that cannot be reached: ' + JSON.stringify(reach))

  const groves = []
  while (groves.length < plan.groves) {
    // Most woods gather at the foot of a ridge.
    const near = cliffs[Math.floor(rand()*cliffs.length)], wild = rand() < .3
    const x = round(wild ? rand()*W : near[0]+(rand()-.5)*34), z = round(wild ? rand()*H : near[1]+(rand()-.5)*34)
    if (x < 0 || z < 0 || z > H || !half(x, z) || Math.hypot(x-spawn.x, z-spawn.z) < 48) continue
    groves.push([x, z, round(7+rand()*8), round(6+rand()*8), round(plan.trees*(.6+rand()*.8))])
  }
  result[outline.id] = { deposits, rich, cliffs, tracks, groves }
  console.log(outline.name, W+'x'+H, cliffs.length*2, 'cliffs', deposits.length*2, 'deposits', rich.length*2, 'rich', tracks.length, 'roads')
}

const rows = list => '[\n' + list.map(item => '      ' + JSON.stringify(item) + ',').join('\n') + '\n    ]'
writeFileSync(new URL('../shared/frontier.js', import.meta.url), '// Written by scripts/make-maps.mjs. Edit the outlines or plans there instead.\nexport const FRONTIER = {\n' +
  Object.entries(result).map(([id, parts]) => '  ' + id + ': {\n' + Object.entries(parts).map(([k, list]) =>
    '    ' + k + ': ' + (k === 'tracks' ? rows(list) : JSON.stringify(list)) + ',').join('\n') + '\n  },').join('\n') + '\n}\n')
