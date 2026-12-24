// Compact match updates. The first message carries the whole view. Later ones
// carry only what changed, with numbers as small differences in fixed steps.
const NUMBERS = [
  ['x', 100], ['z', 100], ['yaw', 200], ['turretYaw', 200], ['hp', 10], ['shield', 10], ['progress', 1000],
  ['xp', 1], ['rank', 1], ['kills', 1], ['production', 1000], ['metalRate', 10], ['energyRate', 10],
]
const EXTRA = 1 << NUMBERS.length
const tidy = (value, places = 100) => Math.round(value * places) / places
// Orders, queues and other irregular fields travel as one JSON value.
function extras(u) {
  if (!u.orders.length && !u.queue.length && !u.rally && u.enabled === undefined && u.selfDefense === undefined) return ''
  const orders = u.orders.map(o => o.x === undefined ? o : { ...o, x: tidy(o.x, 10), z: tidy(o.z, 10) })
  return JSON.stringify([orders, u.queue, u.rally, u.enabled, u.selfDefense])
}

export class Encoder {
  units = new Map()
  lists = {}

  encode(snapshot) {
    const { units, resources, projectiles, wrecks, contacts, events, mapId, factions, tech, time, winner } = snapshot
    const changed = [], seen = new Map()
    for (const u of units) {
      const last = this.units.get(u.id)
      const next = NUMBERS.map(([key, scale]) => u[key] === undefined ? null : Math.round(u[key] * scale))
      const extra = extras(u)
      seen.set(u.id, { next, extra })
      if (!last) {
        changed.push([u.id, u.kind, u.team, next, extra ? JSON.parse(extra) : 0])
        continue
      }
      let mask = 0
      const values = []
      for (let i = 0; i < next.length; i++) {
        if (next[i] === last.next[i]) continue
        mask |= 1 << i
        // A field can appear once a structure is finished, so send it whole.
        values.push(next[i] === null || last.next[i] === null ? [next[i]] : next[i] - last.next[i])
      }
      if (extra !== last.extra) {
        mask |= EXTRA
        values.push(extra ? JSON.parse(extra) : 0)
      }
      if (mask) changed.push([u.id, mask, ...values])
    }
    const gone = []
    for (const id of this.units.keys()) if (!seen.has(id)) gone.push(id)
    this.units = seen
    const message = {
      t: tidy(time, 1000), w: winner, u: changed, g: gone,
      r: Object.values(resources).map(value => tidy(value)),
      p: projectiles.map(p => [p.id, p.kind, p.team, tidy(p.x, 10), tidy(p.z, 10), tidy(p.y, 10)]),
      e: events.map(e => ({ ...e, x: tidy(e.x, 10), z: tidy(e.z, 10) })),
    }
    // These rarely change between two updates.
    const steady = {
      wrecks: wrecks.map(w => ({ ...w, x: tidy(w.x), z: tidy(w.z), metal: tidy(w.metal, 1) })), contacts,
      tech: { ...tech, progress: tidy(tech.progress, 1000) }, setup: { mapId, factions, keys: Object.keys(resources) },
    }
    for (const [key, value] of Object.entries(steady)) {
      const text = JSON.stringify(value)
      if (this.lists[key] === text) continue
      this.lists[key] = text
      message[key] = value
    }
    return message
  }
}

export class Decoder {
  units = new Map()
  steady = {}

  decode(message) {
    for (const id of message.g) this.units.delete(id)
    for (const row of message.u) {
      if (typeof row[1] === 'string') {
        const [id, kind, team, numbers, extra] = row
        this.units.set(id, this.unit({ id, kind, team }, numbers, extra))
        continue
      }
      const [id, mask, ...values] = row
      const last = this.units.get(id), numbers = [...last.numbers]
      let i = 0
      for (let bit = 0; bit < NUMBERS.length; bit++) {
        if (!(mask & 1 << bit)) continue
        const value = values[i++]
        numbers[bit] = Array.isArray(value) ? value[0] : numbers[bit] + value
      }
      this.units.set(id, this.unit(last.view, numbers, mask & EXTRA ? values[i] : last.extra))
    }
    for (const key of ['wrecks', 'contacts', 'tech', 'setup']) if (key in message) this.steady[key] = message[key]
    const { wrecks, contacts, tech, setup } = this.steady
    return {
      mapId: setup.mapId, factions: setup.factions, tech, wrecks, contacts, time: message.t, winner: message.w,
      resources: Object.fromEntries(setup.keys.map((key, i) => [key, message.r[i]])),
      units: Array.from(this.units.values(), u => u.view),
      projectiles: message.p.map(([id, kind, team, x, z, y]) => ({ id, kind, team, x, z, y })),
      events: message.e,
    }
  }

  unit({ id, kind, team }, numbers, extra) {
    const view = { id, kind, team }
    NUMBERS.forEach(([key, scale], i) => { if (numbers[i] !== null) view[key] = numbers[i] / scale })
    const [orders, queue, rally, enabled, selfDefense] = extra || [[], []]
    Object.assign(view, { orders, queue })
    if (rally) view.rally = rally
    if (enabled !== undefined && enabled !== null) view.enabled = enabled
    if (typeof selfDefense === 'boolean') view.selfDefense = selfDefense
    return { view, numbers, extra }
  }
}
