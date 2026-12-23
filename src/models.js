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
  draw({ box, drum, rod, rim, grille, stripes, crest, at, circle, skin })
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

const makers = {
  commander, generator, extractor, factory, turret, radar, drone,
  tank: (root, colors) => armor(root, colors, false),
  artillery: (root, colors) => armor(root, colors, true),
  scout: (root, colors) => rover(root, colors, false),
  engineer: (root, colors) => rover(root, colors, true)
}
const templates = new Map()

/** Return a fresh hierarchy. Materials and geometries are shared between instances. */
export function createModel(kind, team = 0) {
  const key = kind + '-' + team
  if (!templates.has(key)) {
    const root = new THREE.Group()
    root.name = kind
    root.userData.kind = kind
    makers[kind](root, palettes[team] ?? palettes[0])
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
        const sole = (angle > 0 ? .94 : -.64) * Math.sin(angle)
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
      case 'dish': joint.rotation.y = t*.714; break
      case 'fan': joint.rotation.y = t*3.7; break
      case 'coil': joint.rotation.y = -t*.92; break
      case 'drill':
        joint.rotation.y = t*2.84
        joint.position.y = Math.sin(t*2.51)*.127
        break
    }
  }
}
