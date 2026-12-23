import * as THREE from 'three'

const TAU = Math.PI * 2
const ivory = 0xe2e9ef, silver = 0xa4b7c8, steel = 0x526577
const gun = 0x293442, rubber = 0x121a21, glass = 0x082539, yellow = 0xffae32
// Negative colors are unlit strips, beacons and hot surfaces.
const amber = -0xff9521
const palettes = [
  { paint: 0x165fdc, trim: 0x4096f8, shade: 0x10377f, light: -0x00eaff, hot: -0xaeffff },
  { paint: 0xdf2421, trim: 0xff5530, shade: 0x8f1924, light: -0xff641d, hot: -0xffe283 }
]
const alloy = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: .28, roughness: .61 })
const leds = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false })
const colors = new Map()
// Vesper hulls swap the pale armor for violet graphite and the bare metal for brass.
const finishes = { combine: new Map(), array: new Map([[ivory, 0x3a3158], [silver, 0xc79a4e], [steel, 0x6b5c86]]) }
let finish = finishes.combine
const up = new THREE.Vector3(0, 1, 0)

// Bake every rigid assembly into one hull mesh and (if present) one light
// mesh. Geometry stays local to the joint so models can share it while aiming.
function part(root, name, x, y, z, draw) {
  const data = [{ pos: [], rgb: [] }, { pos: [], rgb: [] }]
  let pose = new THREE.Matrix4()
  const p = (x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(pose)

  function at(x, y, z, yaw, fn, pitch = 0, roll = 0) {
    const parent = pose
    pose = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ'))
    pose.setPosition(x, y, z).premultiply(parent)
    fn()
    pose = parent
  }

  function face(c, a, b, d, e, low = 1, high = 1) {
    c = finish.get(c) ?? c
    if (!colors.has(c)) colors.set(c, new THREE.Color(Math.abs(c)))
    const color = colors.get(c)
    const { pos, rgb } = data[c < 0 ? 1 : 0]
    for (const v of e ? [a, b, d, a, d, e] : [a, b, d]) {
      pos.push(v.x, v.y, v.z)
      const shade = c < 0 ? 1 : (v === a || v === e ? low : high)
      rgb.push(color.r * shade, color.g * shade, color.b * shade)
    }
  }

  function skin(c, rings, cap = true, beveled = false) {
    const n = rings[0].length
    for (let i = 1; i < rings.length; i++) {
      const a = rings[i - 1], b = rings[i]
      for (let j = 0; j < n; j++) {
        const k = (j + 1) % n
        // Darken panel joints, then pick out the raised bevel at the top.
        const rim = beveled && i === rings.length-1
        face(c, a[j], b[j], b[k], a[k], rim ? .96 : .68, rim ? 1.26 : 1)
      }
    }
    if (cap) {
      const a = rings[0], b = rings.at(-1)
      for (let j = 1; j < n - 1; j++) {
        face(c, a[0], a[j], a[j + 1])
        face(c, b[0], b[j + 1], b[j])
      }
    }
  }

  // An octagonal armor panel. Cut trims its plan corners, bevel cuts the
  // upper rim and taper narrows the upper deck along its entire height.
  function box(c, x, y, z, w, h, d, cut = 0, bevel = 0, taper = 0) {
    function level(y, inset) {
      const a = w / 2 - inset, b = d / 2 - inset
      const s = Math.min(cut, a * .94, b * .94)
      return cut ? [
        p(x-a+s,y,z-b), p(x+a-s,y,z-b), p(x+a,y,z-b+s), p(x+a,y,z+b-s),
        p(x+a-s,y,z+b), p(x-a+s,y,z+b), p(x-a,y,z+b-s), p(x-a,y,z-b+s)
      ] : [p(x-a,y,z-b), p(x+a,y,z-b), p(x+a,y,z+b), p(x-a,y,z+b)]
    }
    const levels = [level(y - h/2, 0)]
    if (bevel) levels.push(level(y + h/2 - bevel, taper))
    levels.push(level(y + h/2, taper + bevel))
    skin(c, levels, true, bevel > 0)
  }

  function circle(x, y, z, r, n) {
    return Array.from({ length: n }, (_, i) => {
      const angle = TAU * (i + .5) / n
      return p(x + Math.cos(angle) * r, y, z + Math.sin(angle) * r)
    })
  }
  function drum(c, x, y, z, r, h, top = r, n = 12) {
    skin(c, [circle(x, y-h/2, z, r, n), circle(x, y+h/2, z, top, n)])
  }
  function rim(c, x, y, z, r, inner, h, n = 16) {
    const a = circle(x, y-h/2, z, r, n)
    skin(c, [a, circle(x, y+h/2, z, r, n), circle(x, y+h/2, z, inner, n),
      circle(x, y-h/2, z, inner, n), a], false)
  }
  function rod(c, x, y, z, x2, y2, z2, r, end = r, n = 8) {
    const axis = new THREE.Vector3(x2-x, y2-y, z2-z)
    const length = axis.length(), parent = pose
    const q = new THREE.Quaternion().setFromUnitVectors(up, axis.normalize())
    pose = new THREE.Matrix4().makeRotationFromQuaternion(q).setPosition(x,y,z).premultiply(parent)
    drum(c, 0, length / 2, 0, r, length, end, n)
    pose = parent
  }
  function grille(x, y, z, w, d, count = 5) {
    box(rubber, x, y, z, w, .042, d)
    const space = d / count
    for (let i = 0; i < count; i++) {
      box(steel, x, y+.025, z - d/2 + (i+.5)*space, w*.86, .038, space*.42)
    }
  }
  function stripes(x, y, z, w, d, count) {
    box(rubber, x, y, z, w, .04, d)
    for (let i = 0; i < count; i++) {
      const u = x - w / 2 + w * i / count, step = w/count, a = y+.022
      face(yellow, p(u,a,z+d/2), p(u+.49*step,a,z+d/2), p(u+step,a,z-d/2), p(u+.51*step,a,z-d/2))
    }
  }
  function crest(x, y, z, size) {
    for (const k of [-.14, .14]) {
      const v = (dx, dz) => p(x+dx*size, y, z+(k+dz)*size)
      face(ivory, v(0,.18), v(0,.025), v(-.43,-.18), v(-.43,-.025))
      face(ivory, v(0,.025), v(0,.18), v(.43,-.025), v(.43,-.18))
    }
  }
  draw({ box, drum, rod, rim, grille, stripes, crest, at, circle, skin, p, face })
  const joint = new THREE.Group()
  joint.name = name
  joint.position.set(x, y, z)
  joint.userData.height = y
  data.forEach(({ pos, rgb }, i) => {
    if (!pos.length) return
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3))
    // Wrecks replace both materials with the same lit surface.
    geo.computeVertexNormals()
    const mesh = new THREE.Mesh(geo, i ? leds : alloy)
    mesh.castShadow = mesh.receiveShadow = !i
    joint.add(mesh)
  })
  root.add(joint)
}

function commander(root, { paint, trim, shade, light, hot }) {
  for (const k of [-1, 1]) {
    part(root, k < 0 ? 'leftLeg' : 'rightLeg', k*.72, 2.32, k*.17, ({ box, rod }) => {
      const x = k*.14
      box(rubber,x,-2.22,.15, 1.16,.2,1.58,.22)
      box(gun,x,-1.99,.15, 1.18,.38,1.52,.18,.12)
      box(silver,x,-1.84,.54, 1.11,.34,.77,.14,.09)
      box(paint,x,-1.77,.65, .5,.23,.58,.1,.04)
      box(steel,x,-1.23,0, .85,1.28,.79,.1)
      rod(gun,x-.54,-.88,.12, x+.54,-.88,.12,.34)
      rod(silver,x+k*.51,-.88,.12, x+k*.59,-.88,.12,.23)
      box(paint,x,-1.23,.31, .96,1.02,.82,.14,.12)
      box(ivory,x,-.88,.41, .87,.56,.71,.14,.08)
      box(gun,x,-.86,.77, .58,.13,.07)
      box(light,x,-.86,.81, .4,.055,.02)
      box(gun,0,-.32,0, .76,.83,.74,.12)
      box(silver,0,-.34,.21, .79,.56,.65,.12,.06)
      rod(steel,x,-1.69,-.46, 0,-.21,-.45,.17)
      rod(silver,x,-1.1,-.46, 0,-.18,-.45,.105)
    })
  }
  part(root,'torso',0,0,0, ({ box, rod, drum, grille, crest, at }) => {
    box(gun,0,2.46,0, 2.12,.65,1.21,.22,.12)
    box(shade,0,2.5,.4, 1.32,.54,.71,.16,.08)
    drum(steel,0,2.95,0, .81,.69)
    drum(gun,0,3.03,0, .85,.23)
    box(gun,0,3.94,0, 2.39,1.64,1.87,.35,.22)
    box(paint,0,3.95,.37, 2.29,1.4,1.62,.3,.19)
    box(ivory,0,4.38,.65, 2.21,.66,1.15,.25,.13)
    box(steel,0,3.68,1.16, 1.17,.8,.32,.14,.09)
    box(glass,0,3.84,1.29, 1.01,.42,.17,.08)
    box(light,0,3.85,1.39, .79,.16,.03)
    box(hot,0,3.88,1.41, .53,.065,.016)
    // Engine pack and armored shoulders.
    for (const k of [-1,1]) {
      box(steel,k*.63,4.27,-.97, .92,1.98,.94,.17,.12)
      box(shade,k*.63,4.89,-.97, .98,1.02,1,.14,.11)
      grille(k*.63,5.4,-.97,.64,.68,4)
      rod(gun,k*1.04,4.24,0, k*1.94,4.24,0,.54)
      box(gun,k*1.69,4.55,.01, 1.3,.98,1.73,.22,.13)
      box(paint,k*1.69,4.88,.01, 1.47,.94,1.92,.25,.18)
      box(trim,k*1.69,5.36,.01, .9,.075,1.37,.14,.02)
      box(ivory,k*1.69,4.96,.58, 1.49,.8,.38,.12,.11)
      box(glass,k*1.69,4.72,.95, .86,.26,.09)
      box(light,k*1.69,4.75,1.01, .67,.103,.04)
      box(steel,k*1.71,3.76,0, .69,.96,.76,.12)
      rod(gun,k*1.28,3.33,.14, k*2.21,3.33,.14,.35)
      rod(silver,k*2.2,3.33,.14, k*2.29,3.33,.14,.24)
      box(paint,k*1.81,3,.59, 1,.91,1.49,.19,.15)
      box(ivory,k*1.81,3.24,.88, 1.04,.46,.67,.08,.11)
    }
    crest(1.69,5.408,-.05,.82)
    grille(-1.69,5.409,-.209,.55,.609,4)
    box(light,-1.69,5.407,.201,.569,.051,.089)
    // Heavy cannon and articulated construction claw.
    rod(gun,-1.82,3,1.14, -1.82,3,2.31,.38,.29)
    rod(steel,-1.82,3,1.47, -1.82,3,1.95,.41,.37)
    rod(light,-1.82,3,1.99, -1.82,3,2.1,.33)
    rod(gun,-1.82,3,2.17, -1.82,3,2.59,.4)
    rod(light,-1.82,3,2.59, -1.82,3,2.61,.24)
    for (const k of [-1,1]) {
      at(1.81+k*.27, 2.95, 1.57, -k*.23, () => box(gun,0,0,0,.25,.54,.77,.08,.07))
    }
    box(light,1.81,2.97,1.36, .3,.35,.08)
    // Recessed optics below a helmet with a painted center ridge.
    box(gun,0,4.96,.24, 1.18,.78,1.28,.18,.08)
    box(ivory,0,5.45,.29, 1.34,.73,1.46,.22,.17)
    box(paint,0,5.61,.27, .58,.43,1.52,.1,.1)
    box(glass,0,5.1,.92, 1.15,.42,.37,.08,.05)
    box(light,0,5.13,1.12, .96,.17,.056)
    box(hot,0,5.16,1.15, .68,.066,.024)
    rod(gun,-.96,5.25,-1, -.96,6,-1,.042)
    rod(amber,-.96,5.96,-1, -.96,6.06,-1,.05)
  })
}

function armor(root, { paint, trim, shade, light, hot }, siege) {
  part(root, 'tracks', 0, 0, 0, ({ box, rod, drum, grille }) => {
    box(gun,0,.58,0, 2.54,.79,3.24,.34,.11)
    box(silver,0,.93,0, 2.1,.53,3.4,.42,.17)
    box(paint,0,1.08,1.17, 1.12,.31,.91,.13,.08)
    grille(0,1.2,-1.14,1.22,.64,5)
    drum(gun,0,1.22,-.08, .86,.22)
    for (const k of [-1,1]) {
      const x = k*1.12
      box(rubber,x,.42,0, .75,.83,3.55,.12,.13)
      for (const z of [-1.22,-.41,.41,1.22]) {
        rod(steel,x+k*.35,.41,z, x+k*.414,.41,z,.3)
        rod(gun,x+k*.414,.41,z, x+k*.439,.41,z,.19)
      }
      box(steel,x,.79,0, .88,.45,3.64,.16,.09)
      for (const j of [-1,1]) {
        box(paint,x,.99,j*.93, .89,.46,1.7,.16,.108)
        box(ivory,x,1.14,j*1.36, .91,.18,.28,.044,.034)
        box(j < 0 ? amber : hot,x,.94,j*1.795, .49,.13,.054)
      }
      box(gun,x,.98,0, .89,.31,.24)
      grille(x,1.234,-.62,.45,.69,4)
    }
  })
  part(root,'turret',0,1.56,-.13, ({ box, rod, drum, at, grille, crest }) => {
    if (siege) {
      box(gun,0,.05,-.23, 1.94,.65,1.94,.25,.12)
      box(shade,0,.35,-.71, 1.87,.67,1.32,.16,.09)
      for (const k of [-1,1]) {
        const x=k*.51
        box(paint,x,.54,-.62, .84,.68,1.67,.15,.11)
        grille(x,.88,-.65,.47,.83)
        at(x,.36,.02,0,()=>{
          box(steel,0,0,.6, .68,.66,1.56,.12,.08)
          box(ivory,0,.23,.53, .7,.35,.64,.08,.08)
          rod(gun,0,0,1.18,0,0,3.47,.235,.157)
          rod(steel,0,0,1.66,0,0,2.68,.195,.17)
          rod(light,0,0,2.72,0,0,2.87,.19)
          box(paint,0,0,3.32, .5,.5,.72,.08,.08)
          rod(rubber,0,0,3.62,0,0,3.71,.2)
          rod(amber,0,0,3.71,0,0,3.724,.12)
        },-.16)
      }
    } else {
      box(gun,0,-.02,0, 2.04,.56,1.82,.36,.09)
      box(paint,0,.22,-.08, 1.98,.64,1.85,.32,.14,.098)
      for (const k of [-1,1]) {
        box(ivory,k*.72,.18,.23, .51,.5,1.14,.17,.084)
        box(light,k*.67,.18,.81, .27,.093,.065)
      }
      drum(steel,-.25,.543,-.23,.441,.084)
      drum(trim,-.25,.61,-.23,.35,.069)
      crest(-.25,.65,-.23,.52)
      grille(.41,.545,-.416,.344,.426,3)
      box(glass,0,.512,.401,.829,.131,.147)
      box(light,0,.584,.412,.633,.02,.067)
      rod(gun,.66,.36,-.56, .66,1.15,-.63,.028)
      box(steel,0,.009,.93, .69,.52,.64,.12,.08)
      rod(gun,0,0,1.12, 0,0,2.79,.198,.125)
      rod(silver,0,0,1.46, 0,0,2.23,.172,.163)
      rod(light,0,0,2.27, 0,0,2.4,.17)
      box(gun,0,0,2.71,.45,.43,.63,.096,.056)
      rod(steel,0,0,3, 0,0,3.058,.157)
      rod(rubber,0,0,3.05, 0,0,3.07,.103)
    }
  })
}

function rover(root, { paint, shade, trim, light, hot }, builder) {
  part(root,'chassis',0,0,0, ({ box, rod, grille, stripes }) => {
    box(steel,0,.49,0, 1.55,.53,2.34,.23,.12)
    box(paint,0,.75,0, 1.48,.44,2.5,.29,.13)
    for (const k of [-1,1]) {
      const x = k*.89
      for (const z of builder ? [-.86,0,.86] : [-.79,.79]) {
        rod(rubber,x-k*.28,.423,z,x+k*.315,.423,z, .433,.433,12)
        rod(gun,x+k*.308,.423,z,x+k*.35,.423,z,.31)
        rod(silver,x+k*.35,.423,z,x+k*.378,.423,z,.222)
        box(builder ? shade : ivory,x,.82,z, .62,.29,.785,.106,.09)
      }
      box(hot,k*.528,.727,1.195,.21,.12,.097)
      box(amber,k*.528,.727,-1.195,.21,.12,.097)
    }
    if (builder) {
      stripes(0,.992,-.95, .92,.24,4)
      box(glass,0,1.018,.645, .92,.38,.67,.137,.12)
      box(light,0,1.1,.987, .63,.085,.04)
    } else {
      grille(0,.975,-.83,.86,.45,3)
      box(glass,0,.899,.65, .938,.43,.77,.15,.15)
      box(trim,0,1.105,.46, .686,.123,.39,.088,.043)
      box(light,0,1.12,.68, .49,.076,.06)
    }
  })
  part(root,'turret',0,1.18,-.26, ({ box, rod, drum, at }) => {
    drum(gun,0,-.14,0,.56,.21)
    box(paint,0,.018,0, 1.12,.46,.964,.17,.12)
    if (builder) {
      drum(steel,0,.12,0,.412,.32)
      drum(light,0,.313,0,.381,.148)
      drum(ivory,0,.402,0,.31,.087,.21)
      for (const k of [-1,1]) {
        const x = k*.71
        rod(gun,0,0,0, x,0,0,.16)
        rod(paint,x,0,0, x,.326,1.07,.181)
        rod(silver,x,.326,1.07,x,.13,1.66,.128)
        at(x,.13,1.66,-k*.47,()=>{
          box(yellow,0,0,.117, .314,.377,.56,.073,.066)
          box(hot,0,0,.409, .19,.19,.038)
        })
      }
    } else {
      box(ivory,0,.19,0,.396,.18,.88,.047,.048)
      rod(gun,0,.061,.26,0,.061,1.94,.11,.079)
      rod(steel,0,.061,1.47,0,.061,1.84,.144)
      rod(light,0,.061,1.88,0,.061,1.96,.119)
      rod(gun,.37,.086,-.18,.37,.98,-.45,.027)
    }
  })
}

function drone(root, { paint, trim, light, hot }) {
  part(root,'airframe',0,4,0, ({ box, rod, at }) => {
    box(gun,0,-.063,0, .83,.61,2.76,.26,.11)
    box(paint,0,.133,.08, .91,.59,2.72,.29,.18)
    box(glass,0,.327,.529, .671,.5,1.127,.238,.16)
    box(light,0,.458,.468, .169,.249,.713,.046,.047)
    box(ivory,0,.111,1.2, .568,.363,.54,.14,.116)
    for (const k of [-1,1]) {
      at(.819*k,0,-.009,k*.53,()=>{
        box(paint,0,0,0,1.384,.253,1.03,.143,.084)
        box(ivory,.248*k,.069,0,.26,.153,1.01,.058,.03)
      })
      const x=k*1.262
      rod(steel,x,0,-1.23,x,0,.48,.286,.212)
      rod(paint,x,0,-.87,x,0,.126,.327,.296)
      rod(gun,x,0,-.885,x,0,-1.221,.36,.344)
      rod(light,x,0,-1.202,x,0,-1.387,.297,.22)
      rod(hot,x,0,-1.387,x,0,-1.586,.206,.06)
      rod(gun,x,0,.385,x,0,.894,.112,.079)
      at(k*.338,.404,-.812,0,()=>{
        box(trim,0,0,0,.132,.594,.74,.056,.038)
      },-.47,-k*.39)
      box(light,k*.38,.173,-.78,.11,.097,.566)
    }
  })
}

// A drive-through assembly hall, with a recessed roller door and a lit runway.
function factory(root, { paint, shade, light, hot }) {
  part(root,'hangar',0,0,0, ({ box, rod, drum, rim, grille, stripes, crest, at }) => {
    box(gun,0,.277,-.338, 11.28,.723,10.04,1.19,.18)
    box(steel,0,.58,-.338, 10.74,.497,9.68,1.064,.156)
    box(rubber,0,.67,1.691, 5.182,.364,6.372,.14)
    for (let i = 0; i < 8; i++) {
      box(i%2 ? steel : 0x455463,0,.878,-.842+.733*i, 3.82,.144,.694,.069)
    }
    at(0,.529,4.94,0,()=>{
      box(gun,0,0,0, 5.05,.28,1.87,.19,.051)
      stripes(0,.161,.468, 4.56,.356,13)
    },.44)
    box(gun,0,2.27,-2.98, 8.63,3.644,4.064,.64,.25)
    box(rubber,0,2.558,-.918, 5.528,3.469,.44,.21)
    for (let i=0; i<6; i++) box(0x364550,0,1.077+i*.388,-.7, 4.95,.317,.113)
    box(light,0,3.517,-.644, 4.94,.122,.19)
    box(steel,0,4.31,-2.716, 7.648,1.44,5.274,.747,.27)
    box(paint,0,4.83,-2.397, 6.18,1.292,4.443,.72,.296)
    box(shade,0,5.37,-2.397, 4.914,.347,3.91,.61,.11)
    box(paint,0,5.554,-2.386, 4.61,.19,3.574,.53,.086)
    crest(0,5.665,-2.41,3.14)
    box(gun,0,4.12,-.179, 5.56,.82,.81,.19,.09)
    box(light,0,4.089,.24, 4.531,.238,.142)
    box(hot,0,4.089,.323, 3.811,.091,.076)
    for (const k of [-1,1]) {
      for(let i=0;i<4;i++) box(silver,k*1.925,5.669,-3.133+i*.489,.129,.059,.344)
      box(rubber,k*3.818,2.267,.23, 3.38,3.072,7.37,.57,.26,.13)
      box(steel,k*3.735,2.589,.191, 2.869,3.588,7.096,.517,.233,.157)
      box(light,k*2.347,1.66,1.289, .174,1.472,.148)
      box(gun,k*2.191,.944,1.794, .42,.348,5.66,.082,.042)
      for (let j=0; j<5; j++) box(light,k*2.191,1.128,-.21+j*1.05,.168,.077,.707)
      // Chamfered side housings and exhaust plenums.
      box(ivory,k*3.855,3.81,.264, 2.773,1.795,6.305,.39,.291,.123)
      box(gun,k*3.854,4.536,1.127, 2.34,.567,3.834,.317,.151)
      box(paint,k*3.854,4.776,1.257, 2.267,.58,3.571,.295,.157)
      grille(k*3.854,5.078,1.607,1.394,1.64,6)
      box(ivory,k*3.854,5.045,.139, 2.158,.167,.403,.063,.068)
      box(paint,k*3.779,2.21,3.309, 2.937,2.77,2.018,.36,.35,.151)
      box(silver,k*3.779,3.22,3.421, 2.445,1.19,1.519,.288,.207,.07)
      box(gun,k*3.779,2.159,4.232, 1.921,1.258,.258,.12)
      for (let j=0; j<3; j++) box(steel,k*3.779,1.786+.34*j,4.381,1.654,.157,.108)
      box(light,k*3.769,3.163,4.161, 1.56,.226,.143)
      stripes(k*3.769,3.832,3.664,1.824,.317,6)
      box(gun,k*5.166,1.872,-.692, .948,2.563,4.438,.308,.181)
      for (let j=0; j<4; j++) box(silver,k*5.403,2.271,-2.314+j*1.051,.723,2.78,.512,.128,.12,.107)
      box(steel,k*4.115,2.654,-3.426, 2.54,4.321,3.457,.541,.164)
      const x = k*3.984, z = -3.601
      drum(gun,x,4.863,z, 1.343,.742,1.288)
      drum(paint,x,5.319,z, 1.181,.567,1.018)
      drum(light,x,5.648,z, 1.014,.192)
      drum(steel,x,5.977,z, 1.127,.51,1.232)
      rim(ivory,x,6.236,z, 1.237,.939,.201)
      drum(rubber,x,6.247,z, .946,.05,.946,16)
      rim(light,x,6.288,z,.831,.721,.051)
      drum(steel,x,6.348,z,.379,.17,.25)
      for (const i of [-1,1]) {
        const q = k*2.96
        rod(gun,q,4.973,-3.993+i*.36,q,6.823,-3.993+i*.36,.082)
        drum(amber,q,6.869,-3.993+i*.36,.11,.213)
      }
      // Back face is visible from the north base.
      box(paint,k*1.749,2.352,-5.027, 2.32,2.915,.595,.191,.13)
      box(gun,k*1.749,2.428,-5.346, 1.838,2.23,.205,.083)
      for (let i=0; i<5; i++) box(steel,k*1.749,1.692+i*.377,-5.461,1.549,.141,.153)
      box(light,k*1.749,3.697,-5.302, 1.25,.15,.093)
    }
    for (const k of [-1,1]) {
      part(root, 'fan', k*3.984, 6.307, -3.601, ({ at, box }) => {
        for (let i=0; i<8; i++) at(0,0,0,i*TAU/8,()=>{
          box(steel,0,0,.492,.146,.113,.453)
        })
      })
    }
  })
}

function generator(root, { paint, shade, trim, light, hot }) {
  part(root,'reactor',0,0,0, ({ box, drum, rim, at, grille }) => {
    drum(gun,0,.333,0, 3.304,.887,3.102,8)
    drum(steel,0,.89,0, 3,.453,2.719,8)
    drum(shade,0,1.146,0, 2.37,.667,2.04)
    drum(gun,0,1.569,0, 2.032,.451,1.846)
    drum(light,0,2.845,0, 1.307,2.665,1.307,20)
    for (let i=0; i<5; i++) {
      drum(hot,0,1.944+i*.45,0,1.346,.119,1.346,20)
      drum(trim,0,2.125+i*.45,0,1.379,.109,1.379,20)
    }
    rim(gun,0,4.036,0, 1.915,1.18,.496)
    rim(ivory,0,4.352,0, 1.977,1.329,.203)
    rim(light,0,4.334,0, 1.329,1.105,.172)
    drum(glass,0,4.217,0,1.188,.108)
    rim(trim,0,4.319,0,.998,.799,.132)
    drum(light,0,4.34,0,.737,.235,.619)
    drum(hot,0,4.49,0,.527,.137,.394)
    for (let i=0; i<4; i++) {
      at(0,0,0,(i+.5)*Math.PI/2,()=>{
        box(gun,0,1.09,2.411, 1.53,1.781,1.72,.253,.152,.093)
        box(steel,0,2.447,2.057, 1.27,3.513,1.255,.236,.169)
        box(ivory,0,3.159,2.207, 1.441,2.359,1.164,.192,.186,.074)
        box(paint,0,4.141,1.968, 1.41,1.154,1.622,.211,.207)
        box(silver,0,4.649,2.281,1.163,.181,.233,.031,.04)
        box(light,0,4.772,2.281,.711,.075,.118)
        box(gun,0,3.203,2.784,.53,1.36,.128)
        box(light,0,3.203,2.871,.314,1.183,.097)
        box(shade,0,1.711,2.805, 1.369,.878,.978,.187,.118)
        grille(0,2.165,2.956,.839,.472,3)
      })
      at(0,0,0,i*Math.PI/2,()=>{
        box(paint,0,1.102,2.558, 1.79,.955,1.138,.189,.119,.122)
        box(light,0,1.084,3.109, 1.018,.199,.112)
        grille(0,1.592,2.539,1.026,.533,3)
      })
    }
  })
  part(root,'coil',0,4.451,0, ({ box, at }) => {
    for (let i=0; i<6; i++) at(0,0,0,i*TAU/6,()=>box(steel,0,0,1.331,.312,.173,.567))
  })
}

function extractor(root, { paint, trim, light }) {
  part(root,'rig',0,0,0, ({ box, rod, drum, rim, at, grille, stripes }) => {
    drum(gun,0,.212,0, 3.051,.623,2.941)
    drum(steel,0,.594,0, 2.913,.26,2.79)
    drum(rubber,0,.73,0, 2.04,.107)
    rim(amber,0,.789,0, 1.625,1.145,.086)
    for (let i=0; i<3; i++) {
      at(0,0,0,i*TAU/3+Math.PI,()=>{
        box(gun,0,1.268,2.051, 1.86,2.23,1.935,.331,.183,.138)
        box(paint,0,2.026,2.194, 1.774,1.433,1.562,.247,.207)
        box(gun,0,1.844,2.968,1.144,.935,.164,.07)
        for (let j=0; j<3; j++) box(silver,0,1.589+.255*j,3.07,.91,.092,.125)
        grille(0,2.749,2.432,1.023,.563,4)
        box(steel,0,2.648,1.901, 1.23,2.49,.747,.11,.14)
        box(ivory,0,3.505,1.351, 1.39,1.334,1.873,.203,.222)
        box(paint,0,4.038,1.21, 1.195,.463,1.685,.17,.107)
        box(light,0,3.398,2.29, .762,.158,.061)
        stripes(0,4.297,1.67,.87,.31,4)
        for (const k of [-1,1]) {
          rod(steel,k*.658,1.659,2.019,k*.658,3.727,1.087,.124)
          rod(silver,k*.658,2.506,1.646,k*.658,3.727,1.087,.091)
        }
      })
    }
    for (let i=0; i<3; i++) {
      at(0,0,0,i*TAU/3,()=>{
        box(steel,0,.764,2.311,1.661,.465,.907,.15,.082)
        stripes(0,1.018,2.317,1.297,.389,4)
      })
    }
    rim(gun,0,3.661,0, 1.487,.819,.932)
    rim(trim,0,4.164,0, 1.299,.86,.24)
  })
  part(root,'drill',0,0,0, ({ drum, at, box }) => {
    drum(steel,0,1.995,0, .579,3.85,.742)
    for (let i=0; i<5; i++) {
      drum(gun,0,1.024+i*.451,0,.708,.296,1.154)
      drum(yellow,0,1.179+i*.451,0,1.155,.084)
    }
    drum(steel,0,4.093,0,.816,.603)
    drum(amber,0,4.386,0,.81,.139)
    drum(gun,0,4.592,0,.816,.336,.621)
    for (let i=0; i<3; i++) at(0,0,0,i*TAU/3,()=>box(yellow,0,4.761,.373,.181,.094,.423))
  })
}

function pedestal(root, { paint, light }, tall) {
  part(root,'base',0,0,0, ({ box, drum, at }) => {
    drum(gun,0,.242,0, 2.257,.641,2.161,8)
    drum(steel,0,.682,0, 1.998,.362,1.797,8)
    drum(gun,0,1.09,0, 1.459,.671,1.322)
    for (let i=0; i<4; i++) at(0,0,0,Math.PI*(i+.5)/2,()=>{
      box(paint,0,.876,1.493, 1.207,1.016,.967,.143,.148,.113)
      box(light,0,.927,1.944,.704,.175,.068)
    })
    if (tall) {
      drum(silver,0,1.806,0,1.123,1.58,.672,8)
      drum(paint,0,2.689,0,.863,.473,.798)
      drum(light,0,2.969,0,.747,.135)
      drum(gun,0,3.226,0,.817,.429,.667)
    } else {
      drum(light,0,1.49,0, 1.297,.169)
      drum(steel,0,1.783,0, 1.427,.451,1.262)
    }
  })
}

function turret(root, colors) {
  const { paint, light, hot } = colors
  pedestal(root, colors, false)
  part(root,'turret',0,2.612,0, ({ box, rod, grille, crest }) => {
    box(gun,0,-.119,-.18, 2.914,1.087,2.553,.407,.183)
    box(paint,0,.409,-.288, 2.83,.863,2.38,.343,.203)
    crest(0,.853,-.037,1.326)
    grille(0,.847,-.988,1.439,.41,3)
    for (const k of [-1,1]) {
      const x=k*.817
      box(steel,k*1.364,.079,-.177, .728,1.154,1.736,.124,.113)
      box(ivory,k*1.292,.276,.307, .79,1.052,1.047,.184,.168)
      box(light,k*1.355,.327,.835,.369,.277,.086)
      rod(gun,x,0,.774, x,0,2.792,.251,.197)
      rod(silver,x,0,1.052, x,0,1.787,.308,.264)
      rod(light,x,0,1.815, x,0,1.97,.244)
      box(paint,x,0,2.631,.606,.612,.942,.121,.099)
      rod(gun,x,0,3.041, x,0,3.249,.226)
      rod(hot,x,0,3.249, x,0,3.258,.139)
    }
    box(glass,0,.261,.967, 1.07,.424,.231,.078)
    box(light,0,.289,1.088,.747,.119,.081)
  })
}

function radar(root, colors) {
  const { paint, light, hot } = colors
  pedestal(root, colors, true)
  part(root,'dish',0,3.833,0, ({ box, rod, drum, rim, circle, skin, at }) => {
    box(gun,0,-.337,0, 1.489,1.074,1.274,.254,.101)
    rod(paint,-.928,0,0,.928,0,0,.518)
    at(0,.279,0,0,()=>{
      // Both surfaces of the concave shell are visible as the array sweeps.
      const ring = (r, y) => circle(0,y,0,r,24)
      skin(silver,[ring(.56,-.216),ring(1.234,-.046),ring(1.977,.37),ring(2.184,.662)],false)
      skin(ivory,[ring(2.166,.716),ring(1.873,.474),ring(1.132,.178),ring(.461,.066)],false)
      rim(paint,0,.678,0,2.192,1.964,.213,24)
      rim(light,0,.802,0,2.032,1.958,.041,24)
      drum(gun,0,.03,0,.653,.444)
      rod(steel,0,.216,0,0,1.842,0,.157,.099)
      for (let i=0; i<3; i++) {
        at(0,0,0,i*TAU/3,()=>rod(steel,0,.425,1.707,0,1.679,.1,.047))
      }
      drum(paint,0,1.954,0,.337,.461,.258)
      drum(hot,0,2.214,0,.227,.148)
    },.837)
  })
}

// A crystal projector between three instrument banks. Each gimbal keeps
// its own inclination as the entire lens assembly turns.
function lab(root, { paint, shade, light, hot }) {
  part(root, 'instrument', 0, 0, 0, ({ box, drum, rim, rod, grille, at }) => {
    drum(gun,0,.29,0,3.88,.8,3.76)
    drum(steel,0,.76,0,3.54,.33,3.33)
    drum(shade,0,1.11,0,2.71,.54,2.38)
    drum(gun,0,1.63,0,2.2,.66,1.83)
    rim(light,0,1.93,0,1.92,1.64,.16)
    rim(ivory,0,2.07,0,1.78,1.32,.26)
    drum(glass,0,2.12,0,1.33,.115)
    rim(light,0,2.19,0,1.14,.93,.09)
    drum(hot,0,2.26,0,.74,.23,.49)
    for (let i=0; i<3; i++) {
      at(0,0,0,i*TAU/3 + Math.PI/3,()=>{
        box(gun,0,1.28,2.81,2.34,1.62,1.83,.31,.15,.11)
        box(paint,0,2.03,2.86,2.18,1.15,1.59,.25,.21)
        box(glass,0,2.01,3.64,1.48,.48,.13)
        box(light,0,2.05,3.71,1.23,.14,.031)
        for (const k of [-1,1]) {
          rod(steel,k*.82,1.18,2.39,k*.82,3.41,2.09,.145)
          rod(silver,k*.82,2.42,2.22,k*.82,3.5,2.07,.095)
        }
        grille(0,2.61,3.07,1.34,.55,3)
        box(ivory,0,2.76,2.19,1.74,1.41,1.04,.16,.14,.08)
        box(gun,0,3.43,2.17,1.41,.39,.75,.1,.08)
        box(light,0,3.66,2.17,1.03,.116,.41,.09)
        box(paint,0,1.26,-2.98,1.86,1.04,1.18,.19,.14,.08)
        box(steel,0,1.11,-3.57,1.24,.78,.14)
        box(amber,0,1.49,-3.664,.89,.085,.099)
        grille(0,1.796,-2.98,.95,.59,3)
      })
    }
  })
  part(root, 'lens', 0, 4.94, 0, ({ circle, face, p, at, rim, box }) => {
    const belt=circle(0,0,0,1.17,6)
    const top=p(0,1.99,0), bottom=p(0,-1.96,0)
    for (let i=0; i<6; i++) {
      const a=belt[i], b=belt[(i+1)%6]
      face(i%2?light:hot,a,top,b)
      face(i%2?paint:light,a,b,bottom)
    }
    for (const k of [-1,1]) at(0,0,0,0,()=>{
      const r=k<0?1.98:2.37
      rim(k<0?light:ivory,0,0,0,r,r-.114,.101,32)
      for (let i=0; i<3; i++) at(0,0,0,i*TAU/3,()=>{
        box(paint,0,0,r-.053,.58,.24,.26,.042,.04)
        box(hot,0,.126,r-.053,.35,.039,.15)
      })
    },k*.391,k*.12)
  })
}

function wind(root, { paint, light, hot }) {
  part(root, 'tower', 0, 0, 0, ({ drum, rod, grille, at, box }) => {
    drum(gun,0,.28,0,2.48,.76,2.34,8)
    drum(steel,0,.81,0,2.14,.38,1.99,8)
    drum(paint,0,1.28,0,1.32,.82,1.08)
    drum(gun,0,1.73,0,.99,.37,.85)
    drum(light,0,1.96,0,.85,.16,.76)
    drum(silver,0,3.58,0,.69,3.16,.39)
    drum(paint,0,4.76,0,.53,.47,.5)
    box(gun,0,5.25,-.21,1.34,.82,2.21,.21,.13)
    box(paint,0,5.57,-.29,1.22,.74,2.13,.19,.16)
    grille(0,5.96,-.64,.81,.78,4)
    box(amber,0,5.56,-1.35,.59,.11,.083)
    rod(steel,0,5.41,.61,0,5.41,1.34,.29)
    for (let i=0;i<4;i++) at(0,0,0,(i+.5)*TAU/4,()=>{
      box(paint,0,.99,1.72,1.11,1.06,1.42,.17,.17,.11)
      box(light,0,1.08,2.39,.66,.149,.11)
      grille(0,1.53,1.83,.6,.5,3)
    })
  })
  part(root, 'windRotor', 0, 5.41, 1.21, ({ at, rod, p, skin }) => {
    rod(gun,0,0,-.23,0,0,.22,.54,.51,12)
    rod(paint,0,0,.218,0,0,.56,.52,.263,12)
    rod(hot,0,0,.56,0,0,.594,.184,.141,12)
    for (let i=0;i<3;i++) at(0,0,0,0,()=>{
      const section=(x,y,w,d)=>[
        p(x-w,y,0),p(x-w*.57,y,-d),p(x+w,y,0),p(x-w*.39,y,d)
      ]
      const a=section(0,.38,.164,.125), b=section(.088,.95,.403,.148)
      const c=section(-.29,2.55,.207,.09), d=section(-.49,3.1,.107,.054)
      skin(paint,[a,b])
      skin(ivory,[b,c])
      skin(paint,[c,d])
    },0,i*TAU/3)
  })
}

// Storage combines bundled metal bars on one side and two caged batteries
// on the other. A pallet moves through the central lift shaft.
function depot(root, { paint, trim, shade, light, hot }) {
  part(root,'warehouse',0,0,0,({ box, drum, rim, stripes }) => {
    box(gun,0,.22,0,6.39,.69,5.84,.69,.16)
    box(steel,0,.63,0,6.05,.39,5.49,.53,.11)
    box(rubber,0,.84,0,1.77,.21,5.3,.21)
    for (const k of [-1,1]) {
      const z=k*1.23
      box(shade,1.77,1.14,z,2.24,.91,2.35,.28,.15)
      drum(gun,1.77,1.91,z,1.037,1.48)
      drum(light,1.77,2.26,z,.94,1.91)
      for (let j=0;j<3;j++) drum(steel,1.77,1.81+j*.45,z,1.045,.266)
      rim(paint,1.77,3.16,z,1.093,.732,.47)
      rim(silver,1.77,3.42,z,.98,.69,.104)
      drum(hot,1.77,3.29,z,.54,.14)
      box(paint,-1.83,1.47,z,2.23,1.32,2.33,.19,.156)
      box(gun,-1.83,2.16,z,2.11,.26,2.08,.169)
      for(let j=0;j<4;j++) {
        box(j===3?ivory:silver,-1.83,2.42+.285*j,z,1.95,.269,1.82,.098,.06)
      }
      for(const v of [-1,1]) box(paint,-1.83+v*.59,2.69,z,.23,1.89,1.96,.063,.06)
      for(const x of [-.91,.74]) {
        box(steel,x,1.96,k*2.22,.36,2.72,.79,.065,.054)
        box(yellow,x,3.34,k*2.22,.46,.31,.82,.052,.055)
      }
      stripes(0,.968,k*2.55,1.22,.27,5)
      box(light,-1.87,1.56,k*2.41,1.12,.15,.11)
    }
    box(trim,-1.83,3.62,0,.28,.084,4.23)
  })
  part(root,'pallet',0,1.69,0,({ box, stripes }) => {
    box(gun,0,-.18,0,1.32,.39,3.14,.11,.06)
    box(yellow,0,.026,0,1.29,.21,2.98,.09,.04)
    for(const k of [-1,1]) {
      box(silver,0,.29,k*.526,1.09,.39,.91,.089,.07)
      stripes(0,.155,k*1.237,.99,.25,4)
    }
  })
}

function converter(root, { paint, shade, light, hot }) {
  part(root, 'foundry', 0, 0, 0, ({ box, drum, rod, rim, grille, stripes }) => {
    box(gun,0,.26,0,6.39,.73,6.19,.86,.14)
    box(steel,0,.72,0,6.05,.32,5.86,.65,.09)
    box(shade,0,1.24,-.54,5.49,1.16,4.34,.6,.19)
    box(gun,0,1.89,-.5,4.4,.57,3.73,.4,.11)
    drum(rubber,0,2.2,-.5,1.72,.32)
    rim(yellow,0,2.34,-.5,1.72,1.28,.21)
    drum(amber,0,2.42,-.5,1.12,.19)
    box(rubber,0,1.09,2.11,2.43,.78,1.86,.14)
    for (let k=0;k<6;k++) rod(silver,-1.04,1.52,1.32+k*.303,1.04,1.52,1.32+k*.303,.127)
    box(gun,0,1.918,1.25,2.77,.92,.7,.14,.078)
    box(amber,0,1.748,1.626,1.62,.264,.066)
    stripes(0,2.392,1.379,1.938,.29,6)
    for (const k of [-1,1]) {
      const x=k*2.18
      box(gun,x,1.37,1.21,1.59,1.57,2.37,.33,.21)
      box(paint,x,1.88,1.38,1.52,1.13,2.26,.2,.17)
      grille(x,2.45,1.73,.88,.87,5)
      box(amber,x,1.87,2.516,.79,.13,.06)
      drum(steel,x,1.91,-1.39,.919,2.11,.739)
      for (let j=0;j<4;j++) drum(j%2?gun:light,x,3.12+j*.317,-1.39,j%2?.793:.69,.32)
      drum(paint,x,4.336,-1.39,.89,.54,.76)
      drum(steel,x,4.701,-1.39,.66,.23,.56)
      drum(hot,x,4.851,-1.39,.38,.09)
      rod(ivory,x,3.97,-1.39,x*.65,3.71,-.58,.294,.247)
      rod(gun,x*.65,3.71,-.58,x*.47,3.64,-.32,.338,.299)
      rod(light,x*.47,3.64,-.32,x*.22,3.36,-.43,.092,.059)
      box(silver,k*.444,1.795,2.379,.79,.345,.94,.083,.054,.068)
    }
  })
  part(root, 'ingot', 0, 3.36, -.5, ({ box, at }) => {
    at(0,0,0,0,()=>{
      box(yellow,0,0,0,1.07,1.07,1.07,.104,.14)
      for (const k of [-1,1]) box(amber,0,k*.24,0,1.11,.122,1.11,.118)
    },.589,.785)
  })
}

// The containment field winds around a toroidal plasma chamber. Cooling
// vanes sit between the four armored feet that carry its weight.
function fusion(root, { paint, trim, shade, light, hot }) {
  part(root,'containment',0,0,0,({ box, drum, rim, grille, at, rod }) => {
    drum(gun,0,.304,0,4.17,.806,3.93)
    drum(steel,0,.943,0,3.79,.594,3.54)
    drum(shade,0,1.86,0,3.02,1.87,2.54,16)
    drum(gun,0,2.68,0,2.73,.92,2.98,20)
    rim(ivory,0,3.168,0,3.28,1.58,.56,24)
    rim(light,0,3.87,0,3.04,1.86,.92,24)
    rim(hot,0,4.21,0,3.14,1.78,.275,24)
    rim(trim,0,4.35,0,2.46,2.25,.092,24)
    drum(glass,0,3.02,0,1.61,.126,1.61,20)
    drum(hot,0,4.22,0,.657,2.28,.46,16)
    for (let i=0;i<8;i++) at(0,0,0,i*TAU/8,()=>{
      box(gun,0,3.69,2.461,1.16,2.21,2.26,.22,.22)
      box(paint,0,4.19,2.463,.997,1.63,2.37,.16,.171)
      box(ivory,0,4.81,2.565,1.017,.525,.479,.073,.085)
      box(light,0,4.15,3.669,.69,.26,.106)
      if (i%2) {
        box(steel,0,1.59,3.27,1.99,2.66,1.57,.334,.213,.12)
        box(paint,0,1.516,3.767,1.73,1.822,.8,.177,.129)
        for(const k of [-1,1]) rod(silver,k*.55,1.69,3.978,k*.55,3.74,3.309,.161)
        box(amber,0,2.099,4.167,.49,.115,.067)
      } else {
        box(gun,0,1.61,3.238,1.939,1.85,1.462,.211,.136,.096)
        grille(0,2.54,3.587,1.269,.53,3)
        for(let j=0;j<4;j++) box(steel,0,1.11+.319*j,3.922,1.48,.151,.186)
      }
    })
  })
  part(root,'flux',0,5.37,0,({ drum, rim, box, at })=>{
    drum(light,0,0,0,.98,1.104,.671,12)
    drum(hot,0,.592,0,.677,.453,.177)
    rim(hot,0,.14,0,.89,.71,.13)
    for (let i=0;i<4;i++) at(0,0,0,i*TAU/4,()=>{
      box(gun,0,-.169,1.199,1.144,.868,.469,.123,.081)
      box(trim,0,.146,1.188,1.241,.439,.514,.083,.08)
      box(light,0,.365,1.201,.826,.077,.225,.045)
    })
  })
}

function flak(root, { paint, shade, light, hot }) {
  part(root,'truck',0,0,0,({ box, rod, drum, grille }) => {
    box(gun,0,.54,0,2.19,.64,3.31,.26,.13)
    box(shade,0,.83,0,2.71,.48,3.22,.19,.11)
    box(steel,0,1.06,-.37,2.39,.31,2.27,.24,.061)
    drum(gun,0,1.245,-.46,.94,.194)
    box(paint,0,1.106,1.09,2.09,.842,1.17,.179,.069,.076)
    box(glass,0,1.28,1.611,1.78,.42,.27,.091,.064)
    for(const k of [-1,1]) {
      const x=k*1.117
      for (const z of [-1.11,-.1,1.06]) {
        rod(rubber,k*.816,.444,z,k*1.443,.444,z,.447,.447,12)
        rod(steel,k*1.442,.444,z,k*1.517,.444,z,.321)
        rod(gun,k*1.514,.444,z,k*1.573,.444,z,.184)
        box(z>0?ivory:paint,x,1.002,z,.851,.294,.903,.12,.078)
      }
      box(light,k*.417,1.34,1.751,.629,.111,.045)
      box(hot,k*.811,.94,1.67,.323,.158,.06)
      box(amber,k*.833,.86,-1.618,.369,.123,.084)
    }
    grille(0,1.531,1.093,.99,.48,3)
  })
  part(root,'turret',0,1.655,-.464,({ box, rod, drum, at, grille, stripes }) => {
    box(gun,0,0,0,2.163,.652,1.545,.19,.113)
    stripes(0,.332,.591,1.141,.209,5)
    box(paint,0,.339,-.209,1.267,.722,1.29,.194,.108)
    drum(steel,0,.744,-.344,.37,.133)
    box(gun,0,.958,-.406,1.018,.373,.356,.07,.049)
    box(light,0,.972,-.218,.818,.179,.042)
    for (const k of [-1,1]) {
      at(k*.978,.261,0,0,()=>{
        box(paint,0,0,-.394,.798,.788,1.316,.123,.138)
        box(ivory,0,.078,.137,.853,.743,.624,.11,.075)
        grille(0,.392,-.514,.49,.584,3)
        for(const j of [-1,1]) {
          const x=j*.197
          rod(gun,x,.079,.411,x,.079,1.946,.142,.092)
          rod(steel,x,.079,.511,x,.079,.952,.151,.143)
          rod(yellow,x,.079,1.657,x,.079,1.786,.117)
          rod(gun,x,.079,1.788,x,.079,2.077,.142)
          rod(amber,x,.079,2.076,x,.079,2.093,.071)
        }
      },-.452)
    }
  })
}

// A low stance, reverse knees, a single shielded forward gun and a bank
// of rockets on each shoulder keep the silhouette distinct from a Commander.
function walker(root, { paint, shade, light, hot }) {
  for (const k of [-1,1]) {
    part(root,k<0?'leftLeg':'rightLeg',k*1.063,2.34,k*.154,({ box, rod, at })=>{
      box(rubber,0,-2.226,.15,1.305,.228,1.735,.242)
      box(steel,0,-2.013,.153,1.281,.415,1.726,.274,.121)
      for (const x of [-.311,.311]) box(silver,x,-1.864,.674,.429,.37,.84,.073,.097)
      rod(gun,0,-1.907,-.162,0,-1.014,-.645,.447,.386)
      rod(steel,0,-.978,-.625,0,-.092,.276,.423,.38)
      rod(gun,-.563,-.942,-.538,.563,-.942,-.538,.396)
      rod(silver,k*.564,-.942,-.538,k*.693,-.942,-.538,.258)
      rod(silver,k*.427,-1.931,.031,k*.427,-.271,.469,.11)
      rod(gun,k*.427,-1.931,.031,k*.427,-1.109,.243,.172)
      at(0,-1.448,-.26,0,()=>{
        box(paint,0,0,0,1.032,1.042,1.04,.164,.11)
        box(ivory,0,.056,.342,1.123,.371,.461,.094,.078)
      },-.49)
      at(0,-.354,-.032,0,()=>box(paint,0,0,0,1.176,1.37,1.011,.18,.178),.69)
    })
  }
  part(root,'torso',0,0,0,({ box, rod, drum, crest, at, grille })=>{
    box(gun,0,2.298,0,2.82,.878,1.432,.268,.166)
    drum(steel,0,2.811,0,1.043,.571)
    drum(light,0,3.073,0,.972,.119)
    box(gun,0,3.717,-.059,2.467,1.326,2.723,.362,.177)
    box(paint,0,4.17,.014,2.365,1.186,2.62,.338,.25)
    box(shade,0,4.728,.216,1.428,.284,1.596,.206,.099)
    crest(0,4.88,.136,1.09)
    box(glass,0,4.316,1.236,1.366,.549,.539,.135,.088)
    box(light,0,4.341,1.511,.993,.173,.053)
    box(hot,0,4.343,1.541,.507,.084,.021)
    box(steel,0,3.57,1.243,1.44,.878,.922,.182,.153)
    rod(gun,0,3.586,1.478,0,3.716,2.791,.457,.314)
    rod(silver,0,3.629,1.903,0,3.669,2.269,.437,.398)
    rod(gun,0,3.697,2.469,0,3.773,3.097,.476)
    rod(light,0,3.776,3.096,0,3.778,3.117,.322)
    rod(rubber,0,3.779,3.116,0,3.781,3.129,.208)
    for (const k of [-1,1]) {
      box(steel,k*.687,3.842,-1.379,.91,1.538,.791,.125,.113)
      grille(k*.687,4.617,-1.375,.557,.481,3)
      rod(gun,k*.966,3.879,0,k*1.717,3.879,0,.594)
      at(k*1.678,4.159,.013,0,()=>{
        box(gun,0,0,-.059,1.291,1.549,2.059,.146,.164)
        box(paint,0,.138,-.218,1.415,1.492,1.976,.17,.148)
        box(ivory,0,.061,.716,1.399,1.381,.531,.131,.083)
        grille(0,.89,-.403,.833,.986,4)
        box(rubber,0,.095,.964,1.119,1.124,.136,.075)
        for (const x of [-.254,.254]) for (const y of [-.162,.342]) {
          rod(steel,x,y,1.024,x,y,1.123,.222)
          rod(amber,x,y,1.121,x,y,1.196,.142,.093)
        }
      },-.244)
    }
  })
}

function lancer(root, { paint, trim, light, hot }) {
  part(root,'outriggers',0,0,0,({ box, rod, drum, at, grille })=>{
    box(gun,0,.493,0,1.09,.592,3.296,.299,.081)
    box(silver,0,.714,.183,.997,.516,2.747,.326,.13)
    drum(gun,0,.977,-.127,.651,.161)
    for (const k of [-1,1]) {
      rod(gun,k*.278,.549,.531,k*1.087,.491,.91,.287)
      rod(gun,k*.244,.511,-.391,k*1.212,.515,-.844,.333)
      at(k*1.087,0,0,-k*.186,()=>{
        for(const z of [-.981,.927]) {
          rod(rubber,-.276,.342,z,.276,.342,z,.351,.351,12)
          rod(steel,k*.276,.342,z,k*.308,.342,z,.238)
          rod(light,k*.308,.342,z,k*.324,.342,z,.142)
        }
        box(steel,0,.657,0,.884,.429,3.118,.248,.103)
        box(paint,0,.906,-.09,.796,.482,3.05,.229,.111,.03)
        box(ivory,0,.984,.776,.813,.369,.383,.066,.087)
        box(hot,0,.771,1.475,.35,.128,.079)
        box(trim,0,1.145,-.062,.254,.063,1.107,.046)
        grille(0,1.161,-.976,.443,.674,4)
        rod(gun,0,.784,-1.263,0,.784,-1.742,.351,.247)
        rod(light,0,.784,-1.739,0,.784,-1.826,.233)
      })
    }
  })
  part(root,'turret',0,1.368,-.084,({ box, rod, grille })=>{
    box(gun,0,0,-.407,1.258,.613,1.908,.18,.14)
    box(paint,0,.203,-.393,1.236,.653,1.891,.243,.107,.048)
    grille(0,.54,-.751,.67,.446,3)
    box(glass,0,.49,-.02,.837,.267,.747,.139,.079)
    box(light,0,.55,.336,.509,.133,.078)
    for (const k of [-1,1]) {
      const x=k*.234
      box(gun,x,.036,1.919,.267,.415,3.151,.069,.065)
      box(silver,x,.11,1.324,.286,.375,1.71,.065,.078)
      box(paint,x,.073,3.119,.299,.449,.683,.057,.052)
      box(light,x,.082,3.462,.12,.236,.033)
    }
    rod(hot,0,.098,.448,0,.098,3.208,.087,.056)
    for(let j=0;j<3;j++) box(light,0,.31,.709+j*.293,.618,.055,.133)
  })
}

function bomber(root, { paint, shade, trim, light, hot }) {
  part(root,'airframe',0,4.5,0,({ box, rod, at, skin, p, grille, crest })=>{
    box(gun,0,-.051,.383,1.431,.675,3.544,.459,.155)
    box(paint,0,.146,.327,1.402,.596,3.563,.448,.133)
    box(glass,0,.439,1.094,.988,.494,1.293,.293,.139)
    box(light,0,.509,1.729,.537,.113,.076)
    crest(0,.46,-.238,.872)
    for (const k of [-1,1]) {
      // Wing panels widen smoothly from the nose to a clipped trailing edge.
      const profile=(y,shrink)=> {
        const contour=[
          p(k*.382,y,-1.441+shrink),p(k*1.271,y,-1.196+shrink),
          p(k*(2.986-shrink),y,-1.879+shrink),p(k*(3.006-shrink),y,-.694),
          p(k*.382,y,1.892-shrink)
        ]
        return k<0?contour.reverse():contour
      }
      skin(shade,[profile(-.174,.19),profile(-.028,0)])
      skin(paint,[profile(-.028,0),profile(.128,.139)])
      at(k*1.815,.142,.222,k*.779,()=>{
        box(ivory,0,.002,0,2.394,.071,.267,.075,.03)
        box(trim,0,.002,-.211,2.257,.064,.123,.035)
      })
      at(k*2.184,.062,-1.354,k*.353,()=>{
        box(gun,0,0,0,1.107,.24,.347,.069,.042)
        box(light,0,.019,-.183,.849,.124,.057)
      })
      const x=k*.981
      box(steel,x,-.013,-.246,.83,.62,2.281,.207,.112)
      box(paint,x,.22,-.238,.834,.466,2.133,.166,.112)
      grille(x,.457,-.562,.526,.816,4)
      box(gun,x,.043,.886,.753,.346,.134,.058)
      box(amber,x,.078,.953,.461,.078,.048)
      rod(gun,x,.01,-1.048,x,.01,-1.578,.361,.289)
      rod(light,x,.01,-1.564,x,.01,-1.646,.257)
      rod(hot,x,.01,-1.644,x,.01,-1.659,.151)
      at(k*1.391,.356,-.642,k*.13,()=>{
        box(steel,0,0,0,.142,.861,.798,.038,.047)
        box(light,0,.442,0,.121,.074,.647)
      },-.393,-k*.482)
      box(amber,2.853*k,.066,-1.268,.14,.134,.433)
    }
  })
}

function colossus(root, { paint, shade, trim, light, hot }) {
  part(root,'tracks',0,0,0,({ box, rod, drum, grille, stripes })=>{
    box(gun,0,.674,0,4.21,1.124,4.92,.569,.199)
    box(steel,0,1.134,0,3.81,.748,5.063,.515,.176)
    box(paint,0,1.293,1.791,2.491,.678,1.632,.221,.198)
    drum(gun,0,1.621,-.232,1.432,.368)
    grille(0,1.534,-1.992,1.739,.617,4)
    stripes(0,1.638,2.185,1.434,.247,6)
    for(const k of [-1,1]) {
      const x=k*1.89
      box(shade,x,1.12,0,.91,.683,1.058,.125,.119)
      for (const j of [-1,1]) {
        const z=j*1.395
        box(rubber,x,.542,z,1.079,1.074,2.5,.244,.106)
        for (const i of [-1,0,1]) {
          const b=z+i*.748
          rod(gun,x+k*.51,.53,b,x+k*.57,.53,b,.376)
          rod(steel,x+k*.571,.534,b,x+k*.604,.534,b,.242)
        }
        box(steel,x,1.027,z,1.242,.623,2.598,.185,.135)
        box(paint,x,1.324,z,1.216,.653,2.396,.206,.137)
        box(ivory,x,1.402,j*2.062,1.258,.528,.464,.085,.114)
        box(j>0?hot:amber,x,1.086,j*2.658,.622,.18,.108)
        grille(x,1.658,z*.823,.675,.774,4)
      }
    }
  })
  part(root,'turret',0,2.13,-.272,({ box, rod, crest, grille, stripes })=>{
    box(gun,0,.026,-.269,3.211,1.126,3.079,.527,.172)
    box(paint,0,.31,-.347,3.269,1.089,2.984,.429,.191,.105)
    box(shade,0,.814,-.172,1.487,.318,1.628,.186,.071)
    box(trim,0,.962,-.227,1.316,.133,1.351,.137,.041)
    crest(0,1.038,-.222,1.096)
    box(glass,0,.69,.788,1.324,.398,.681,.154,.094)
    box(light,0,.732,1.139,.984,.167,.063)
    for(const k of [-1,1]) {
      const x=k*.678
      box(steel,k*1.612,.21,-.517,.633,1.153,2.11,.149,.136)
      box(ivory,k*1.583,.396,-.324,.721,.872,1.398,.119,.127)
      box(shade,k*1.718,.176,-.698,.683,.679,2.586,.137,.081)
      box(amber,k*1.716,.219,.581,.388,.168,.077)
      stripes(k*1.708,.535,-1.513,.501,.406,3)
      for(let i=0;i<3;i++) box(gun,k*1.654,.836,-.581+i*.29,.306,.068,.115)
      grille(k*1.031,.871,-.865,.627,1.128,6)
      box(steel,x,0,1.061,.981,.846,1.094,.161,.122)
      rod(gun,x,0,1.316,x,0,4.233,.326,.23)
      rod(silver,x,0,1.684,x,0,2.822,.346,.257)
      rod(light,x,0,2.9,x,0,3.107,.293)
      box(gun,x,0,3.932,.762,.704,1.274,.138,.111)
      box(paint,x,.142,3.826,.779,.519,.736,.109,.104)
      rod(steel,x,0,4.474,x,0,4.661,.276)
      rod(rubber,x,0,4.66,x,0,4.672,.198)
      rod(amber,x,0,4.671,x,0,4.681,.128)
      box(amber,k*1.083,.414,-1.824,.491,.129,.077)
    }
  })
}

// A slow ring behind the Vesper Commander's shoulders.
function halo(root, { light }) {
  part(root,'flux',0,4.7,0,({ rim, box, at })=>{
    rim(silver,0,0,0,2.95,2.72,.16,28)
    for (let i=0;i<4;i++) at(0,0,0,i*TAU/4,()=>box(light,0,0,2.84,.62,.24,.3,.08))
  })
}

// An upright gem with a bright core, held off the hull by its cradle.
function crystal({ drum }, y, r, h, light, hot) {
  drum(light,0,y-h*.31,0,.04,h*.38,r,6)
  drum(hot,0,y,0,r,h*.24,r,6)
  drum(light,0,y+h*.31,0,r,h*.38,.04,6)
}

function skiff(root, { paint, trim, shade, light, hot }) {
  part(root,'float',0,.46,0,({ box, skin, p, at, rod, grille })=>{
    // Plan contour of a broad arrowhead with a notched stern.
    const plan=(y,s)=>[[0,2.25],[-.62,1.35],[-1.5,-.5],[-1.36,-1.5],[-.5,-1.22],[.5,-1.22],[1.36,-1.5],[1.5,-.5],[.62,1.35]]
      .map(([x,z])=>p(x*s,y,z*s))
    skin(gun,[plan(0,.8),plan(.22,1)])
    skin(paint,[plan(.22,1),plan(.46,.97),plan(.68,.68)],true,true)
    box(light,0,-.02,-.1,1.5,.06,1.7,.4)
    for(const k of [-1,1]) {
      box(ivory,k*.98,.56,-.72,.44,.2,1.12,.12,.07)
      at(k*1.22,.72,-1.12,0,()=>box(shade,0,0,0,.12,.72,.9,.03,.05,.02),-.35,-k*.3)
      rod(gun,k*.86,.3,-1.1,k*.86,.3,-1.62,.27,.22)
      rod(light,k*.86,.3,-1.6,k*.86,.3,-1.68,.19)
      box(trim,k*.52,.62,.72,.12,.08,.95,.03)
    }
    box(hot,0,.44,1.72,.34,.08,.4,.05)
    grille(0,.69,-.86,.62,.42,3)
  })
  part(root,'turret',0,1.34,-.12,({ box, drum, rod })=>{
    drum(silver,0,-.16,0,.62,.18,.56,14)
    box(paint,0,.08,-.1,.98,.4,1.18,.3,.12,.04)
    box(glass,0,.28,.14,.56,.2,.5,.14,.06)
    for(const k of [-1,1]) {
      rod(gun,k*.2,.06,.3,k*.2,.06,1.55,.1,.075)
      rod(silver,k*.2,.06,.55,k*.2,.06,.95,.13)
    }
    rod(hot,0,.06,.5,0,.06,1.4,.045)
  })
}

function arc(root, { paint, shade, light, hot }) {
  part(root,'float',0,.5,0,({ box, drum, rim, at })=>{
    drum(gun,0,.06,0,1.45,.3,1.75,18)
    rim(paint,0,.36,0,1.82,1.18,.36,18)
    drum(shade,0,.46,0,1.2,.42,.95,18)
    drum(light,0,-.12,0,1.25,.06,1.25,18)
    for(let i=0;i<6;i++) at(0,0,0,(i+.5)*TAU/6,()=>{
      box(ivory,0,.38,1.62,.62,.42,.5,.12,.09)
      box(light,0,.42,1.89,.34,.09,.05)
    })
    box(silver,0,.42,1.95,.5,.3,.7,.14,.08)
  })
  part(root,'turret',0,1.3,0,({ drum, rim, rod, at })=>{
    drum(silver,0,.1,0,.62,.4,.4,14)
    drum(gun,0,.72,0,.26,1.1,.2,10)
    for(let i=0;i<3;i++) rim(i===1?paint:silver,0,.5+i*.34,0,.66-i*.1,.3,.13,16)
    drum(light,0,1.62,0,.2,.26,.42,10)
    drum(hot,0,1.86,0,.42,.24,.18,10)
    for(let i=0;i<3;i++) at(0,0,0,i*TAU/3,()=>{
      rod(silver,0,.2,.66,0,1.2,1.02,.09,.06)
      rod(light,0,1.2,1.02,0,1.44,.94,.075,.03)
    })
  })
}

function prism(root, { paint, trim, shade, light, hot }) {
  part(root,'base',0,0,0,({ box, drum, at, rod, grille })=>{
    box(gun,0,.62,0,2.7,.6,3.7,.7,.15)
    box(paint,0,1.02,0,2.5,.6,3.5,.75,.22,.1)
    drum(silver,0,1.38,0,1.12,.2,1,18)
    for(const x of [-1,1]) for(const z of [-1,1]) at(x*1.5,0,z*1.35,-x*z*.35,()=>{
      box(rubber,0,.42,0,.86,.84,1.75,.24,.14)
      box(shade,0,.86,0,.98,.44,1.6,.26,.14)
      box(ivory,0,1.06,z*.42,.7,.2,.62,.12,.06)
      rod(silver,x*.42,.44,0,x*.48,.44,0,.3)
      rod(light,x*.48,.44,0,x*.5,.44,0,.18)
    })
    box(light,0,.92,1.78,.8,.12,.06)
    grille(0,1.34,-1.38,1,.42,3)
    box(trim,0,1.36,1.32,.7,.08,.28,.08)
  })
  part(root,'turret',0,1.5,0,({ box, rod })=>{
    box(paint,0,.25,-.2,1.5,.5,1.9,.4,.14)
    for(const k of [-1,1]) {
      // Two swept arms cradle the crystal and focus it over the bow.
      rod(gun,k*.62,.3,-.55,k*1.12,1.9,-.1,.26,.18)
      rod(silver,k*1.12,1.85,-.12,k*.72,3.35,.15,.18,.08)
      rod(gun,k*.6,.42,.5,k*.42,1.2,2.2,.18,.1)
      rod(hot,k*.42,1.2,2.2,k*.41,1.26,2.34,.09)
      box(ivory,k*1.12,1.85,-.1,.42,.66,.6,.14,.09)
    }
    box(glass,0,.5,.62,.7,.24,.5,.16,.07)
  })
  part(root,'lens',0,3.75,.05,tools=>crystal(tools,0,.62,2,light,hot))
}

const makers = {
  commander, generator, extractor, factory, turret, radar, drone,
  lab, wind, depot, converter, fusion, flak, walker, lancer, bomber, colossus, skiff, arc, prism,
  tank: (root, colors) => armor(root, colors, false),
  artillery: (root, colors) => armor(root, colors, true),
  scout: (root, colors) => rover(root, colors, false),
  engineer: (root, colors) => rover(root, colors, true)
}
const templates = new Map()

/** Return a fresh hierarchy. Materials and geometries are shared between instances. */
export function createModel(kind, team = 0, faction = 'combine') {
  const key = kind + '-' + team + '-' + faction
  if (!templates.has(key)) {
    const root = new THREE.Group()
    root.name = kind
    root.userData.kind = kind
    finish = finishes[faction]
    makers[kind](root, palettes[team] ?? palettes[0])
    if (faction === 'array' && kind === 'commander') halo(root, palettes[team])
    finish = finishes.combine
    templates.set(key, root)
  }
  return templates.get(key).clone()
}

/** t is in seconds, turn is local yaw in radians. Never change the world pose. */
export function animateModel(group, t, moving = false, turn = 0) {
  for (const joint of group.children) {
    switch (joint.name) {
      case 'leftLeg':
      case 'rightLeg': {
        const phase = t*8.8 + (joint.name === 'leftLeg' ? 0 : Math.PI)
        const angle = moving ? Math.sin(phase)*.31 : 0
        const swing = moving ? Math.max(0, -Math.cos(phase)) : 0
        // Pivot on the toe or heel during stance and clear the floor on return.
        const halfFoot = group.userData.kind === 'walker' ? .8675 : .79
        const sole = Math.sin(angle) * (.15 + (angle>0 ? halfFoot : -halfFoot))
        joint.rotation.x = angle
        joint.position.y = joint.userData.height * Math.cos(angle) + sole + .274*swing*swing
        break
      }
      case 'torso':
        joint.rotation.y = turn
        joint.rotation.z = moving ? .029*Math.sin(t*8.8) : 0
        joint.position.y = moving ? .076*Math.cos(t*17.6) : .028*Math.sin(t*2)
        break
      case 'airframe':
        joint.position.y = joint.userData.height + .135*Math.sin(t*3.7)
        joint.rotation.x = moving ? .146 : 0
        joint.rotation.z = .064*Math.cos(t*2.3)
        joint.rotation.y = turn
        break
      case 'turret': joint.rotation.y = turn; break
      case 'float': joint.position.y = joint.userData.height + .06*Math.sin(t*2.6); break
      case 'dish': joint.rotation.y = t*.714; break
      case 'fan': joint.rotation.y = t*3.7; break
      case 'coil': joint.rotation.y = -t*.92; break
      case 'lens':
        joint.rotation.y = t*.84
        joint.position.y = joint.userData.height + .126*Math.sin(t*2.13)
        break
      case 'windRotor': joint.rotation.z = t*1.92; break
      case 'pallet': joint.position.y = joint.userData.height+.558*(1-Math.cos(t*1.64)); break
      case 'ingot':
        joint.rotation.y = t*1.76
        joint.position.y = joint.userData.height+.099*Math.sin(t*2.69)
        break
      case 'flux': joint.rotation.y = -t*1.45; break
      case 'drill':
        joint.rotation.y = t*2.84
        joint.position.y = Math.sin(t*2.51)*.127
        break
    }
  }
}
