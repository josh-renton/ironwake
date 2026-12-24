import { BUILD, DEFS, TECH, RANKS, FACTIONS, DIFFICULTIES, SHIELD_DELAY, isFaction, swap, roster, maxShield, canBuild, researchSpeed } from './defs.js'
import { MAPS } from './map.js'

const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
const direction = (a, b) => Math.atan2(b.x - a.x, b.z - a.z)
const clamp = (x, min, max) => Math.min(max, Math.max(min, x))
const position = ({ x, z }) => ({ x, z })
const coords = (map, x, z) => Number.isFinite(x) && Number.isFinite(z) && x >= 0 && z >= 0 && x <= map.WIDTH && z <= map.HEIGHT
const canHit = (u, target) => {
  const weapon = DEFS[u.kind]
  return weapon.damage > 0 && !(DEFS[target.kind].air ? weapon.groundOnly : weapon.airOnly)
}
const MAX_QUEUE = 24
const pointOrders = ['move', 'patrol', 'attackMove', 'build', 'rally']
const targetOrders = ['attack', 'repair', 'reclaim']
const commands = [...pointOrders, ...targetOrders, 'produce', 'cancel', 'stop', 'toggle', 'selfDefense']
const opening = [
  ['commander', 0, 0, 0.68], ['factory', -15, -9, 0], ['generator', -1, -15, 0],
  ['extractor', -23, 3, 0], ['turret', 16, -12, 2.1], ['radar', -26, -14, 0],
  ['tank', 12, 1, 2], ['tank', 18, -2, 2.23], ['tank', 13, 6, 1.83],
  ['scout', -7, 8, 1.63], ['scout', -12, 6, 1.36],
]

// Ground routes use a clearance grid shared by all mobile ground classes. A
// straight segment bypasses the grid in clear terrain, preserving fine orders.
const TILE = 2
const clearance = DEFS.colossus.radius + 0.1
const terrainMaps = new WeakMap()

function gridFor(map) {
  if (terrainMaps.has(map)) return terrainMaps.get(map)
  const COLS = Math.floor(map.WIDTH / TILE)
  const ROWS = Math.floor(map.HEIGHT / TILE)
  const CELLS = COLS * ROWS
  const cells = Array.from({ length: CELLS }, (_, i) => ({
    x: (i % COLS + 0.5) * TILE, z: (Math.floor(i / COLS) + 0.5) * TILE,
  }))
  const terrain = Uint8Array.from(cells, p => +map.blocked(p.x, p.z, clearance))
  const water = Uint8Array.from(cells, p => +map.blocked(p.x, p.z, clearance, true))
  const result = { COLS, ROWS, CELLS, cells, terrain, water }
  terrainMaps.set(map, result)
  return result
}

// Open cells of the route search, cheapest first.
class Heap {
  size = 0
  items = []
  ranks = []

  clear() { this.size = 0 }

  reprioritize(rank) {
    // Inserting into the rebuilt prefix leaves the unread suffix untouched.
    const length = this.size
    this.clear()
    for (let i = 0; i < length; i++) {
      const item = this.items[i]
      this.push(item, rank(item))
    }
  }

  push(item, rank) {
    const { items, ranks } = this
    let i = this.size++
    while (i) {
      const up = (i - 1) >> 1
      if (ranks[up] <= rank) break
      items[i] = items[up]
      ranks[i] = ranks[up]
      i = up
    }
    items[i] = item
    ranks[i] = rank
  }

  pop() {
    const { items, ranks } = this
    const top = items[0], item = items[--this.size], rank = ranks[this.size]
    let i = 0
    while (true) {
      let next = 2 * i + 1
      if (next >= this.size) break
      if (next + 1 < this.size && ranks[next + 1] < ranks[next]) next++
      if (ranks[next] >= rank) break
      items[i] = items[next]
      ranks[i] = ranks[next]
      i = next
    }
    items[i] = item
    ranks[i] = rank
    return top
  }
}

// Compute every grid ahead of time, so opening a room never stalls the others.
// Then rehearse a long march, because code runs slowly the first few times and
// a small server would otherwise freeze on the first big order of the day.
let prepared = false
export function prepareMaps() {
  if (prepared) return
  prepared = true
  for (const map of Object.values(MAPS)) gridFor(map)
  const game = new Game({ mapId: 'crown', factions: ['combine', 'array'] })
  const { spawns } = game.map
  for (const [dx, dz] of [[0, 0], [-60, 40], [40, 60]]) {
    for (const team of [0, 1]) {
      const ids = game.units.filter(u => u.team === team).map(u => u.id), to = spawns[1 - team]
      game.command(team, { type: 'attackMove', ids, x: to.x + dx * (team ? 1 : -1), z: to.z + dz * (team ? 1 : -1) })
    }
    for (let i = 0; i < 40; i++) game.step(0.05)
  }
}

const BLOCK = 16
// Cells each side may search per simulation step. Longer searches carry on in
// the next step, so a march across a huge map never stalls the match.
const SEARCH = 750
// Completed routes live on units. Keep search state only while other units
// are still asking for it, including followers that start a few ticks later.
const SEARCH_IDLE_TICKS = 60
// Lean towards the goal. Routes come out a little longer, but far quicker.
const HASTE = 1.25
const PAGE_SIZE = 256
// A cell is unvisited (0) or points to one of nine positions around it.
// Settled cells retain that direction so later units can read the route.
const SETTLED = 16
const PARENT_MASK = 15
const ROOT = 5

class RouteSearch {
  pages = []
  heap = new Heap()
  job = null

  page(index) {
    return this.pages[index] ??= {
      state: new Uint8Array(PAGE_SIZE), cost: new Float32Array(PAGE_SIZE),
    }
  }

  clear() {
    this.pages = []
    this.heap.clear()
    this.heap.items.length = 0
    this.heap.ranks.length = 0
    this.job = null
  }

  start(cell) {
    this.clear()
    if (cell < 0) return
    this.page(Math.floor(cell / PAGE_SIZE)).state[cell % PAGE_SIZE] = ROOT
    this.heap.push(cell, 0)
  }

  settled(cell) {
    return this.pages[Math.floor(cell / PAGE_SIZE)]?.state[cell % PAGE_SIZE] >= SETTLED
  }

  parent(cell, columns) {
    const state = this.pages[Math.floor(cell / PAGE_SIZE)].state[cell % PAGE_SIZE]
    const parent = (state & PARENT_MASK) - 1
    return cell + (Math.floor(parent / 3) - 1) * columns + parent % 3 - 1
  }
}

class Navigation {
  constructor(map) {
    this.map = map
    this.field = gridFor(map)
    this.obstacles = []
    this.version = 0
    // Each side has its own search, so neither can hold up the other.
    this.searches = [new RouteSearch(), new RouteSearch()]
    // The latest destinations of each side, searched backwards so that any
    // number of units can read their own way there from the same result.
    this.trees = [[new RouteSearch(), new RouteSearch()], [new RouteSearch(), new RouteSearch()]]
    this.workspaces = [...this.searches, ...this.trees.flat()]
    this.tick = 0
    this.recent = []
    this.blocks = new Map()
    this.budget = [Infinity, Infinity]
  }

  update(units) {
    const { COLS, ROWS, cells, terrain, water } = this.field
    this.version++
    for (const search of this.workspaces) search.clear()
    this.diagonals = [new Map(), new Map()]
    this.obstacles = units.filter(u => !DEFS[u.kind].speed)
    this.recent = []
    this.blocks = new Map()
    // Wheels and tracks use the first grid, hovercraft the second.
    this.grids = [terrain.slice(), water.slice()]
    for (const u of this.obstacles) {
      const r = DEFS[u.kind].radius + clearance
      const span = DEFS[u.kind].radius + 3
      for (let z = Math.floor((u.z - span) / BLOCK); z * BLOCK <= u.z + span; z++) {
        for (let x = Math.floor((u.x - span) / BLOCK); x * BLOCK <= u.x + span; x++) {
          const key = z * 1000 + x
          if (this.blocks.has(key)) this.blocks.get(key).push(u)
          else this.blocks.set(key, [u])
        }
      }
      for (let z = Math.max(0, Math.floor((u.z - r) / TILE)); z < ROWS && z * TILE <= u.z + r; z++) {
        for (let x = Math.max(0, Math.floor((u.x - r) / TILE)); x < COLS && x * TILE <= u.x + r; x++) {
          const i = z * COLS + x
          if (distance(cells[i], u) <= r) this.grids[0][i] = this.grids[1][i] = 1
        }
      }
    }
  }

  startStep() {
    this.budget[0] = this.budget[1] = SEARCH
    this.tick++
    for (const search of this.workspaces) {
      if (search.job && this.tick - search.job.tick > SEARCH_IDLE_TICKS) search.clear()
    }
  }

  clear(p, radius, hover = false) {
    return !this.map.blocked(p.x, p.z, radius, hover) && !this.blocks.get(Math.floor(p.z / BLOCK) * 1000 + Math.floor(p.x / BLOCK))?.some(b =>
      (p.x - b.x) ** 2 + (p.z - b.z) ** 2 < (DEFS[b.kind].radius + radius) ** 2)
  }

  line(a, b, radius, margin = 0.16, hover = false) {
    // With a margin to spare, wider steps can't miss anything solid.
    const steps = Math.ceil(distance(a, b) * (margin ? 1.25 : 2.5))
    for (let i = 1; i <= steps; i++) {
      const q = i / steps
      if (!this.clear({ x: a.x + (b.x - a.x) * q, z: a.z + (b.z - a.z) * q }, radius + margin, hover)) return false
    }
    return true
  }

  // The closest open cell to a point, searching outwards ring by ring.
  nearest(goal, grid) {
    const { COLS, ROWS, cells } = this.field
    const cx = clamp(Math.floor(goal.x / TILE), 0, COLS - 1), cz = clamp(Math.floor(goal.z / TILE), 0, ROWS - 1)
    for (let ring = 0; ring < 12; ring++) {
      let best = null, gap = Infinity
      for (let z = Math.max(0, cz - ring); z <= Math.min(ROWS - 1, cz + ring); z++) {
        const edge = Math.abs(z - cz) === ring
        for (let x = cx - ring; x <= cx + ring; x += edge || !ring ? 1 : 2 * ring) {
          if (x < 0 || x >= COLS || grid[z * COLS + x]) continue
          const cell = cells[z * COLS + x], d = distance(cell, goal)
          if (d < gap) {
            gap = d
            best = cell
          }
        }
      }
      if (best) return best
    }
    return goal
  }

  // Units ordered together can follow one route, joining and leaving it freely.
  // They may join at a later turn, or beside the spot where the leader stood.
  follow(u, goal, radius, hover) {
    for (const r of this.recent) {
      if (r.hover !== hover || r.radius < radius || distance(r.from, u) > 60 || distance(r.goal, goal) > 60) continue
      if (!this.line(r.points.at(-2), goal, radius, undefined, hover)) continue
      const last = r.points.length - 1
      for (let i = Math.min(2, last - 1); i >= 0; i--) {
        if (this.line(u, r.points[i], radius, undefined, hover)) return [...r.points.slice(i, last), goal]
      }
      if (this.line(u, r.from, radius, undefined, hover)) return [r.from, ...r.points.slice(0, last), goal]
    }
    return null
  }

  path(u, goal) {
    const { radius, air, hover } = DEFS[u.kind]
    if (air || this.line(u, goal, radius, undefined, hover)) return [goal]
    const team = u.team ?? 0
    if (this.budget[team] <= 0) return null
    const entry = this.entry(u)
    const tree = this.tree(u, goal, entry, team)
    if (tree) {
      const { job: plan } = tree
      plan.target = entry
      plan.tick = this.tick
      if (!tree.settled(entry) && !this.explore(plan, tree, team)) return null
      if (tree.settled(entry)) return this.budget[team] > 0 ? this.descend(u, goal, tree, team) : null
    }
    // Nothing leads there, so get as close as possible instead.
    const shared = this.follow(u, goal, radius, hover)
    if (shared) return shared
    // One search at a time. The rest of a large order waits its turn, unless
    // the unit being served has died or no longer needs its route.
    const search = this.searches[team]
    let { job } = search
    if (job && (this.tick - job.tick > 1 || job.unit === u && distance(job.goal, goal) > 8)) job = null
    if (job ? job.unit !== u : this.budget[team] <= 0) return null
    job ??= search.job = this.begin(u, goal, entry, search)
    job.tick = this.tick
    if (!this.explore(job, search, team)) return null
    const points = this.trace(u, goal, job, search)
    search.clear()
    return points
  }

  // Find the search that serves this journey, or start one in a free place.
  tree(u, goal, entry, team) {
    const { hover } = DEFS[u.kind], trees = this.trees[team]
    // Units on a long trip may share a destination near their own. The last
    // stretch always leads to the exact spot.
    const trip = distance(u, goal), reach = trip > 80 ? Math.min(100, trip / 2) : 0.5
    const matching = trees.filter(t => t.job?.hover === hover && distance(t.job.goal, goal) <= reach)
    const match = matching.find(t => t.settled(entry)) ?? matching[0]
    if (match) return match
    const free = trees.find(t => !t.job) ??
      trees.filter(t => t.job.settled || this.tick - t.job.tick > 1).sort((a, b) => a.job.tick - b.job.tick)[0]
    if (!free) return null
    const { cells } = this.field
    const nearest = this.nearest(goal, this.grids[+hover])
    const root = nearest === goal ? -1 : this.cellAt(nearest)
    free.start(root)
    free.job = {
      goal: position(goal), aim: cells[entry], hover, root,
      turns: new Map(), tree: true, best: Infinity,
    }
    return free
  }

  // Follow a tree towards its root, joining the straightened route of an
  // earlier unit at the first turn they have in common.
  descend(u, goal, search, team) {
    const { job } = search, { radius, hover } = DEFS[u.kind], { cells, COLS } = this.field
    const path = [], ids = []
    let rest = null
    for (let i = job.target; ; i = search.parent(i, COLS)) {
      path.push(cells[i])
      ids.push(i)
      const known = job.turns.get(i)
      if (known && known.radius >= radius) rest = known.points
      if (rest || i === job.root) break
    }
    const picked = this.straighten(u, path, radius, hover)
    const turns = [...picked.map(i => path[i]), ...(rest ?? [])]
    picked.forEach((i, n) => job.turns.set(ids[i], { radius, points: turns.slice(n + 1) }))
    this.budget[team] = Math.max(0, this.budget[team] - path.length)
    // Leave the shared route as soon as this unit's own spot is in sight.
    while (turns.length > 1 && this.line(turns.at(-2), goal, radius, undefined, hover)) turns.pop()
    if (this.line(turns.at(-1), goal, radius, undefined, hover)) turns.push(goal)
    else turns.partial = distance(job.goal, goal) > 0.5
    return turns
  }

  // The cell where a unit joins the grid.
  entry(u) {
    const { radius, hover } = DEFS[u.kind]
    const grid = this.grids[+hover], { COLS, cells } = this.field
    const origin = this.cellAt(u)
    let start = origin
    // A small vehicle may hug a cliff more closely than the common grid.
    // Find a reachable entry point instead of stranding it off the grid.
    if (grid[origin]) {
      let nearest = Infinity
      for (let dz = -3; dz <= 3; dz++) {
        for (let dx = -3; dx <= 3; dx++) {
          const i = origin + dz * COLS + dx
          if (!cells[i] || grid[i]) continue
          const gap = distance(u, cells[i])
          if (gap < nearest && this.line(u, cells[i], radius, 0, hover)) {
            nearest = gap
            start = i
          }
        }
      }
    }
    return start
  }

  cellAt(p) {
    const { COLS, ROWS } = this.field
    const col = clamp(Math.floor(p.x / TILE), 0, COLS - 1)
    const row = clamp(Math.floor(p.z / TILE), 0, ROWS - 1)
    return row * COLS + col
  }

  begin(u, goal, start, search) {
    const { hover } = DEFS[u.kind]
    // Aim for open ground beside a cliff or building instead of its center.
    const aim = this.nearest(goal, this.grids[+hover])
    search.start(start)
    return { unit: u, from: position(u), goal: position(goal), hover, origin: this.cellAt(u), start, aim, end: start, best: Infinity }
  }

  // Returns true once the route is settled, or false when the budget runs out.
  explore(job, search, team) {
    const { heap } = search, { hover } = job
    const grid = this.grids[+hover], diagonals = this.diagonals[+hover]
    const { COLS, CELLS, cells } = this.field
    const gap = i => {
      const dx = Math.abs(cells[i].x - job.aim.x) / TILE, dz = Math.abs(cells[i].z - job.aim.z) / TILE
      return Math.max(dx, dz) + 0.414 * Math.min(dx, dz)
    }
    // Aim the remaining search at the next waiting unit. Keep the routes
    // already found and reorder the frontier at most once per step.
    if (job.tree && job.aim !== cells[job.target] && job.aimTick !== this.tick) {
      job.aim = cells[job.target]
      job.aimTick = this.tick
      heap.reprioritize(i => search.page(Math.floor(i / PAGE_SIZE)).cost[i % PAGE_SIZE] + HASTE * gap(i))
    }
    // Track the closest reachable cell so an order across an impassable
    // barrier still moves the group to its edge. Diagonals can't cut corners.
    while (heap.size) {
      if (this.budget[team] <= 0) return false
      const i = heap.pop()
      const { state, cost } = search.page(Math.floor(i / PAGE_SIZE)), offset = i % PAGE_SIZE
      if (state[offset] >= SETTLED) continue
      this.budget[team]--
      state[offset] |= SETTLED
      const left = gap(i)
      if (left < job.best) {
        job.best = left
        job.end = i
        if (left < 0.75 && !job.tree) return true
      }
      const col = i % COLS
      for (let dz = -1; dz <= 1; dz++) {
        const row = dz * COLS
        for (let dx = -1; dx <= 1; dx++) {
          const j = i + row + dx
          if (j < 0 || j >= CELLS || col + dx < 0 || col + dx >= COLS || grid[j]) continue
          const page = search.page(Math.floor(j / PAGE_SIZE)), next = j % PAGE_SIZE
          const previous = page.state[next]
          const total = cost[offset] + (dx && dz ? 1.414 : 1)
          if (previous >= SETTLED || (previous && total >= page.cost[next])) continue
          if (dx && dz && (grid[i + dx] || grid[i + row])) {
            const key = i * CELLS + j
            if (!diagonals.has(key)) diagonals.set(key, this.line(cells[i], cells[j], clearance, 0, hover))
            if (!diagonals.get(key)) continue
          }
          // Store the direction back to the parent in the low four bits.
          page.state[next] = (1 - dz) * 3 + (1 - dx) + 1
          page.cost[next] = total
          heap.push(j, total + HASTE * gap(j))
        }
      }
      if (job.tree && i === job.target) {
        job.settled = true
        return true
      }
    }
    job.settled = true
    return true
  }

  // Pick the cells where a path really has to turn.
  straighten(u, path, radius, hover) {
    // Probe longer and longer shortcuts, then refine the last clear point.
    // This avoids tracing the same long segment once for every cell on it.
    const turns = []
    let from = u
    for (let i = 0; i < path.length;) {
      let last = i, limit = path.length
      for (let stride = 1; i + stride < path.length; stride *= 2) {
        if (!this.line(from, path[i + stride], radius, undefined, hover)) {
          limit = i + stride
          break
        }
        last = i + stride
      }
      while (limit - last > 1) {
        const mid = (last + limit) >> 1
        if (this.line(from, path[mid], radius, undefined, hover)) last = mid
        else limit = mid
      }
      from = path[last]
      turns.push(last)
      i = last + 1
    }
    return turns
  }

  // Turn the searched cells into a few straight legs.
  trace(u, goal, { from: began, hover, origin, start, end }, search) {
    const { radius } = DEFS[u.kind], { cells, COLS } = this.field
    const path = []
    for (let i = end; i !== start; i = search.parent(i, COLS)) path.push(cells[i])
    if (start !== origin) path.push(cells[start])
    // The unit may have rolled on while its route was being worked out.
    if (distance(u, began) > 0.5) path.push(began)
    path.reverse()
    if (this.line(cells[end], goal, radius, undefined, hover)) path.push(goal)
    const turns = this.straighten(u, path, radius, hover).map(i => path[i])
    if (turns.length > 1) {
      this.recent.unshift({ from: position(u), goal: position(goal), radius, hover, points: [...turns] })
      this.recent.length = Math.min(this.recent.length, 16)
    }
    return turns
  }
}

// Files units by position, so each one only looks at its own neighborhood.
class Crowd {
  constructor(cell) {
    this.cell = cell
    this.cells = new Map()
  }

  fill(units) {
    this.cells.clear()
    for (const u of units) this.add(u)
    return this
  }

  add(u) {
    const key = Math.floor(u.z / this.cell) * 4096 + Math.floor(u.x / this.cell)
    const list = this.cells.get(key)
    if (list) list.push(u)
    else this.cells.set(key, [u])
  }

  // Calls back for everything that may be within reach, until one returns true.
  some(p, reach, fn) {
    const { cell, cells } = this
    const right = Math.floor((p.x + reach) / cell), bottom = Math.floor((p.z + reach) / cell)
    for (let z = Math.floor((p.z - reach) / cell); z <= bottom; z++) {
      for (let x = Math.floor((p.x - reach) / cell); x <= right; x++) {
        const list = cells.get(z * 4096 + x)
        if (list) for (const u of list) if (fn(u)) return true
      }
    }
    return false
  }
}
const longestSight = Math.max(...Object.values(DEFS).map(d => d.sight))
const widest = Math.max(...Object.values(DEFS).map(d => d.radius))
// How often a unit that already has a target looks for a better one.
const RETARGET = 5
const RESPONSE_SECONDS = 6
const DEFENSE_RADIUS = 24

function windOutput(map, time) {
  // A pair of long gust cycles makes the same forecast apply to both teams.
  return Math.round(map.wind * (15 + 6 * Math.sin(time / 7) + 3 * Math.sin(time / 13)))
}

const baseStorage = { metalCap: 1500, energyCap: 3000 }
function stock(map, cap) {
  return {
    metal: 650, energy: 1200, ...baseStorage,
    metalRate: 9, energyRate: 32, working: 1, count: opening.length, cap,
    grossMetal: 9, grossEnergy: 32, metalUse: 0, energyUse: 0, metalDemand: 0, energyDemand: 0,
    wind: windOutput(map, 0), converters: 0,
  }
}

export class Game {
  constructor({ ai = false, difficulty = 'normal', mapId = 'talus', factions = ['combine', 'combine'], cap = 500 } = {}) {
    if (typeof mapId !== 'string' || !Object.hasOwn(MAPS, mapId)) throw new RangeError('Unknown battlefield')
    if (factions.length !== 2 || !factions.every(isFaction)) throw new RangeError('Unknown faction')
    this.factions = [...factions]
    this.mapId = mapId
    this.map = MAPS[mapId]
    this.time = 0
    this.winner = null
    this.units = []
    this.byId = new Map()
    this.wrecks = []
    this.events = []
    this.projectiles = []
    this.nextId = 1
    this.ticks = 0
    this.watch = [new Crowd(24), new Crowd(24)]
    this.targets = [new Crowd(12), new Crowd(12)]
    this.traffic = new Crowd(5)
    this.resources = [stock(this.map, cap), stock(this.map, cap)]
    this.tech = [0, 1].map(() => ({ tier: 1, researching: false, progress: 0 }))
    this.nav = new Navigation(this.map)
    this.bot = ai ? { trained: 0 } : null
    if (ai) this.setDifficulty(difficulty)
    for (const team of [0, 1]) {
      const spawn = this.map.spawns[team]
      const sign = team ? -1 : 1
      for (const [kind, x, z, yaw] of opening) {
        this.add(swap(factions[team], kind), team, spawn.x + sign * x, spawn.z + sign * z, yaw + team * Math.PI)
      }
    }
    this.nav.update(this.units)
    this.updateVision()
  }

  add(kind, team, x, z, yaw, progress = 1) {
    const u = {
      id: this.nextId++, kind, team, x, z, yaw, turretYaw: yaw, hp: Math.max(1, DEFS[kind].hp * progress),
      progress, orders: [], queue: [], production: 0, cooldown: 0, vx: 0, vz: 0,
      xp: 0, rank: 0, kills: 0, metalRate: DEFS[kind].metalRate, energyRate: DEFS[kind].energyRate,
    }
    u.shield = maxShield(this.factions[team], kind)
    u.hitAt = -Infinity
    if (DEFS[kind].damage) u.selfDefense = true
    if (kind === 'converter') u.enabled = true
    if (kind === 'extractor' && this.map.deposits.some(p => p.rich && distance(u, p) < 0.5)) u.metalRate = 10
    if (kind === 'depot' && progress === 1) this.updateStorage(team, 1)
    this.units.push(u)
    this.byId.set(u.id, u)
    return u
  }

  event(type, u) {
    this.events.push({ id: this.nextId++, type, team: u.team, kind: u.kind, x: u.x, z: u.z, at: this.time })
  }

  canSee(team, p, sensor = 'sight') {
    const reaches = s => (s.x - p.x) ** 2 + (s.z - p.z) ** 2 <= DEFS[s.kind][sensor] ** 2
    // Units may have moved a little since the lookout was filed.
    return sensor === 'radar' ? this.radars[team].some(reaches) : this.watch[team].some(p, longestSight + 1, reaches)
  }

  updateVision() {
    this.radars = [[], []]
    for (const crowd of [...this.watch, ...this.targets]) crowd.cells.clear()
    for (const u of this.units) {
      if (u.progress < 1) continue
      this.watch[u.team].add(u)
      if (DEFS[u.kind].radar) this.radars[u.team].push(u)
    }
    this.visible = new Set()
    for (const u of this.units) {
      // Whoever saw a unit last most likely still does.
      const s = u.spotter
      const seen = s && s.hp > 0 && s.progress === 1 && this.byId.has(s.id) && (s.x - u.x) ** 2 + (s.z - u.z) ** 2 <= DEFS[s.kind].sight ** 2
      if (!seen) {
        u.spotter = null
        this.watch[1 - u.team].some(u, longestSight, s => {
          if ((s.x - u.x) ** 2 + (s.z - u.z) ** 2 > DEFS[s.kind].sight ** 2) return false
          u.spotter = s
          return true
        })
      }
      if (!u.spotter) continue
      this.visible.add(u.id)
      this.targets[u.team].add(u)
    }
  }

  labs(team) {
    return this.units.filter(u => u.team === team && u.kind === 'lab' && u.progress === 1 && u.hp > 0).length
  }

  updateStorage(team, change) {
    const r = this.resources[team]
    r.metalCap += DEFS.depot.metalStorage * change
    r.energyCap += DEFS.depot.energyStorage * change
    r.metal = Math.min(r.metal, r.metalCap)
    r.energy = Math.min(r.energy, r.energyCap)
  }

  placement(team, kind, x, z, checkHidden = false) {
    const units = checkHidden ? this.units : this.units.filter(u => u.team === team || this.visible.has(u.id))
    return canBuild({ mapId: this.mapId, tech: this.tech[team], units }, kind, x, z)
  }

  // Commands are the only client input. Copy only recognized fields and
  // resolve every participant against the issuing player's current view.
  command(team, order) {
    if (this.winner !== null) return 'Match finished'
    if ((team !== 0 && team !== 1) || !order || typeof order !== 'object') return 'Invalid order'
    const { type, ids, x, z, kind, target, append = false, index } = order
    if (type === 'surrender') {
      this.winner = 1 - team
      return null
    }
    // Research belongs to the team, so any surviving lab can finish the project.
    const tech = this.tech[team]
    if (type === 'research') {
      if (!TECH[tech.tier + 1]) return 'All technologies unlocked'
      if (tech.researching) return 'Research already in progress'
      if (!this.labs(team)) return 'Build a research lab first'
      tech.researching = true
      return null
    }
    if (type === 'cancelResearch') {
      if (!tech.researching) return 'No active research'
      tech.researching = false
      tech.progress = 0
      return null
    }
    if (!commands.includes(type) || !Array.isArray(ids) || !ids.length || ids.length > this.resources[team].cap ||
        !ids.every(Number.isSafeInteger) || typeof append !== 'boolean') return 'Invalid order'
    if (pointOrders.includes(type) && !coords(this.map, x, z)) return 'Choose a point on the map'
    if (targetOrders.includes(type) && !Number.isSafeInteger(target)) return 'Choose a target'
    const own = [...new Set(ids)].map(id => this.byId.get(id)).filter(u => u && u.team === team && u.progress === 1)
    if (!own.length) return 'Select a completed unit'

    if (type === 'selfDefense') {
      if (typeof order.enabled !== 'boolean') return 'Choose a self-defense setting'
      const armed = own.filter(u => DEFS[u.kind].damage)
      if (!armed.length) return 'Select an armed unit'
      for (const u of armed) {
        u.selfDefense = order.enabled
        if (!u.selfDefense) {
          this.endDefense(u)
          u.focus = null
        }
      }
      return null
    }

    if (type === 'toggle') {
      const converters = own.filter(u => u.kind === 'converter')
      if (!converters.length) return 'Select a converter'
      for (const u of converters) u.enabled = !u.enabled
      return null
    }

    if (type === 'produce' || type === 'cancel' || type === 'rally') {
      const factories = own.filter(u => u.kind === 'factory')
      if (!factories.length) return 'Select a factory'
      if (type === 'produce') {
        if (!roster(this.factions[team]).includes(kind)) return 'Invalid unit type'
        if (DEFS[kind].tier > tech.tier) return 'Research ' + TECH[DEFS[kind].tier].name + ' first'
        if (factories.some(u => u.queue.length >= MAX_QUEUE)) return 'Production queue full'
        for (const f of factories) f.queue.push(kind)
      } else if (type === 'cancel') {
        if (index !== undefined && (!Number.isInteger(index) || index < 0 || index >= MAX_QUEUE)) return 'Invalid queue slot'
        if (!factories.some(f => f.queue.length > (index ?? 0))) return 'No unit in that slot'
        for (const f of factories) {
          const i = index ?? f.queue.length - 1
          if (i < 0 || i >= f.queue.length) continue
          f.queue.splice(i, 1)
          if (i === 0) f.production = 0
        }
      } else {
        for (const f of factories) f.rally = { x, z }
      }
      return null
    }
    if (type === 'stop') {
      for (const u of own) {
        this.endDefense(u)
        u.orders = []
        u.route = null
        u.patrolStart = null
        delete u.rally
      }
      return null
    }

    const subject = this.byId.get(target)
    let actors = own.filter(u => DEFS[u.kind].speed)
    const action = { type }
    if (type === 'build' || type === 'repair' || type === 'reclaim') {
      actors = actors.filter(u => DEFS[u.kind].builder && u.id !== target)
      if (!actors.length) return 'Select a commander or engineer'
    }
    if (type === 'build') {
      const error = this.placement(team, kind, x, z)
      if (error) return error
      if (this.resources[team].count >= this.resources[team].cap) return 'Unit limit reached'
      Object.assign(action, { kind, x, z })
    } else if (type === 'repair') {
      if (!subject || subject.team !== team) return 'Choose a friendly unit'
      action.target = target
    } else if (type === 'reclaim') {
      const wreck = this.wrecks.find(w => w.id === target)
      if (!wreck || !this.canSee(team, wreck)) return 'Choose a visible wreck'
      action.target = target
    } else if (type === 'attack') {
      if (!subject || subject.team === team || !this.visible.has(target)) return 'Choose a visible enemy'
      actors = own.filter(u => canHit(u, subject))
      if (!actors.length) return 'No weapon can hit that target'
      Object.assign(action, { target, x: subject.x, z: subject.z })
    } else {
      Object.assign(action, { x, z })
    }

    if (!actors.length) return 'Select a mobile unit'
    if (append && actors.some(u => u.orders.length >= MAX_QUEUE)) return 'Order queue full'
    const formation = ['move', 'attackMove', 'patrol'].includes(type)
    if (formation) actors.sort((a, b) => a.z - b.z || a.x - b.x)
    const places = formation ? this.places(actors, x, z) : null
    for (let i = 0; i < actors.length; i++) {
      const u = actors[i]
      const next = { ...action }
      if (formation) Object.assign(next, places[i])
      if (!append || !u.orders.length) this.endDefense(u)
      if (!append) {
        u.orders = []
        u.route = null
        u.patrolStart = null
      }
      u.orders.push(next)
    }
    return null
  }

  // Lay out a formation around a point, one place for every unit. Places on
  // cliffs or water move to the closest free ground on the same spacing.
  places(actors, x, z) {
    const { WIDTH, HEIGHT } = this.map, count = actors.length
    const columns = Math.ceil(Math.sqrt(count)), rows = Math.ceil(count / columns)
    const key = p => Math.round((p.x - x) / 4) * 1000 + Math.round((p.z - z) / 4)
    const open = (u, p) => {
      const { radius, air, hover } = DEFS[u.kind]
      return air || !this.map.blocked(clamp(p.x, radius, WIDTH - radius), clamp(p.z, radius, HEIGHT - radius), radius + 0.2, hover)
    }
    const places = actors.map((_, i) => {
      const row = Math.floor(i / columns), width = Math.min(columns, count - row * columns)
      return {
        x: clamp(x + (i % columns - (width - 1) / 2) * 4, 0, WIDTH),
        z: clamp(z + (row - (rows - 1) / 2) * 4, 0, HEIGHT),
      }
    })
    if (count === 1) return places
    const taken = new Set(places.map(key))
    const free = (u, place) => {
      for (let ring = 1; ring < 24; ring++) {
        let best = null, gap = Infinity
        for (let dz = -ring; dz <= ring; dz++) {
          for (let dx = -ring; dx <= ring; dx += Math.abs(dz) === ring ? 1 : 2 * ring) {
            const p = { x: place.x + dx * 4, z: place.z + dz * 4 }, d = distance(p, place)
            if (d >= gap || p.x < 0 || p.z < 0 || p.x > WIDTH || p.z > HEIGHT || taken.has(key(p)) || !open(u, p)) continue
            gap = d
            best = p
          }
        }
        if (best) {
          taken.add(key(best))
          return best
        }
      }
      return place
    }
    return places.map((place, i) => open(actors[i], place) ? place : free(actors[i], place))
  }

  go(u, dest, dt, reach = 0.35) {
    if (distance(u, dest) <= reach) return true
    const d = DEFS[u.kind]
    let route = u.route
    if (!route || route.version !== this.nav.version || distance(route.dest, dest) > 2) {
      const goal = { x: clamp(dest.x, d.radius, this.map.WIDTH - d.radius), z: clamp(dest.z, d.radius, this.map.HEIGHT - d.radius) }
      const points = this.nav.path(u, goal)
      if (points) route = u.route = { dest: position(dest), version: this.nav.version, points }
      // An outdated route still leads the right way until its turn comes.
      else if (!route || distance(route.dest, dest) > 2) return false
    }
    // Multiple vehicles often share a bridge approach. They can leave a
    // waypoint early when their next leg is clear instead of piling onto it.
    while (route.points.length) {
      const gap = distance(u, route.points[0])
      if (gap < 0.05 || (route.points.length > 1 && gap < 4 && this.nav.line(u, route.points[1], d.radius, undefined, d.hover))) {
        route.points.shift()
      } else break
    }
    // A shared route ends nearby. Peel off early towards this unit's own spot
    // instead of crowding around the place where everybody arrives.
    if (route.points.partial && route.points.length < 2 && distance(u, dest) <= 80 &&
        (!route.points.length || distance(u, route.points[0]) < 15)) {
      u.route = null
      return false
    }
    const p = route.points[0]
    if (!p) {
      if (route.points.partial) u.route = null
      return !route.points.partial
    }
    const step = Math.min(distance(p, u), d.speed * dt)
    u.yaw = direction(u, p)
    const next = { x: u.x + Math.sin(u.yaw) * step, z: u.z + Math.cos(u.yaw) * step }
    if (d.air || this.nav.clear(next, d.radius, d.hover)) Object.assign(u, next)
    else {
      // Separation can nudge a moving unit against a wall. Slide around
      // its tangent before recomputing the route on the following tick.
      u.route = null
      for (const angle of [0.55, -0.55, 1.1, -1.1, 1.6, -1.6]) {
        const p = { x: u.x + Math.sin(u.yaw + angle) * step, z: u.z + Math.cos(u.yaw + angle) * step }
        if (this.nav.clear(p, d.radius, d.hover)) {
          Object.assign(u, p)
          break
        }
      }
    }
    return false
  }

  complete(u) {
    u.orders.shift()
    u.route = null
  }

  // Allocate construction and production concurrently. Each team draws a
  // common fraction of requested work when either reserve runs dry.
  work(u, order, dt, tasks) {
    const rate = u.kind === 'engineer' ? 0.8 : 1
    let target = order.type === 'reclaim'
      ? this.wrecks.find(w => w.id === order.target)
      : this.byId.get(order.target)
    if (order.type === 'build' && !order.target) {
      target = this.units.find(t => t.team === u.team && t.kind === order.kind && distance(t, order) < 0.5)
      if (!target) {
        if (!this.go(u, order, dt, DEFS[order.kind].radius + 6)) return
        if (distance(u, order) > DEFS[order.kind].radius + 6.5) return this.complete(u)
        if (this.placement(u.team, order.kind, order.x, order.z, true)) return this.complete(u)
        if (this.units.filter(t => t.team === u.team).length >= this.resources[u.team].cap) return
        target = this.add(order.kind, u.team, order.x, order.z, u.team * Math.PI, 0)
        this.nav.update(this.units)
        for (const other of this.units) {
          const d = DEFS[other.kind]
          if (!d.speed || d.air || distance(other, target) >= d.radius + DEFS[target.kind].radius) continue
          const point = this.exit(target, d, direction(target, other))
          if (point) Object.assign(other, point)
        }
      }
      order.target = target.id
    }
    if (!target || (target.progress === 1 && (target.hp >= DEFS[target.kind].hp || order.type === 'build'))) {
      return this.complete(u)
    }
    const d = DEFS[target.kind]
    if (!this.go(u, target, dt, d.radius + 6)) return
    if (distance(u, target) > d.radius + 6.5) return this.complete(u)
    u.yaw = direction(u, target)
    if (order.type === 'reclaim') {
      const amount = Math.min(target.metal, 28 * dt * rate)
      const r = this.resources[u.team]
      r.metal = Math.min(r.metalCap, r.metal + amount * FACTIONS[this.factions[u.team]].salvage)
      target.metal -= amount
      if (target.metal <= 0) {
        this.wrecks.splice(this.wrecks.indexOf(target), 1)
        this.complete(u)
      }
    } else if (target.progress < 1) {
      tasks.push({ target, rate: rate / d.time, metal: d.metal, energy: d.energy })
    } else {
      tasks.push({ target, rate: 50 * rate, metal: 0, energy: 0.35, repair: true })
    }
  }

  exit(building, d, yaw) {
    const base = DEFS[building.kind].radius + d.radius + 1.25
    for (let r = base; r <= base + 6; r += 3) {
      for (let i = 0; i < 16; i++) {
        const angle = yaw + Math.ceil(i / 2) * (i % 2 ? -1 : 1) * Math.PI / 8
        const p = { x: building.x + Math.sin(angle) * r, z: building.z + Math.cos(angle) * r }
        if (coords(this.map, p.x, p.z) && (d.air || this.nav.clear(p, d.radius, d.hover))) return p
      }
    }
    return null
  }

  economy(team, dt, tasks) {
    const r = this.resources[team]
    const tech = this.tech[team]
    const converters = []
    r.wind = windOutput(this.map, this.time)
    r.grossMetal = r.grossEnergy = 0
    r.count = 0
    for (const u of this.units) {
      if (u.team !== team) continue
      r.count++
      if (u.progress < 1) continue
      if (u.kind === 'converter') {
        converters.push(u)
        continue
      }
      if (u.kind === 'wind') u.energyRate = r.wind
      r.grossMetal += u.metalRate
      r.grossEnergy += u.energyRate
    }
    if (tech.researching) {
      const next = TECH[tech.tier + 1]
      tasks.push({ rate: researchSpeed(this.labs(team)) / next.time, metal: next.metal, energy: next.energy, research: true })
    }
    const completeAt = 1 - 1e-9
    let availableSlots = r.cap - r.count
    for (const u of this.units) {
      if (u.team !== team || !u.queue.length || availableSlots <= 0) continue
      const d = DEFS[u.queue[0]]
      const rate = 1 / d.time
      // A finished unit can wait inside a blocked factory without drawing
      // resources or preventing another factory from using the last slot.
      const exit = u.production + rate * dt >= completeAt ? this.exit(u, d, u.yaw) : null
      if (exit) availableSlots--
      const remainingRate = (1 - u.production) / dt
      tasks.push({ target: u, rate: Math.min(rate, remainingRate), metal: d.metal, energy: d.energy, produce: true, exit })
    }
    r.metalDemand = r.energyDemand = 0
    for (const t of tasks) {
      r.metalDemand += t.metal * t.rate
      r.energyDemand += t.energy * t.rate
    }

    // Converters take only surplus production, never battery reserves. Prioritize
    // the full cost of existing work even when low metal has slowed it down.
    r.metalUse = r.energyUse = r.converters = 0
    const { conversionCost, conversionYield } = DEFS.converter
    for (const u of converters) {
      const needsMetal = r.metal < r.metalCap || r.metalDemand > r.grossMetal
      const active = u.enabled && needsMetal && r.grossEnergy - r.energyDemand >= conversionCost
      u.metalRate = active ? conversionYield : 0
      u.energyRate = active ? -conversionCost : 0
      if (active) {
        r.grossMetal += conversionYield
        r.energyDemand += conversionCost
        r.energyUse += conversionCost
        r.converters++
      }
    }
    r.working = Math.min(1,
      r.metalDemand ? (r.metal / dt + r.grossMetal) / r.metalDemand : 1,
      r.energyDemand ? (r.energy / dt + r.grossEnergy) / r.energyDemand : 1)
    for (const t of tasks) {
      const u = t.target
      let amount = t.rate * dt * r.working
      if (t.research) {
        amount = Math.min(1 - tech.progress, amount)
        tech.progress += amount
        if (tech.progress >= completeAt) {
          tech.tier++
          tech.researching = false
          tech.progress = 0
        }
      } else if (t.produce) {
        amount = Math.min(1 - u.production, amount)
        u.production += amount
        if (u.production >= completeAt && t.exit && r.count < r.cap) {
          const unit = this.add(u.queue.shift(), team, t.exit.x, t.exit.z, u.yaw)
          if (u.rally) unit.orders.push({ type: 'move', ...u.rally })
          this.event('built', unit)
          u.production = 0
          r.count++
        }
      } else if (t.repair) {
        amount = Math.min(DEFS[u.kind].hp - u.hp, amount)
        u.hp += amount
      } else {
        const d = DEFS[u.kind]
        amount = Math.min(1 - u.progress, amount)
        u.progress += amount
        u.hp = Math.min(d.hp, u.hp + amount * d.hp)
        if (amount > 0 && u.progress >= completeAt) {
          u.progress = 1
          if (u.kind === 'depot') this.updateStorage(team, 1)
          this.event('built', u)
        }
      }
      r.metalUse += t.metal * amount / dt
      r.energyUse += t.energy * amount / dt
    }
    r.metalRate = r.grossMetal - r.metalUse
    r.energyRate = r.grossEnergy - r.energyUse
    r.metal = clamp(r.metal + dt * r.metalRate, 0, r.metalCap)
    r.energy = clamp(r.energy + dt * r.energyRate, 0, r.energyCap)
  }

  inRange(u, target) {
    if (!canHit(u, target)) return false
    const dx = target.x - u.x, dz = target.z - u.z
    const len2 = dx * dx + dz * dz
    if (len2 > (DEFS[u.kind].range + DEFS[target.kind].radius) ** 2) return false
    // Cliffs screen direct ground fire. Artillery arcs over their crests.
    if (!len2 || u.kind === 'artillery' || DEFS[u.kind].air || DEFS[target.kind].air) return true
    return !this.map.screened(u, target)
  }

  acquire(u) {
    const { damage, range } = DEFS[u.kind]
    if (!damage) return null
    const focus = u.focus
    if (focus && (this.ticks + u.id) % RETARGET && focus.hp > 0 && this.visible.has(focus.id) && this.inRange(u, focus)) return focus
    let best = null, score = Infinity
    this.targets[1 - u.team].some(u, range + widest + 1, t => {
      if (t.hp <= 0 || !this.visible.has(t.id)) return
      const preferred = DEFS[u.kind].armorBonus && DEFS[t.kind].armored
      const rank = distance(u, t) + (DEFS[t.kind].damage ? 0 : 50) - (preferred ? 30 : 0)
      // Checking for cliffs in the way costs the most, so it comes last.
      if (rank < score && this.inRange(u, t)) {
        score = rank
        best = t
      }
    })
    u.focus = best
    return best
  }

  endDefense(u) {
    u.threat = null
    if (u.post) {
      u.route = null
      u.post = null
    }
  }

  defend(u, dt) {
    const threat = u.threat
    const attacker = threat && this.byId.get(threat.id)
    if (attacker && this.time < threat.until && this.visible.has(attacker.id)) {
      if (this.inRange(u, attacker)) return attacker
      // Only an idle unit may leave its post. Orders always own their route.
      if (threat.pursue && !u.orders.length && DEFS[u.kind].speed) {
        u.post ??= position(u)
        const remaining = DEFENSE_RADIUS - distance(u.post, u)
        if (remaining > 0) this.go(u, attacker, Math.min(dt, remaining / DEFS[u.kind].speed))
        return null
      }
    }
    u.threat = null
    if (u.post && this.go(u, u.post, dt)) this.endDefense(u)
    return null
  }

  act(u, dt, tasks) {
    const d = DEFS[u.kind]
    if (u.kind === 'commander') u.hp = Math.min(d.hp, u.hp + 3 * dt)
    u.cooldown = Math.max(0, u.cooldown - dt)
    const shield = maxShield(this.factions[u.team], u.kind)
    if (u.shield < shield && this.time - u.hitAt >= SHIELD_DELAY) u.shield = Math.min(shield, u.shield + shield * 0.1 * dt)
    const order = u.orders[0]
    let enemy
    if (order?.type === 'attack') {
      const target = this.byId.get(order.target)
      if (!target || !this.visible.has(target.id)) {
        // Never track a hidden target. Continue only to its last known point.
        if (d.speed) u.orders[0] = { type: u.selfDefense ? 'attackMove' : 'move', ...position(order) }
        else this.complete(u)
      } else {
        Object.assign(order, position(target))
        if (this.inRange(u, target)) enemy = target
        else if (d.speed) this.go(u, target, dt)
      }
    }
    if (u.selfDefense && (u.threat || u.post)) enemy ??= this.defend(u, dt)
    if (u.selfDefense || order?.type === 'attackMove') enemy ??= this.acquire(u)
    if (order?.type === 'move' || (!enemy && (order?.type === 'attackMove' || order?.type === 'patrol'))) {
      if (order.type === 'patrol') u.patrolStart ??= position(u)
      if (this.go(u, order, dt)) {
        this.complete(u)
        if (order.type === 'patrol' && u.orders.every(o => o.type === 'patrol')) {
          u.orders.push({ type: 'patrol', ...u.patrolStart })
          u.patrolStart = position(order)
        } else u.patrolStart = null
      }
    } else if (order && ['repair', 'build', 'reclaim'].includes(order.type)) {
      this.work(u, order, dt, tasks)
    }
    if (enemy) {
      u.turretYaw = direction(u, enemy)
      if (!u.cooldown) this.fire(u, enemy)
    } else u.turretYaw = u.yaw
  }

  fire(u, target) {
    const d = DEFS[u.kind]
    const aimTime = distance(u, target) / d.shellSpeed
    const endX = clamp(target.x + target.vx * aimTime, 0, this.map.WIDTH)
    const endZ = clamp(target.z + target.vz * aimTime, 0, this.map.HEIGHT)
    const dx = Math.sin(u.turretYaw), dz = Math.cos(u.turretYaw)
    const air = DEFS[target.kind].air
    // Each shell keeps the damage earned at launch, even if its shooter dies
    // or earns a new rank before it lands.
    const damage = d.damage * (1 + 0.08 * u.rank)
    for (const offset of d.twin ? [-0.65, 0.65] : [0]) {
      const x = u.x + dx * d.radius + dz * offset
      const z = u.z + dz * d.radius - dx * offset
      this.projectiles.push({
        id: this.nextId++, kind: u.kind, team: u.team, x, z, y: d.muzzle, startX: x, startZ: z,
        source: u.id, damage, endX, endZ, air, elapsed: 0,
        duration: Math.max(0.1, Math.hypot(endX - x, endZ - z) / d.shellSpeed),
      })
      this.event('fire', { kind: u.kind, team: u.team, x, z })
    }
    u.cooldown = d.reload * (1 - 0.05 * u.rank)
  }

  advanceShells(dt) {
    this.projectiles = this.projectiles.filter(p => {
      const d = DEFS[p.kind]
      p.elapsed += dt
      const t = Math.min(1, p.elapsed / p.duration)
      p.x = p.startX + (p.endX - p.startX) * t
      p.z = p.startZ + (p.endZ - p.startZ) * t
      p.y = d.muzzle * (1 - t) + (p.air ? 4.3 : 1) * t + (p.kind === 'artillery' ? 38 : 2) * t * (1 - t)
      if (t < 1) return true
      this.event('hit', p)
      const shooter = this.byId.get(p.source)
      for (const u of this.units) {
        const hit = DEFS[u.kind]
        if (u.team === p.team || hit.air !== p.air || u.hp <= 0) continue
        const miss = distance(p, u) - hit.radius
        if (miss > 0 && miss >= d.splash) continue
        const factor = (miss <= 0 ? 1 : 1 - miss / d.splash) * (hit.armored ? d.armorBonus ?? 1 : 1)
        const damage = p.damage * factor * (1 - FACTIONS[this.factions[u.team]].plating)
        const dealt = Math.min(u.hp + u.shield, damage)
        const absorbed = Math.min(u.shield, dealt)
        u.shield -= absorbed
        u.hp -= dealt - absorbed
        u.hitAt = this.time
        if (!shooter) continue
        if (u.selfDefense && u.progress === 1 && canHit(u, shooter) && this.visible.has(shooter.id)) {
          u.threat = { id: shooter.id, until: this.time + RESPONSE_SECONDS, pursue: !u.orders.length }
        }
        shooter.xp += dealt
        if (u.hp === 0) {
          shooter.kills++
          shooter.xp += 100
        }
        while (shooter.xp >= RANKS[shooter.rank + 1]?.xp) shooter.rank++
      }
      return false
    })
  }

  losses() {
    let rebuild = false
    const defeated = [false, false]
    this.units = this.units.filter(u => {
      if (u.hp > 0) return true
      this.event('explode', u)
      this.byId.delete(u.id)
      this.resources[u.team].count--
      if (u.kind === 'commander') defeated[u.team] = true
      if (u.kind === 'depot' && u.progress === 1) this.updateStorage(u.team, -1)
      const d = DEFS[u.kind]
      if (!d.speed) rebuild = true
      const metal = Math.round(d.metal * u.progress * 0.4)
      if (metal) this.wrecks.push({ id: this.nextId++, kind: u.kind, ...position(u), metal, at: this.time })
      return false
    })
    if (rebuild) this.nav.update(this.units)
    if (defeated[0] || defeated[1]) this.winner = defeated[0] && defeated[1] ? -1 : +defeated[0]
  }

  separate() {
    const movers = this.units.filter(u => DEFS[u.kind].speed)
    const push = (u, x, z) => {
      const d = DEFS[u.kind]
      const p = { x: u.x + x, z: u.z + z }
      if (d.air ? coords(this.map, p.x, p.z) : this.nav.clear(p, d.radius, d.hover)) Object.assign(u, p)
    }
    this.traffic.fill(movers)
    for (const a of movers) {
      const da = DEFS[a.kind]
      this.traffic.some(a, 5, b => {
        if (b.id >= a.id) return
        const db = DEFS[b.kind]
        if (da.air !== db.air || Math.abs(a.x - b.x) > 5 || Math.abs(a.z - b.z) > 5) return
        const overlap = da.radius + db.radius + 0.25 - distance(a, b)
        if (overlap <= 0) return
        const yaw = distance(a, b) ? direction(b, a) : a.id
        const dx = Math.sin(yaw) * overlap * 0.5, dz = Math.cos(yaw) * overlap * 0.5
        push(a, dx, dz)
        push(b, -dx, -dz)
      })
    }
  }

  setDifficulty(difficulty) {
    if (!this.bot) throw new Error('Difficulty is only available in a skirmish')
    if (typeof difficulty !== 'string' || !Object.hasOwn(DIFFICULTIES, difficulty)) throw new RangeError('Unknown difficulty')
    if (this.bot.difficulty === difficulty) return
    const level = DIFFICULTIES[difficulty]
    Object.assign(this.bot, { difficulty, next: this.time + 3, wave: this.time + level.firstWave, waveCount: 0 })

    // Retire raids from the previous level without cancelling construction.
    for (const unit of this.units) {
      if (unit.team !== 1) continue
      this.endDefense(unit)
      if (unit.orders[0]?.type === 'attackMove') this.complete(unit)
      if (difficulty === 'practice') unit.vx = unit.vz = 0
    }
    if (difficulty === 'practice') {
      this.projectiles = this.projectiles.filter(p => p.team !== 1)
    }
  }

  computer() {
    const bot = this.bot
    if (this.time < bot.next) return
    const level = DIFFICULTIES[bot.difficulty]
    const { deposits, spawns, WIDTH, HEIGHT } = this.map
    const base = spawns[1]
    bot.next = this.time + level.thinkTime
    const own = this.units.filter(u => u.team === 1 && u.progress === 1)
    const commander = own.find(u => u.kind === 'commander')
    if (!commander) return
    const issue = (u, action) => this.command(1, { ids: [u.id], ...action })
    const enemies = this.units.filter(u => u.team === 0 && this.visible.has(u.id))
    const tech = this.tech[1]
    const count = kind => own.filter(u => u.kind === kind).length
    if (this.time >= level.researchAfter && count('lab') && !tech.researching && tech.tier < 3 && (tech.tier === 1 || count('extractor') >= 3)) {
      this.command(1, { type: 'research' })
    }
    if (bot.tier !== tech.tier) {
      bot.tier = tech.tier
      bot.trained = 0
    }
    const design = kind => swap(this.factions[1], kind)
    const mix = [
      [],
      ['scout', 'tank', 'artillery', 'tank', 'drone', 'tank'],
      ['walker', 'lancer', 'artillery', 'tank', 'drone', 'walker', 'lancer'],
      ['colossus', 'lancer', 'bomber', 'tank', 'artillery', 'walker', 'bomber'],
    ][tech.tier]
    const factories = own.filter(u => u.kind === 'factory')
    const troops = own.filter(u => u.kind !== 'commander' && DEFS[u.kind].speed && DEFS[u.kind].damage)
    let remaining = level.armyLimit - troops.length - factories.reduce((n, f) => n + f.queue.filter(k => DEFS[k].damage).length, 0)
    // Long distances leave time to claim metal well beyond the starting base.
    const frontier = WIDTH > 450
    const engineers = own.filter(u => u.kind === 'engineer')
    let crew = frontier && this.time > 40 && count('extractor') < 16 ? 3 - engineers.length
      - factories.reduce((n, f) => n + f.queue.filter(k => k === 'engineer').length, 0) : 0
    let flakNeeded = enemies.filter(u => DEFS[u.kind].air).length - count('flak')
      - factories.reduce((n, f) => n + f.queue.filter(k => k === 'flak').length, 0)
    for (const f of factories) {
      if (f.queue.length < 2 && (remaining > 0 || crew > 0)) {
        const kind = flakNeeded > 0 && remaining > 0 ? 'flak' : crew-- > 0 ? 'engineer' : design(mix[bot.trained++ % mix.length])
        issue(f, { type: 'produce', kind })
        if (DEFS[kind].damage) remaining--
        if (kind === 'flak') flakNeeded--
      }
      if (!f.rally) issue(f, { type: 'rally', x: base.x - 15, z: base.z + 3 })
    }
    const claimed = engineers.flatMap(u => u.orders.filter(o => o.type === 'build'))
    for (const u of engineers) {
      if (u.orders.length) continue
      const site = deposits.filter(p => distance(p, base) < WIDTH * 0.42 && !claimed.some(o => distance(o, p) < 1) &&
        !this.placement(1, 'extractor', p.x, p.z)).sort((a, b) => distance(a, u) - distance(b, u))[0]
      if (!site || issue(u, { type: 'build', kind: 'extractor', ...position(site) })) continue
      claimed.push(site)
    }
    const enemyLeader = enemies.find(u => u.kind === 'commander')
    if (enemyLeader) bot.lastSeen = position(enemyLeader)
    else if (bot.lastSeen && this.canSee(1, bot.lastSeen)) bot.lastSeen = null
    if (this.canSee(1, spawns[0])) bot.reachedBase = true
    const raid = enemies.find(u => distance(u, base) < 36 && DEFS[u.kind].damage)
    if (!commander.orders.length && !raid) {
      const plan = []
      const site = (kind, dx, dz) => plan.push({ kind, x: base.x + dx, z: base.z + dz })
      if (!factories.length) site('factory', 15, 9)
      if (count('extractor') < (this.time < 20 ? 2 : this.time < 80 ? 3 : 4)) {
        for (const site of deposits.filter(p => distance(p, base) < 45).sort((a, b) => distance(a, commander) - distance(b, commander))) {
          plan.push({ kind: 'extractor', ...position(site) })
        }
      }
      if (!count('wind')) site('wind', 9, -9)
      if (!count('lab') && tech.tier < 3) site('lab', 1, -10)
      if (count('generator') < 2) site('generator', 18, -11)
      if (count('turret') < 2) site('turret', -8, -14)
      if (tech.tier >= 2 && !count('converter')) site('converter', 12, -2)
      if (tech.tier === 3 && !count('fusion')) site('fusion', 9, -20)
      if (tech.tier === 3 && factories.length < 2) site('factory', -9, 6)
      if (tech.tier === 3 && !count('depot')) site('depot', -1, -20)
      if (tech.tier === 3 && count('converter') < 2) site('converter', 27, 3)
      const available = plan.find(p => !this.placement(1, p.kind, p.x, p.z))
      if (available) issue(commander, { type: 'build', ...available })
      else {
        const damaged = own.find(u => u !== commander && u.hp < DEFS[u.kind].hp && distance(commander, u) < 25)
        if (damaged) issue(commander, { type: 'repair', target: damaged.id })
        else if (distance(commander, base) > 6) issue(commander, { type: 'move', ...base })
      }
    }
    const reserve = troops.filter(u => !u.orders.length || u.orders[0].type === 'move')
    if (raid) {
      for (const u of reserve) issue(u, { type: 'attackMove', ...position(raid) })
    } else if (this.time >= bot.wave && reserve.length >= Math.min(3, level.initialSize)) {
      const force = reserve.slice(0, Math.min(level.initialSize + bot.waveCount * level.growth, level.maxSize))
      // If the opposing base has fallen but its commander escaped, track
      // sightings and sweep the map instead of reading its hidden location.
      const sweep = (bot.waveCount * 7) % 20
      const goal = bot.lastSeen || (!bot.reachedBase && spawns[0]) || enemies[0] ||
        { x: WIDTH * (0.5 + sweep % 5) / 5, z: HEIGHT * (0.5 + Math.floor(sweep / 5)) / 4 }
      this.command(1, { ids: force.map(u => u.id), type: 'attackMove', ...position(goal) })
      bot.waveCount++
      bot.wave = this.time + level.interval
    }
  }

  step(dt) {
    if (this.winner !== null || !Number.isFinite(dt) || dt <= 0) return
    this.time += dt
    this.ticks++
    this.events = this.events.filter(e => this.time - e.at <= 0.4)
    this.wrecks = this.wrecks.filter(w => this.time - w.at < 240)
    const practice = this.bot?.difficulty === 'practice'
    if (this.bot && !practice) this.computer()
    this.nav.startStep()
    const tasks = [[], []]
    for (const u of this.units) {
      if (u.progress < 1 || u.hp <= 0 || (practice && u.team === 1)) continue
      const x = u.x, z = u.z
      this.act(u, dt, tasks[u.team])
      u.vx = (u.x - x) / dt
      u.vz = (u.z - z) / dt
    }
    this.separate()
    this.economy(0, dt, tasks[0])
    if (!practice) this.economy(1, dt, tasks[1])
    this.advanceShells(dt)
    this.losses()
    this.updateVision()
  }

  snapshot(team) {
    const units = [], contacts = []
    for (const u of this.units) {
      const own = u.team === team
      if (!own && !this.visible.has(u.id)) {
        if (this.canSee(team, u, 'radar')) contacts.push({ x: Math.round(u.x), z: Math.round(u.z) })
        continue
      }
      const { id, kind, x, z, yaw, turretYaw, hp, shield, progress, xp, rank, kills } = u
      units.push({
        id, kind, team: u.team, x, z, yaw, turretYaw, hp, shield, progress,
        xp: Math.floor(xp), rank, kills,
        ...(own && u.progress === 1 ? {
          metalRate: u.metalRate, energyRate: u.energyRate, enabled: u.enabled, selfDefense: u.selfDefense,
        } : {}),
        queue: own ? [...u.queue] : [], production: own ? u.production : 0,
        orders: own ? u.orders.map(o => ({ ...o })) : [],
        ...(own && u.rally ? { rally: { ...u.rally } } : {}),
      })
    }
    return {
      mapId: this.mapId, factions: [...this.factions], tech: { ...this.tech[team], labs: this.labs(team) },
      time: this.time, winner: this.winner, resources: { ...this.resources[team] }, units, contacts,
      projectiles: this.projectiles.filter(p => p.team === team || this.canSee(team, p))
        .map(({ id, kind, team, x, z, y }) => ({ id, kind, team, x, z, y })),
      wrecks: this.wrecks.filter(w => this.canSee(team, w)).map(({ at, ...w }) => w),
      events: this.events.filter(e => e.team === team || this.canSee(team, e)).map(({ at, ...e }) => e),
    }
  }
}
