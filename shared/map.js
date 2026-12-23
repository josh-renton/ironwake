import { FRONTIER } from './frontier.js'

// A map is immutable match data. Each room can use a different battlefield
// without changing collision checks or navigation in any other room.
const halfWidth = 8.5

// Collision checks only look at the cliffs filed under the cell they fall in.
const BUCKET = 16, REACH = 8

export function defineMap(config) {
  const { WIDTH, HEIGHT, riverX, riverWidth, crossings, spawn, island, causeway } = config
  // A half turn maps every deposit, ridge and starting position onto its twin.
  function mirror(points) {
    return points.concat(points.map(p => ({ ...p, x: WIDTH - p.x, z: HEIGHT - p.z })))
  }
  const spawns = mirror([spawn])
  const deposits = mirror(config.deposits.map(([x,z]) => ({x,z})).concat(
    config.rich.map(([x,z]) => ({x,z,rich:true}))))
  const cliffs = mirror(config.cliffs.map(([x,z,r]) => ({x,z,r})))

  const columns = Math.ceil(WIDTH/BUCKET)+1, rows = Math.ceil(HEIGHT/BUCKET)+1
  const buckets = Array.from({length:columns*rows}, () => [])
  for (const p of cliffs) {
    const r = p.r+REACH
    for (let j=Math.max(0,Math.floor((p.z-r)/BUCKET)); j<rows && j*BUCKET<=p.z+r; j++)
      for (let i=Math.max(0,Math.floor((p.x-r)/BUCKET)); i<columns && i*BUCKET<=p.x+r; i++) buckets[j*columns+i].push(p)
  }

  // True when a cliff stands between two points.
  function screened(a,b) {
    const dx=b.x-a.x, dz=b.z-a.z, len2=dx*dx+dz*dz
    if (!len2) return false
    const cell = v => Math.max(0,Math.floor(v/BUCKET))
    for (let j=cell(Math.min(a.z,b.z)); j<=Math.min(rows-1,cell(Math.max(a.z,b.z))); j++) {
      for (let i=cell(Math.min(a.x,b.x)); i<=Math.min(columns-1,cell(Math.max(a.x,b.x))); i++) {
        for (const p of buckets[j*columns+i]) {
          const t=((p.x-a.x)*dx+(p.z-a.z)*dz)/len2
          if (t>0 && t<1 && (a.x+t*dx-p.x)**2+(a.z+t*dz-p.z)**2 < p.r**2) return true
        }
      }
    }
    return false
  }

  function shore(x,z) {
    const d = Math.abs(x - riverX(z))
    let edge = d - riverWidth(z)
    if (island) edge = Math.max(edge, island(z) - d)
    if (causeway) edge = Math.max(edge, causeway - Math.abs(z - HEIGHT/2))
    return edge
  }

  // Span each channel separately. The inside edge of a split crossing should
  // end on the island, leaving its interior open for structures and resources.
  const spans = []
  const down = n => Math.floor(n * 2) / 2
  const up = n => Math.ceil(n * 2) / 2
  for (const z of crossings) {
    let left = Infinity, right = -Infinity, innerLeft = -Infinity, innerRight = Infinity
    for (let v=z-halfWidth; v<=z+halfWidth; v+=.125) {
      const c = riverX(v), r = riverWidth(v) + 2.15
      left = Math.min(left, c - r)
      right = Math.max(right, c + r)
      if (island) {
        innerLeft = Math.max(innerLeft, c - island(v) + 2.15)
        innerRight = Math.min(innerRight, c + island(v) - 2.15)
      }
    }
    if (island && innerLeft < innerRight) {
      spans.push({z,left:down(left),right:up(innerLeft)}, {z,left:down(innerRight),right:up(right)})
    } else spans.push({z,left:down(left),right:up(right)})
  }

  // Hovercraft skim over water but still need clear ground between cliffs.
  function blocked(x,z,r=0,hover=false) {
    if (x<r || z<r || x>WIDTH-r || z>HEIGHT-r) return true
    if (!hover && shore(x,z)<r && !crossings.some(c=>Math.abs(z-c)<=halfWidth-r)) return true
    const near = r<=REACH ? buckets[Math.floor(z/BUCKET)*columns+Math.floor(x/BUCKET)] : cliffs
    return near.some(p=> (x-p.x)**2+(z-p.z)**2 < (r+p.r)**2)
  }

  return { theme:config.id, ...config, spawns, deposits, cliffs, shore, blocked, screened, spans, halfWidth }
}

const talus = defineMap({
  id:'talus', name:'Talus Pass', wind:1, WIDTH:220, HEIGHT:160,
  description:'Three bridges connect pine valleys. Seize the middle crossing or raid along the banks.',
  spawn:{x:50,z:110},
  crossings:[35,80,125],
  riverX:z=>110 - 22 * Math.sin((z - 80) * .041) - 2.5 * Math.sin((z - 80) * .145),
  riverWidth:z=>7.6 + 1.35 * Math.cos((z - 80) * .22) + .65 * Math.cos((z - 80) * .54),
  deposits:[
    [27,113],[69,121],[59,83],[18,79],[74,92],[49,144],
    [108,112],[93,43],[22,21],[55,31],[101,68],[70,13]
  ],
  rich:[],
  cliffs:[
    [7,96,9],[11,106,6],[6,116,8],[4,132,10],[19,143,9],[30,138,6],
    [37,79,7],[28,73,6],[44,75,5],[69,63,9],[76,61,5],
    [63,140,6],[71,146,9],[87,155,8],[15,44,9],[6,40,6],
    [108,135,8],[115,140,6],[130,104,8],[121,101,5],
    [38,14,7],[45,9,5],[86,20,7],[103,7,10]
  ],
})

// A glacial island divides a long fjord. Both island routes expose armies to
// fire from the other shore. The outside bridges lead to wider battle lanes.
const shelf = z => Math.max(0, Math.min(1, (64 - Math.abs(z-112)) / 24))
const frost = defineMap({
  id:'frost', name:'Frostfall', wind:1.25, WIDTH:308, HEIGHT:224,
  description:'High winds power the snowfields. Hold the rich island or bypass it on the outer bridges.',
  spawn:{x:58,z:166},
  crossings:[28,84,140,196],
  riverX:z=>154 + 10*Math.sin((z-112)*.031) + 5*Math.sin((z-112)*.075),
  riverWidth:z=>12 + 22*shelf(z) + 2*Math.cos((z-112)*.13) + .6*Math.cos((z-112)*.37),
  island:z=>23*shelf(z)-2 + Math.cos((z-112)*.21),
  deposits:[
    [35,169],[77,177],[67,139],[90,148],[48,205],[12,133],
    [88,202],[19,70],[47,93],[52,32],[26,17],[72,59],
    [103,39],[102,99],[132,172],[111,213],[105,69]
  ],
  rich:[[139,100],[155,98],[109,119]],
  cliffs:[
    [4,162,12],[15,162,6],[15,154,7],[20,143,6],[24,137,5],
    [15,180,8],[22,186,8],[30,191,6],[34,196,4],
    [37,132,7],[44,132,6],[49,129,5],
    [64,197,5],[72,201,6],[77,209,7],[77,221,8],
    [96,170,5],[102,164,8],[108,161,5],
    [93,134,7],[89,127,6],[82,120,8],[75,118,4],
    [40,108,8],[29,106,10],[18,102,7],[8,97,10],
    [20,50,9],[28,52,7],[34,57,5],[68,36,5],[74,25,9],[75,14,7],
    [64,80,8],[73,83,5],[86,71,8],[91,67,6],
    [110,12,8],[117,8,6],[118,52,8],[104,55,6],
    [148,113,4.5],[136,222,8]
  ],
})

// A broad, dry saddle joins the two sides of the desert without a bridge.
// The upper and lower arms taper towards that saddle behind rings of mesas.
const ember = defineMap({
  id:'ember', name:'Ember Rift', wind:.8, WIDTH:396, HEIGHT:288,
  description:'A dry pass cuts through sandstone mesas. Flank across four bridges to mine the outer basins.',
  spawn:{x:62,z:220},
  crossings:[32,88,200,256],
  causeway:23,
  riverX:z=>198 + 33*Math.sin((z-144)*.031) + 8*Math.sin((z-144)*.087),
  riverWidth:z=>(10.5+3*Math.cos((z-144)*.104)+1.4*Math.cos((z-144)*.23))
    * Math.max(0,Math.min(1,(Math.abs(z-144)-22)/16)),
  deposits:[
    [39,223],[81,231],[71,193],[96,201],[18,184],[20,259],
    [78,271],[113,232],[133,193],[122,158],[61,152],
    [22,135],[24,100],[68,82],[19,29],[74,24],[99,53],
    [130,82],[136,39],[154,104],[168,180],[170,225],[144,270]
  ],
  rich:[[180,142],[201,133],[153,58],[126,116]],
  cliffs:[
    [10,214,10],[17,204,8],[23,201,5],[32,190,6],
    [24,232,6],[32,244,8],[43,250,5],
    [43,186,7],[53,181,6],[59,178,4],
    [93,184,8],[101,188,6],[97,242,6],[87,248,8],[78,249,5],
    [114,219,5],[120,213,6],[130,208,5],
    [52,273,8],[62,282,6],[119,267,8],[121,257,6],[127,249,5],
    [146,244,8],[156,238,5],[193,279,9],[205,281,7],
    [13,164,9],[29,166,6],[40,159,6],[48,152,5],
    [79,145,7],[86,149,8],[91,158,6],[100,164,5],
    [144,153,7],[150,164,9],[161,167,7],[165,158,6],
    [171,128,6],[181,122,5],[190,114,6],[185,106,5],
    [117,101,6],[106,97,9],[97,99,6],[91,110,5],
    [12,72,10],[22,65,7],[39,98,7],[48,102,6],[53,112,9],
    [64,46,9],[55,42,6],[47,37,5],[90,12,7],[103,19,5],
    [119,63,6],[130,59,7],[137,53,5],[152,19,9],[161,11,7]
  ],
})

// The frontier maps are laid out by scripts/make-maps.mjs, which reads these
// outlines and writes the ridges, deposits and roads to frontier.js.
const ramp = (v,from,to) => Math.max(0,Math.min(1,(v-from)/(to-from)))
const crown = z => 1-ramp(Math.abs(z-432),110,172)
export const OUTLINES = [
  {
    id:'greyfen', theme:'talus', name:'Greyfen Reach', wind:1.05, WIDTH:616, HEIGHT:448,
    description:'Wide wooded lowlands with five river bridges. Expand early, then choose which crossings to hold.',
    spawn:{x:84,z:352}, crossings:[56,140,224,308,392],
    riverX:z=>308 + 52*Math.sin((z-224)*.0142) + 9*Math.sin((z-224)*.052),
    riverWidth:z=>13 + 2.6*Math.cos((z-224)*.07) + 1.1*Math.cos((z-224)*.19),
  },
  {
    id:'sable', theme:'ember', name:'Sable Expanse', wind:.9, WIDTH:880, HEIGHT:640,
    description:'A vast dusk desert. Armies meet at the broad dry pass while raiders slip over the far bridges.',
    spawn:{x:104,z:520}, crossings:[70,180,460,570], causeway:38,
    palette:[0xc79a83,0x60404a,0x94655a,0x4a3540,0xd2b39d], chart:[[122,86,82],[38,78,98],[74,48,58],[186,140,120]],
    riverX:z=>440 + 84*Math.sin((z-320)*.0118) + 13*Math.sin((z-320)*.041),
    riverWidth:z=>(16+4*Math.cos((z-320)*.05)+1.6*Math.cos((z-320)*.17))*ramp(Math.abs(z-320),37,64),
  },
  {
    id:'crown', theme:'frost', name:'Hollow Crown', wind:1.35, WIDTH:1188, HEIGHT:864,
    description:'The largest battlefield. A great frozen island holds the richest metal, far from either base.',
    spawn:{x:132,z:712}, crossings:[80,208,364,500,656,784],
    riverX:z=>594 + 66*Math.sin((z-432)*.0102) + 11*Math.sin((z-432)*.034),
    riverWidth:z=>17 + 62*crown(z) + 2.4*Math.cos((z-432)*.08),
    island:z=>61*crown(z)-2 + 1.6*Math.cos((z-432)*.11),
  },
]
const layout = { deposits:[], rich:[], cliffs:[], tracks:[], groves:[] }
const frontier = OUTLINES.map(outline => defineMap({ ...outline, ...(FRONTIER[outline.id] ?? layout) }))

export const MAPS = Object.fromEntries([talus, frost, ember, ...frontier].map(map => [map.id, map]))
// Retain the original map's named exports for callers without a map choice.
export const { WIDTH, HEIGHT, spawns, crossings, riverX, riverWidth, shore, blocked, cliffs, deposits } = talus
