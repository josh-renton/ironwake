import { MAPS } from './map.js'

export const DIFFICULTIES = {
  practice: {
    name: 'Practice', description: 'The enemy stays put and holds fire, even when attacked. Take as long as you like.',
    firstWave: Infinity,
  },
  easy: {
    name: 'Easy', description: 'Three minutes to prepare, then small, infrequent raids. The enemy starts research later.',
    firstWave: 180, interval: 90, initialSize: 2, growth: 1, maxSize: 5,
    thinkTime: 4, researchAfter: 240, armyLimit: 9,
  },
  normal: {
    name: 'Normal', description: 'Raids start after about a minute and grow as the enemy expands and researches.',
    firstWave: 52, interval: 42, initialSize: 4, growth: 2, maxSize: 14,
    thinkTime: 2, researchAfter: 0, armyLimit: Infinity,
  },
  hard: {
    name: 'Hard', description: 'Expect an attack after about 30 seconds, then larger, more frequent waves.',
    firstWave: 30, interval: 26, initialSize: 6, growth: 3, maxSize: 18,
    thinkTime: 1, researchAfter: 0, armyLimit: Infinity,
  },
}

export const BUILD = ['extractor', 'generator', 'factory', 'turret', 'radar', 'lab', 'wind', 'depot', 'converter', 'fusion']
export const TRAIN = ['scout', 'tank', 'artillery', 'drone', 'engineer', 'flak', 'walker', 'lancer', 'bomber', 'colossus']

export const TECH = {
  2: {
    name: 'Mechanization', metal: 230, energy: 490, time: 24,
    description: 'Unlock assault units, Lancer railguns and energy-to-metal converters.',
  },
  3: {
    name: 'Fusion', metal: 455, energy: 1150, time: 36,
    description: 'Unlock Tempest bombers, heavy siege units and fusion reactors.',
  },
}

// Factions share a common arsenal. Swaps replace a design with one of their own.
export const FACTIONS = {
  combine: {
    name: 'Halden Combine', short: 'Halden', swaps: {}, plating: 0.15, salvage: 1.5, shield: 0,
    description: 'Armor plating absorbs 15% of all damage. Wrecks yield 50% more metal.',
  },
  array: {
    name: 'Vesper Array', short: 'Vesper', plating: 0, salvage: 1, shield: 0.2,
    swaps: { tank: 'skiff', walker: 'arc', colossus: 'prism' },
    description: 'Mobile units carry recharging shields. Skiffs and Arcs hover across rivers.',
  },
}
export const isFaction = id => typeof id === 'string' && Object.hasOwn(FACTIONS, id)
export const swap = (faction, kind) => FACTIONS[faction].swaps[kind] ?? kind
export const roster = faction => TRAIN.map(kind => swap(faction, kind))
export const maxShield = (faction, kind) => DEFS[kind].speed ? DEFS[kind].hp * FACTIONS[faction].shield : 0
// Shields recover a tenth of their strength per second after a quiet spell.
export const SHIELD_DELAY = 6

export function researchSpeed(labs) {
  return labs > 0 ? 1 + 0.5 * Math.min(2, labs - 1) : 0
}

export const RANKS = [
  { name: 'Recruit', xp: 0, description: 'Earn 1 XP per damage dealt and 100 XP per kill.' },
  { name: 'Veteran', xp: 240, description: '+8% damage and 5% shorter reloads.' },
  { name: 'Elite', xp: 660, description: '+16% damage and 10% shorter reloads.' },
  { name: 'Ace', xp: 1400, description: '+24% damage and 15% shorter reloads.' },
]

// Distances are in world units, all durations in simulation seconds.
const defaults = {
  hp: 1, radius: 1, metal: 0, energy: 0, time: 0, sight: 20, range: 0, speed: 0,
  damage: 0, reload: 0, splash: 0, radar: 0, metalRate: 0, energyRate: 0,
  builder: false, air: false, armored: false, hover: false, tier: 1,
}
export const DEFS = {
  commander: {
    name: 'Commander', description: 'Builds, repairs and recovers wrecks. Protect this unit to stay in the fight.',
    hp: 2400, radius: 2.1, speed: 5.5, sight: 33, range: 20, damage: 78, reload: 1.15,
    shellSpeed: 40, splash: 2, muzzle: 3, builder: true, armored: true, metalRate: 3, energyRate: 8,
  },
  scout: {
    name: 'Strider', description: 'Fast recon vehicle with extended vision and a rapid-fire cannon.',
    hp: 180, radius: 1.2, speed: 11, sight: 42, range: 15, damage: 12, reload: 0.55,
    shellSpeed: 49, muzzle: 1.2, metal: 65, energy: 120, time: 5,
  },
  tank: {
    name: 'Bastion', description: 'Armored front-line tank with a heavy direct-fire cannon.',
    hp: 460, radius: 1.6, speed: 6.5, sight: 27, range: 19, damage: 54, reload: 1.55,
    shellSpeed: 39, splash: 1.8, muzzle: 1.6, metal: 125, energy: 220, time: 10, armored: true,
  },
  artillery: {
    name: 'Longbow', description: 'Long-range shells blast groups of ground targets. Needs a spotter at full range.',
    hp: 240, radius: 1.6, speed: 4.8, sight: 24, range: 40, damage: 132, reload: 3.45,
    shellSpeed: 27, splash: 5.5, muzzle: 2.1, metal: 210, energy: 370, time: 15, groundOnly: true,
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
  flak: {
    name: 'Kite', description: 'Mobile anti-air battery. Flak bursts hit groups of aircraft. Cannot engage ground targets.',
    hp: 325, radius: 1.55, speed: 7.2, sight: 34, range: 31, damage: 48, reload: 0.65,
    shellSpeed: 71, splash: 3.8, muzzle: 2.5, metal: 110, energy: 175, time: 8, airOnly: true,
  },
  walker: {
    name: 'Atlas', description: 'Armored assault walker. A short-range blast breaks up packed ground formations.',
    tier: 2, hp: 1050, radius: 2, speed: 5.2, sight: 27, range: 16, damage: 87, reload: 1.3,
    shellSpeed: 46, splash: 3.4, muzzle: 3.8, metal: 245, energy: 420, time: 16, armored: true, groundOnly: true,
  },
  lancer: {
    name: 'Lancer', description: 'Fragile railgun with long reach. Deals double damage to armor, including Commanders.',
    tier: 2, hp: 235, radius: 1.5, speed: 7.5, sight: 28, range: 30, damage: 86, reload: 2.6,
    shellSpeed: 105, muzzle: 1.2, metal: 185, energy: 340, time: 13, armorBonus: 2, groundOnly: true,
  },
  bomber: {
    name: 'Tempest', description: 'Heavy bomber with wide ground splash. Escort it past air defenses.',
    tier: 3, hp: 515, radius: 1.85, speed: 10, sight: 34, range: 12, damage: 173, reload: 3.25,
    shellSpeed: 33, splash: 6.5, muzzle: 4.5, metal: 310, energy: 690, time: 20, air: true, groundOnly: true,
  },
  colossus: {
    name: 'Colossus', description: 'Slow armored siege tank. Twin cannons fire two shells per volley at ground targets.',
    tier: 3, hp: 1810, radius: 2.45, speed: 3.5, sight: 31, range: 25, damage: 112, reload: 2.5,
    shellSpeed: 43, splash: 2.9, muzzle: 2.1, metal: 465, energy: 860, time: 27,
    armored: true, groundOnly: true, twin: true,
  },
  skiff: {
    name: 'Skiff', description: 'Hovering skirmisher that crosses rivers. Quick and shielded, but lightly built.',
    hp: 420, radius: 1.5, speed: 8.2, sight: 28, range: 18, damage: 46, reload: 1.25,
    shellSpeed: 48, splash: 1.4, muzzle: 1.5, metal: 120, energy: 235, time: 9.5, hover: true,
  },
  arc: {
    name: 'Arc', description: 'Hovering coil carrier. Wide discharges scorch clustered ground units at close range.',
    tier: 2, hp: 650, radius: 1.8, speed: 7, sight: 28, range: 14, damage: 62, reload: 1.05,
    shellSpeed: 70, splash: 4.4, muzzle: 2.6, metal: 235, energy: 455, time: 15.5, groundOnly: true, hover: true,
  },
  prism: {
    name: 'Prism', description: 'Crystal siege platform. A long beam deals 60% more damage to armor. Guard it up close.',
    tier: 3, hp: 1550, radius: 2.3, speed: 4.2, sight: 32, range: 34, damage: 215, reload: 2.9,
    shellSpeed: 120, splash: 1.6, muzzle: 3.9, metal: 450, energy: 940, time: 27,
    groundOnly: true, armorBonus: 1.6,
  },
  extractor: {
    name: 'Extractor', description: 'Harvests 6 metal per second on a normal deposit or 10 on a rich deposit.',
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
  lab: {
    name: 'Research Lab', description: 'Enables research. A second and third lab each add 50% of the base research speed.',
    hp: 1040, radius: 3.8, metal: 190, energy: 270, time: 12,
  },
  wind: {
    name: 'Wind turbine', description: 'Generates power as the wind rises and falls. Output varies by battlefield.',
    hp: 370, radius: 2.4, metal: 55, energy: 95, time: 5,
  },
  depot: {
    name: 'Depot', description: 'Stores an extra 1,000 metal and 2,000 energy. Excess stock is lost if destroyed.',
    hp: 920, radius: 3.2, metal: 90, energy: 150, time: 7, metalStorage: 1000, energyStorage: 2000,
  },
  converter: {
    name: 'Converter', description: 'Turns 36 surplus energy into 4 metal per second. Pauses when storage fills or power is needed elsewhere.',
    tier: 2, hp: 620, radius: 3.2, metal: 145, energy: 180, time: 9, conversionCost: 36, conversionYield: 4,
  },
  fusion: {
    name: 'Fusion reactor', description: 'Supplies a steady 95 energy per second. Can feed multiple converters.',
    tier: 3, hp: 1250, radius: 4, metal: 390, energy: 620, time: 23, energyRate: 95,
  },
}
for (const [kind, stats] of Object.entries(DEFS)) DEFS[kind] = { ...defaults, ...stats }

export function canBuild(snapshot, kind, x, z) {
  if (!BUILD.includes(kind)) return 'Choose a structure'
  const { radius, tier } = DEFS[kind]
  if ((snapshot.tech?.tier ?? 1) < tier) return 'Research ' + TECH[tier].name + ' first'
  const { blocked, shore, deposits } = MAPS[snapshot.mapId ?? 'talus']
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
