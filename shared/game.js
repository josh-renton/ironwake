import { BUILD, TRAIN, DEFS, canBuild } from './defs.js'
import { WIDTH, HEIGHT, blocked, cliffs, deposits, spawns } from './map.js'

const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
const direction = (a, b) => Math.atan2(b.x - a.x, b.z - a.z)
const clamp = (x, min, max) => Math.min(max, Math.max(min, x))
const position = ({ x, z }) => ({ x, z })
const coords = (x, z) => Number.isFinite(x) && Number.isFinite(z) && x >= 0 && z >= 0 && x <= WIDTH && z <= HEIGHT
const MAX_QUEUE = 24
const pointOrders = ['move', 'patrol', 'attackMove', 'build', 'rally']
const targetOrders = ['attack', 'repair', 'reclaim']
const commands = [...pointOrders, ...targetOrders, 'produce', 'cancel', 'stop']
const opening = [
  ['commander', 50, 110, 0.68], ['factory', 35, 101, 0], ['generator', 49, 95, 0],
  ['extractor', 27, 113, 0], ['turret', 66, 98, 2.1], ['radar', 24, 96, 0],
  ['tank', 62, 111, 2], ['tank', 68, 108, 2.23], ['tank', 63, 116, 1.83],
  ['scout', 43, 118, 1.63], ['scout', 38, 116, 1.36],
]

// Ground routes use a clearance grid shared by all mobile ground classes. A
// straight segment bypasses the grid in clear terrain, preserving fine orders.
const TILE = 2
const COLS = Math.floor(WIDTH / TILE)
const ROWS = Math.floor(HEIGHT / TILE)
const CELLS = COLS * ROWS
const cells = Array.from({ length: CELLS }, (_, i) => ({
  x: (i % COLS + 0.5) * TILE, z: (Math.floor(i / COLS) + 0.5) * TILE,
}))
let terrain
class Navigation {
  constructor() {
    terrain ??= Uint8Array.from(cells, p => +blocked(p.x, p.z, 2.15))
    this.obstacles = []
    this.version = 0
    this.prev = new Int32Array(CELLS)
    this.front = new Int32Array(CELLS)
  }

  update(units) {
    this.version++
    this.diagonals = new Map()
    this.obstacles = units.filter(u => !DEFS[u.kind].speed)
    this.grid = terrain.slice()
    for (const u of this.obstacles) {
      const r = DEFS[u.kind].radius + 2.35
      for (let z = Math.max(0, Math.floor((u.z - r) / TILE)); z < ROWS && z * TILE <= u.z + r; z++) {
        for (let x = Math.max(0, Math.floor((u.x - r) / TILE)); x < COLS && x * TILE <= u.x + r; x++) {
          const i = z * COLS + x
          if (distance(cells[i], u) <= r) this.grid[i] = 1
        }
      }
    }
  }

  clear(p, radius) {
    return !blocked(p.x, p.z, radius) && !this.obstacles.some(b =>
      (p.x - b.x) ** 2 + (p.z - b.z) ** 2 < (DEFS[b.kind].radius + radius) ** 2)
  }

  line(a, b, radius, margin = 0.16) {
    const steps = Math.ceil(distance(a, b) * 2.5)
    for (let i = 1; i <= steps; i++) {
      const q = i / steps
      if (!this.clear({ x: a.x + (b.x - a.x) * q, z: a.z + (b.z - a.z) * q }, radius + margin)) return false
    }
    return true
  }

  path(u, goal) {
    const radius = DEFS[u.kind].radius
    if (DEFS[u.kind].air || this.line(u, goal, radius)) return [goal]
    const { grid, prev, front } = this
    const origin = Math.floor(u.z / TILE) * COLS + Math.floor(u.x / TILE)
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
          if (gap < nearest && this.line(u, cells[i], radius, 0)) {
            nearest = gap
            start = i
          }
        }
      }
    }
    let head = 0, tail = 1, end = start, best = Infinity
    prev.fill(-1)
    prev[start] = start
    front[0] = start
    // Track the closest reachable cell so a click on a cliff or building
    // still moves the group to its edge. Diagonals can't cut across corners.
    while (head < tail) {
      const i = front[head++]
      const d = (cells[i].x - goal.x) ** 2 + (cells[i].z - goal.z) ** 2
      if (d < best) {
        best = d
        end = i
        if (d <= TILE * TILE * 0.5) break
      }
      for (let dz = -COLS; dz <= COLS; dz += COLS) {
        for (let dx = -1; dx <= 1; dx++) {
          const j = i + dz + dx
          if (grid[j] || prev[j] !== -1) continue
          if (dx && dz && (grid[i + dx] || grid[i + dz])) {
            const key = i * CELLS + j
            if (!this.diagonals.has(key)) this.diagonals.set(key, this.line(cells[i], cells[j], 2.1, 0))
            if (!this.diagonals.get(key)) continue
          }
          prev[j] = i
          front[tail++] = j
        }
      }
    }
    const path = []
    for (let i = end; i !== start; i = prev[i]) path.push(cells[i])
    if (start !== origin) path.push(cells[start])
    path.reverse()
    if (this.line(cells[end], goal, radius)) path.push(goal)
    // Probe longer and longer shortcuts, then refine the last clear point.
    // This avoids tracing the same long segment once for every cell on it.
    const turns = []
    let from = u
    for (let i = 0; i < path.length;) {
      let last = i, limit = path.length
      for (let stride = 1; i + stride < path.length; stride *= 2) {
        if (!this.line(from, path[i + stride], radius)) {
          limit = i + stride
          break
        }
        last = i + stride
      }
      while (limit - last > 1) {
        const mid = (last + limit) >> 1
        if (this.line(from, path[mid], radius)) last = mid
        else limit = mid
      }
      from = path[last]
      turns.push(from)
      i = last + 1
    }
    return turns
  }
}

function stock() {
  return {
    metal: 650, energy: 1200, metalCap: 1500, energyCap: 3000,
    metalRate: 9, energyRate: 32, working: 1, count: opening.length, cap: 120,
  }
}

export class Game {
  constructor({ ai = false } = {}) {
    this.time = 0
    this.winner = null
    this.units = []
    this.byId = new Map()
    this.wrecks = []
    this.events = []
    this.projectiles = []
    this.nextId = 1
    this.resources = [stock(), stock()]
    this.nav = new Navigation()
    this.bot = ai ? { next: 3, wave: 52, waveCount: 0, trained: 0 } : null
    for (const team of [0, 1]) {
      for (const [kind, x, z, yaw] of opening) {
        this.add(kind, team, team ? WIDTH - x : x, team ? HEIGHT - z : z, yaw + team * Math.PI)
      }
    }
    this.nav.update(this.units)
    this.updateVision()
  }

  add(kind, team, x, z, yaw, progress = 1) {
    const u = {
      id: this.nextId++, kind, team, x, z, yaw, turretYaw: yaw, hp: Math.max(1, DEFS[kind].hp * progress),
      progress, orders: [], queue: [], production: 0, cooldown: 0, vx: 0, vz: 0,
    }
    this.units.push(u)
    this.byId.set(u.id, u)
    return u
  }

  event(type, u) {
    this.events.push({ id: this.nextId++, type, team: u.team, kind: u.kind, x: u.x, z: u.z, at: this.time })
  }

  canSee(team, p, sensor = 'sight') {
    return this.sensors[team].some(s => (s.x - p.x) ** 2 + (s.z - p.z) ** 2 <= DEFS[s.kind][sensor] ** 2)
  }

  updateVision() {
    this.sensors = [0, 1].map(team => this.units.filter(u => u.team === team && u.progress === 1))
    this.visible = new Set(this.units.filter(u => this.canSee(1 - u.team, u)).map(u => u.id))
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
    if (!commands.includes(type) || !Array.isArray(ids) || !ids.length || ids.length > this.resources[team].cap ||
        !ids.every(Number.isSafeInteger) || typeof append !== 'boolean') return 'Invalid order'
    if (pointOrders.includes(type) && !coords(x, z)) return 'Choose a point on the map'
    if (targetOrders.includes(type) && !Number.isSafeInteger(target)) return 'Choose a target'
    const own = [...new Set(ids)].map(id => this.byId.get(id)).filter(u => u && u.team === team && u.progress === 1)
    if (!own.length) return 'Select a completed unit'

    if (type === 'produce' || type === 'cancel' || type === 'rally') {
      const factories = own.filter(u => u.kind === 'factory')
      if (!factories.length) return 'Select a factory'
      if (type === 'produce') {
        if (!TRAIN.includes(kind)) return 'Invalid unit type'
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
      const error = canBuild({ units: this.units.filter(u => u.team === team || this.visible.has(u.id)) }, kind, x, z)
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
      actors = own.filter(u => DEFS[u.kind].damage && !(u.kind === 'artillery' && DEFS[subject.kind].air))
      if (!actors.length) return 'No weapon can hit that target'
      Object.assign(action, { target, x: subject.x, z: subject.z })
    } else {
      Object.assign(action, { x, z })
    }

    if (!actors.length) return 'Select a mobile unit'
    if (append && actors.some(u => u.orders.length >= MAX_QUEUE)) return 'Order queue full'
    const formation = ['move', 'attackMove', 'patrol'].includes(type)
    const columns = Math.ceil(Math.sqrt(actors.length))
    if (formation) actors.sort((a, b) => a.z - b.z || a.x - b.x)
    for (let i = 0; i < actors.length; i++) {
      const u = actors[i]
      const next = { ...action }
      if (formation) {
        const row = Math.floor(i / columns)
        const width = Math.min(columns, actors.length - row * columns)
        next.x = clamp(x + (i % columns - (width - 1) / 2) * 4, 0, WIDTH)
        next.z = clamp(z + (row - (Math.ceil(actors.length / columns) - 1) / 2) * 4, 0, HEIGHT)
      }
      if (!append) {
        u.orders = []
        u.route = null
        u.patrolStart = null
      }
      u.orders.push(next)
    }
    return null
  }

  go(u, dest, dt, reach = 0.35) {
    if (distance(u, dest) <= reach) return true
    const d = DEFS[u.kind]
    let route = u.route
    if (!route || route.version !== this.nav.version || distance(route.dest, dest) > 2) {
      const goal = { x: clamp(dest.x, d.radius, WIDTH - d.radius), z: clamp(dest.z, d.radius, HEIGHT - d.radius) }
      route = u.route = { dest: position(dest), version: this.nav.version, points: this.nav.path(u, goal) }
    }
    // Multiple vehicles often share a bridge approach. They can leave a
    // waypoint early when their next leg is clear instead of piling onto it.
    while (route.points.length) {
      const gap = distance(u, route.points[0])
      if (gap < 0.05 || (route.points.length > 1 && gap < 4 && this.nav.line(u, route.points[1], d.radius))) {
        route.points.shift()
      } else break
    }
    const p = route.points[0]
    if (!p) return true
    const step = Math.min(distance(p, u), d.speed * dt)
    u.yaw = direction(u, p)
    const next = { x: u.x + Math.sin(u.yaw) * step, z: u.z + Math.cos(u.yaw) * step }
    if (d.air || this.nav.clear(next, d.radius)) Object.assign(u, next)
    else {
      // Separation can nudge a moving unit against a wall. Slide around
      // its tangent before recomputing the route on the following tick.
      u.route = null
      for (const angle of [0.55, -0.55, 1.1, -1.1, 1.6, -1.6]) {
        const p = { x: u.x + Math.sin(u.yaw + angle) * step, z: u.z + Math.cos(u.yaw + angle) * step }
        if (this.nav.clear(p, d.radius)) {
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
        if (canBuild(this, order.kind, order.x, order.z)) return this.complete(u)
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
      r.metal = Math.min(r.metalCap, r.metal + amount)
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
        if (coords(p.x, p.z) && (d.air || this.nav.clear(p, d.radius))) return p
      }
    }
    return null
  }

  economy(team, dt, tasks) {
    const r = this.resources[team]
    let metal = 0, energy = 0, needM = 0, needE = 0
    r.count = 0
    for (const u of this.units) {
      if (u.team !== team) continue
      r.count++
      if (u.progress < 1) continue
      const d = DEFS[u.kind]
      metal += d.metalRate
      energy += d.energyRate
    }
    let availableSlots = r.cap - r.count
    for (const u of this.units) {
      if (u.team !== team || !u.queue.length || availableSlots <= 0) continue
      const d = DEFS[u.queue[0]]
      tasks.push({ target: u, rate: 1 / d.time, metal: d.metal, energy: d.energy, produce: true })
      if (u.production + dt / d.time >= 1) availableSlots--
    }
    for (const t of tasks) {
      needM += t.metal * t.rate
      needE += t.energy * t.rate
    }
    r.working = Math.min(1, needM ? (r.metal / dt + metal) / needM : 1, needE ? (r.energy / dt + energy) / needE : 1)
    r.metalRate = metal - needM
    r.energyRate = energy - needE
    for (const t of tasks) {
      const u = t.target
      const d = DEFS[u.kind]
      let amount = t.rate * dt * r.working
      if (t.produce) {
        amount = Math.min(1 - u.production, amount)
        u.production += amount
        if (u.production >= 1 - 1e-9) {
          const kind = u.queue[0]
          const p = this.exit(u, DEFS[kind], u.yaw)
          if (p) {
            const unit = this.add(kind, team, p.x, p.z, u.yaw)
            if (u.rally) unit.orders.push({ type: 'move', ...u.rally })
            this.event('built', unit)
            u.production = 0
            u.queue.shift()
            r.count++
          }
        }
      } else if (t.repair) {
        amount = Math.min(d.hp - u.hp, amount)
        u.hp += amount
      } else {
        amount = Math.min(1 - u.progress, amount)
        u.progress += amount
        u.hp = Math.min(d.hp, u.hp + amount * d.hp)
        if (amount > 0 && u.progress >= 1 - 1e-9) {
          u.progress = 1
          this.event('built', u)
        }
      }
      metal -= t.metal * amount / dt
      energy -= t.energy * amount / dt
    }
    r.metal = clamp(r.metal + dt * metal, 0, r.metalCap)
    r.energy = clamp(r.energy + dt * energy, 0, r.energyCap)
  }

  inRange(u, target) {
    const dx = target.x - u.x, dz = target.z - u.z
    const len2 = dx * dx + dz * dz
    if (len2 > (DEFS[u.kind].range + DEFS[target.kind].radius) ** 2) return false
    // Cliffs screen direct ground fire. Artillery arcs over their crests.
    if (!len2 || u.kind === 'artillery' || DEFS[u.kind].air || DEFS[target.kind].air) return true
    return !cliffs.some(p => {
      const t = ((p.x - u.x) * dx + (p.z - u.z) * dz) / len2
      return t > 0 && t < 1 && (u.x + t * dx - p.x) ** 2 + (u.z + t * dz - p.z) ** 2 < p.r ** 2
    })
  }

  acquire(u) {
    if (!DEFS[u.kind].damage) return null
    let best = null, score = Infinity
    for (const t of this.units) {
      if (t.team === u.team || !this.visible.has(t.id) || !this.inRange(u, t)) continue
      if (u.kind === 'artillery' && DEFS[t.kind].air) continue
      const rank = distance(u, t) + (DEFS[t.kind].damage ? 0 : 50)
      if (rank < score) {
        score = rank
        best = t
      }
    }
    return best
  }

  act(u, dt, tasks) {
    const d = DEFS[u.kind]
    if (u.kind === 'commander') u.hp = Math.min(d.hp, u.hp + 3 * dt)
    u.cooldown = Math.max(0, u.cooldown - dt)
    const order = u.orders[0]
    let enemy
    if (order?.type === 'attack') {
      const target = this.byId.get(order.target)
      if (!target || !this.visible.has(target.id)) {
        // Never track a hidden target. Continue only to its last known point.
        if (d.speed) u.orders[0] = { type: 'attackMove', ...position(order) }
        else this.complete(u)
      } else {
        Object.assign(order, position(target))
        if (this.inRange(u, target)) enemy = target
        else if (d.speed) this.go(u, target, dt)
      }
    }
    enemy ??= this.acquire(u)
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
    const endX = clamp(target.x + target.vx * aimTime, 0, WIDTH)
    const endZ = clamp(target.z + target.vz * aimTime, 0, HEIGHT)
    const x = u.x + Math.sin(u.turretYaw) * d.radius
    const z = u.z + Math.cos(u.turretYaw) * d.radius
    const air = DEFS[target.kind].air
    this.projectiles.push({
      id: this.nextId++, kind: u.kind, team: u.team, x, z, y: d.muzzle, startX: x, startZ: z,
      endX, endZ, air, elapsed: 0, duration: Math.max(0.1, Math.hypot(endX - x, endZ - z) / d.shellSpeed),
    })
    u.cooldown = d.reload
    this.event('fire', { kind: u.kind, team: u.team, x, z })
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
      for (const u of this.units) {
        const hit = DEFS[u.kind]
        if (u.team === p.team || hit.air !== p.air) continue
        const miss = distance(p, u) - hit.radius
        if (miss <= 0) u.hp -= d.damage
        else if (miss < d.splash) u.hp -= d.damage * (1 - miss / d.splash)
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
      if (d.air ? coords(p.x, p.z) : this.nav.clear(p, d.radius)) Object.assign(u, p)
    }
    for (let i = 0; i < movers.length; i++) {
      const a = movers[i], da = DEFS[a.kind]
      for (let j = 0; j < i; j++) {
        const b = movers[j], db = DEFS[b.kind]
        if (da.air !== db.air || Math.abs(a.x - b.x) > 5 || Math.abs(a.z - b.z) > 5) continue
        const overlap = da.radius + db.radius + 0.25 - distance(a, b)
        if (overlap <= 0) continue
        const yaw = distance(a, b) ? direction(b, a) : a.id
        const dx = Math.sin(yaw) * overlap * 0.5, dz = Math.cos(yaw) * overlap * 0.5
        push(a, dx, dz)
        push(b, -dx, -dz)
      }
    }
  }

  computer() {
    const bot = this.bot
    if (this.time < bot.next) return
    bot.next = this.time + 2
    const own = this.units.filter(u => u.team === 1 && u.progress === 1)
    const commander = own.find(u => u.kind === 'commander')
    if (!commander) return
    const issue = (u, action) => this.command(1, { ids: [u.id], ...action })
    const mix = ['scout', 'tank', 'tank', 'artillery', 'drone', 'tank', 'artillery', 'tank', 'drone']
    const factories = own.filter(u => u.kind === 'factory')
    for (const f of factories) {
      if (f.queue.length < 2) issue(f, { type: 'produce', kind: mix[bot.trained++ % mix.length] })
      if (!f.rally) issue(f, { type: 'rally', x: 158, z: 57 })
    }
    const enemies = this.units.filter(u => u.team === 0 && this.visible.has(u.id))
    const enemyLeader = enemies.find(u => u.kind === 'commander')
    if (enemyLeader) bot.lastSeen = position(enemyLeader)
    else if (bot.lastSeen && this.canSee(1, bot.lastSeen)) bot.lastSeen = null
    if (this.canSee(1, spawns[0])) bot.reachedBase = true
    const raid = enemies.find(u => distance(u, spawns[1]) < 36 && DEFS[u.kind].damage)
    if (!commander.orders.length && !raid) {
      const count = kind => own.filter(u => u.kind === kind).length
      const plan = []
      if (!factories.length) plan.push({ kind: 'factory', x: 185, z: 59 })
      if (count('extractor') < (this.time < 73 ? 2 : 3)) {
        for (const site of deposits.filter(p => distance(p, spawns[1]) < 45).sort((a, b) => distance(a, commander) - distance(b, commander))) {
          plan.push({ kind: 'extractor', ...position(site) })
        }
      }
      if (this.time > 14 && count('generator') < 2) plan.push({ kind: 'generator', x: 179, z: 41 })
      if (this.time > 32 && count('turret') < 2) plan.push({ kind: 'turret', x: 162, z: 36 })
      if (this.time > 105 && factories.length < 2) plan.push({ kind: 'factory', x: 177, z: 78 })
      const site = plan.find(p => !canBuild(this, p.kind, p.x, p.z))
      if (site) issue(commander, { type: 'build', ...site })
      else {
        const damaged = own.find(u => u !== commander && u.hp < DEFS[u.kind].hp && distance(commander, u) < 25)
        if (damaged) issue(commander, { type: 'repair', target: damaged.id })
        else if (distance(commander, spawns[1]) > 6) issue(commander, { type: 'move', ...spawns[1] })
      }
    }
    const reserve = own.filter(u => u.kind !== 'commander' && DEFS[u.kind].speed && DEFS[u.kind].damage &&
      (!u.orders.length || u.orders[0].type === 'move'))
    if (raid) {
      for (const u of reserve) issue(u, { type: 'attackMove', ...position(raid) })
    } else if (this.time >= bot.wave && reserve.length >= 3) {
      const force = reserve.slice(0, Math.min(4 + bot.waveCount * 2, 14))
      // If the opposing base has fallen but its commander escaped, track
      // sightings and sweep the map instead of reading its hidden location.
      const sweep = (bot.waveCount * 7) % 20
      const goal = bot.lastSeen || (!bot.reachedBase && spawns[0]) || enemies[0] ||
        { x: 22 + 44 * (sweep % 5), z: 20 + 40 * Math.floor(sweep / 5) }
      this.command(1, { ids: force.map(u => u.id), type: 'attackMove', ...position(goal) })
      bot.waveCount++
      bot.wave = this.time + 42
    }
  }

  step(dt) {
    if (this.winner !== null || !Number.isFinite(dt) || dt <= 0) return
    this.time += dt
    this.events = this.events.filter(e => this.time - e.at <= 0.4)
    this.wrecks = this.wrecks.filter(w => this.time - w.at < 240)
    if (this.bot) this.computer()
    const tasks = [[], []]
    for (const u of this.units) {
      if (u.progress < 1 || u.hp <= 0) continue
      const x = u.x, z = u.z
      this.act(u, dt, tasks[u.team])
      u.vx = (u.x - x) / dt
      u.vz = (u.z - z) / dt
    }
    this.separate()
    for (let team = 0; team <= 1; team++) this.economy(team, dt, tasks[team])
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
      const { id, kind, x, z, yaw, turretYaw, hp, progress } = u
      units.push({
        id, kind, team: u.team, x, z, yaw, turretYaw, hp, progress,
        queue: own ? [...u.queue] : [], production: own ? u.production : 0,
        orders: own ? u.orders.map(o => ({ ...o })) : [],
        ...(own && u.rally ? { rally: { ...u.rally } } : {}),
      })
    }
    return {
      time: this.time, winner: this.winner, resources: { ...this.resources[team] }, units, contacts,
      projectiles: this.projectiles.filter(p => p.team === team || this.canSee(team, p))
        .map(({ id, kind, team, x, z, y }) => ({ id, kind, team, x, z, y })),
      wrecks: this.wrecks.filter(w => this.canSee(team, w)).map(({ at, ...w }) => w),
      events: this.events.filter(e => e.team === team || this.canSee(team, e)).map(({ at, ...e }) => e),
    }
  }
}
