import * as T from 'three'
import { crossings, riverX, riverWidth } from '../shared/map.js'

// A crossing must land on both banks at every point along the road. The
// middle channel cuts diagonally under its bridge, so it gets a longer span.
const halfWidth = 8.5
const spans = crossings.map(z => {
  let left = Infinity, right = -Infinity
  for (let v = z - halfWidth; v <= z + halfWidth; v += .125) {
    const x = riverX(v), r = riverWidth(v) + 2.15
    left = Math.min(left, x - r)
    right = Math.max(right, x + r)
  }
  return { z, left: Math.floor(left * 2) / 2, right: Math.ceil(right * 2) / 2 }
})

export function onBridge(x, z, padding = 0) {
  return spans.some(b => Math.abs(z-b.z) <= halfWidth+padding &&
    x >= b.left-padding && x <= b.right+padding)
}

const iron = 0x303b46, seam = 0x232e36, steel = 0x586773, trim = 0xa0aaab
const edge = 0xedb648, ivory = 0xe3dec6, amber = -0xffb73a

export function bridges(scene) {
  const batches = { beam: [], pier: [], deck: [], light: [] }
  const obj = new T.Object3D()
  function beam(color, x, y, z, w, h, d, yaw = 0, type = 'beam') {
    obj.position.set(x, y, z)
    obj.rotation.set(0, yaw, 0)
    obj.scale.set(w, h, d)
    obj.updateMatrix()
    batches[color < 0 ? 'light' : type].push([obj.matrix.clone(), new T.Color(Math.abs(color))])
  }

  for (const { z, left, right } of spans) {
    const length = right-left, middle = (left+right)/2
    const count = 2*Math.round(length/8.2), dx = length/count
    // Deep girders under the inset roadway. Slabs finish at y=.23.
    beam(iron, middle, -.52, z, length, 1.34, 16.94)
    beam(steel, middle, .17, z, length, .088, .86)
    for (let i = 0; i < count; i++) {
      const x = left + dx*(i+.5)
      beam(ivory, x, .228, z, dx*.59, .035, .135)
      for (const k of [-1,1]) {
        const side = z+k*8.23
        beam(i%2 ? 0x888f90 : 0x8d9394, x, .16, z+k*3.55, dx-.054, .14, 6.121, 0, 'deck')
        // Narrow drain and painted edge inside the rail.
        beam(edge, x, .237, z+k*6.239, dx-.089, .023, .123)
        beam(steel, x, .16, z+k*7.188, dx-.081, .135, 1.059)
        beam(seam, x, .232, z+k*7.172, dx*.63, .037, .539)
        for (let j=-2; j<=2; j++) beam(steel, x+j*.117*dx, .258, z+k*7.172, .174, .055, .526)
        for (const s of [-1,1]) {
          beam(steel, x+s*(dx/2-.253), .241, z+k*.759, .149, .034, .309)
          beam(steel, x+s*(dx/2-.253), .241, z+k*5.93, .149, .034, .309)
        }
        // Repeating buttresses are visible from both banks.
        beam(steel, x, -.37, side, dx-.098, 1.428, .859)
        beam(iron, x, .437, side, dx-.13, .247, .903)
        beam(trim, x, .586, side, dx-.168, .101, .704)
        beam(steel, x, .757, side, dx, .236, .323)
        beam(edge, x, .883, side, dx*.23, .031, .348)
        beam(iron, x, -.714, side+k*.415, dx*.83, .877, .174)
      }
    }
    for (const k of [-1,1]) {
      const side = z+k*8.23
      for (let i=0; i<=count; i++) {
        const end = i===0 || i===count
        const x = end ? (i===0 ? left+.76 : right-.76) : left+i*dx
        if (!end && i%2) {
          beam(iron, x, .437, side, .496, 1.179, .779)
          beam(edge, x, 1.042, side, .48, .087, .773)
          continue
        }
        const w = end ? 1.724 : 1.313
        beam(steel, x,-1.219,side, w*1.218,3.804,1.914,0,'pier')
        beam(iron, x,.418,side, w,.969,1.214)
        beam(trim, x,.957,side, w,.144,1.237)
        beam(iron, x,1.117,side, w*.827,.218,.984)
        beam(amber, x,1.258,side, w*.635,.143,.456)
        beam(edge, x,.559,side+k*.621, w*.726,.219,.074)
        if (end) {
          // Striped steel sill and paired amber warning lamps at the abutment.
          const direction = i===0 ? -1 : 1
          beam(seam,x+direction*.504,.259,z+k*3.612,.453,.045,7.224)
          for (let j=0; j<9; j++) {
            beam(edge,x+direction*.504,.288,z+k*(.37+j*.806),.297,.037,.409,.483)
          }
          beam(steel,x,.98,side+k*.548,.623,.997,.621)
          beam(amber,x,1.575,side+k*.548,.424,.246,.406)
        }
      }
    }
  }

  // One shared concrete grain field and four instanced draws for the map.
  const n = 128, data = new Uint8Array(n*n*4)
  let seed = 59162
  for (let i=0; i<data.length; i+=4) {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    const v = Math.floor(i/(4*n))/n
    const tire = Math.abs(v-.5)-.202
    const wear = 33*Math.exp(-tire*tire*210)
    data[i]=data[i+1]=data[i+2]=194+(seed>>>26)*.95-wear
    data[i+3]=255
  }
  const grain = new T.DataTexture(data,n,n)
  grain.magFilter = T.LinearFilter
  grain.minFilter = T.LinearMipmapLinearFilter
  grain.generateMipmaps = true
  grain.needsUpdate = true
  const metal = new T.MeshStandardMaterial({ roughness:.74, metalness:.23 })
  const concrete = new T.MeshStandardMaterial({ map:grain, roughness:.93 })
  const lights = new T.MeshBasicMaterial({ toneMapped:false })
  const box = new T.BoxGeometry(), column = new T.CylinderGeometry(.5,.5,1,8)
  for (const [name, instances] of Object.entries(batches)) {
    const material = name==='light' ? lights : name==='deck' ? concrete : metal
    const mesh = new T.InstancedMesh(name==='pier' ? column : box, material, instances.length)
    instances.forEach(([matrix,color],i) => {
      mesh.setMatrixAt(i,matrix)
      mesh.setColorAt(i,color)
    })
    mesh.castShadow = mesh.receiveShadow = name!=='light'
    mesh.name = 'bridge-' + name
    scene.add(mesh)
  }
}
