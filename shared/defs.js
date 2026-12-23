import { blocked, deposits, shore } from './map.js'

export const BUILD = ['extractor', 'generator', 'factory', 'turret', 'radar']
export const TRAIN = ['scout', 'tank', 'artillery', 'drone', 'engineer']

// Distances are in world units, all durations in simulation seconds.
const defaults = {
  hp: 1, radius: 1, metal: 0, energy: 0, time: 0, sight: 20, range: 0, speed: 0,
  damage: 0, reload: 0, splash: 0, radar: 0, metalRate: 0, energyRate: 0,
  builder: false, air: false,
}
export const DEFS = {
  commander: {
    name: 'Commander', description: 'Builds, repairs and recovers wrecks. Protect this unit to stay in the fight.',
    hp: 2400, radius: 2.1, speed: 5.5, sight: 33, range: 20, damage: 78, reload: 1.15,
    shellSpeed: 40, splash: 2, muzzle: 3, builder: true, metalRate: 3, energyRate: 8,
  },
  scout: {
    name: 'Strider', description: 'Fast recon vehicle with extended vision and a rapid-fire cannon.',
    hp: 180, radius: 1.2, speed: 11, sight: 42, range: 15, damage: 12, reload: 0.55,
    shellSpeed: 49, muzzle: 1.2, metal: 65, energy: 120, time: 5,
  },
  tank: {
    name: 'Bastion', description: 'Armored front-line tank with a heavy direct-fire cannon.',
    hp: 460, radius: 1.6, speed: 6.5, sight: 27, range: 19, damage: 54, reload: 1.55,
    shellSpeed: 39, splash: 1.8, muzzle: 1.6, metal: 125, energy: 220, time: 10,
  },
  artillery: {
    name: 'Longbow', description: 'Long-range shells blast groups of ground targets. Needs a spotter at full range.',
    hp: 240, radius: 1.6, speed: 4.8, sight: 24, range: 40, damage: 132, reload: 3.45,
    shellSpeed: 27, splash: 5.5, muzzle: 2.1, metal: 210, energy: 370, time: 15,
  },
  drone: {
    name: 'Wasp', description: 'Airborne gunship that can raid across rivers and cliffs.',
    hp: 230, radius: 1.35, speed: 12.5, sight: 31, range: 17, damage: 22, reload: 0.8,
    shellSpeed: 45, muzzle: 4.3, metal: 140, energy: 290, time: 11, air: true,
  },
  engineer: {
    name: 'Engineer', description: 'Mobile builder that can assist construction, repair allies and salvage wrecks.',
    hp: 255, radius: 1.25, speed: 7.5, sight: 25, builder: true, metal: 90, energy: 160, time: 7,
  },
  extractor: {
    name: 'Extractor', description: 'Build on a metal deposit to harvest 6 metal per second.',
    hp: 750, radius: 3, metal: 85, energy: 160, time: 7, metalRate: 6,
  },
  generator: {
    name: 'Generator', description: 'Supplies 24 energy per second for production, construction and repairs.',
    hp: 670, radius: 3.2, metal: 100, energy: 90, time: 7, energyRate: 24,
  },
  factory: {
    name: 'Vehicle factory', description: 'Assembles ground units and gunships. Set a rally point to deploy reinforcements.',
    hp: 1650, radius: 5.7, metal: 310, energy: 510, time: 20, sight: 26,
  },
  turret: {
    name: 'Sentry turret', description: 'Stationary defense that fires on nearby ground and air targets.',
    hp: 890, radius: 2.15, metal: 170, energy: 330, time: 13, sight: 32,
    range: 26, damage: 60, shellSpeed: 46, reload: 1.2, splash: 1.5, muzzle: 2.7,
  },
  radar: {
    name: 'Radar', description: 'Reveals distant contacts on the minimap within a 70-unit radius.',
    hp: 410, radius: 2.2, metal: 90, energy: 210, time: 8, radar: 70,
  },
}
for (const [kind, stats] of Object.entries(DEFS)) DEFS[kind] = { ...defaults, ...stats }

export function canBuild(snapshot, kind, x, z) {
  if (!BUILD.includes(kind)) return 'Choose a structure'
  const { radius } = DEFS[kind]
  if (!Number.isFinite(x) || !Number.isFinite(z) || blocked(x, z, radius + 0.5)) return 'Needs clear, level ground'
  if (shore(x, z) < radius + 0.5) return 'Keep river crossings clear'
  const onDeposit = deposits.some(p => Math.hypot(p.x - x, p.z - z) < (kind === 'extractor' ? 0.5 : radius + 2.8))
  if (kind === 'extractor' && !onDeposit) return 'Place on a metal deposit'
  if (kind !== 'extractor' && onDeposit) return 'Keep metal deposits clear'
  for (const u of snapshot.units) {
    const d = DEFS[u.kind]
    if (!d.speed && Math.hypot(u.x - x, u.z - z) < radius + d.radius + 1) return 'Too close to another structure'
  }
  return null
}
