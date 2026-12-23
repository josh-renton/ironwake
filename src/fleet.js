import * as T from 'three'
import { createModel, animateModel } from './models.js'
import { DEFS } from '../shared/defs.js'

// Draws every unit of a design together. One posed model per design acts as a
// stencil: each unit poses it in turn and its parts are recorded as instances,
// so an army costs the same few draw calls as a single vehicle.
class Batch {
  constructor(scene, geometry, material, shadows) {
    Object.assign(this, { scene, geometry, material, shadows, count: 0 })
    this.grow(16)
  }

  grow(size) {
    const old = this.mesh
    const mesh = this.mesh = new T.InstancedMesh(this.geometry, this.material, size)
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    // Units off screen are never recorded, so there is nothing left to cull.
    mesh.frustumCulled = false
    mesh.castShadow = mesh.receiveShadow = this.shadows
    if (old) {
      mesh.instanceMatrix.array.set(old.instanceMatrix.array)
      this.scene.remove(old)
      old.dispose()
    }
    this.scene.add(mesh)
  }

  add(matrix) {
    if (this.count === this.mesh.instanceMatrix.count) this.grow(this.count * 2)
    this.mesh.setMatrixAt(this.count++, matrix)
  }

  flush() {
    const { mesh, count } = this
    mesh.count = count
    mesh.visible = count > 0
    if (count) {
      mesh.instanceMatrix.clearUpdateRanges()
      mesh.instanceMatrix.addUpdateRange(0, count * 16)
      mesh.instanceMatrix.needsUpdate = true
    }
    this.count = 0
  }
}

export class Fleet {
  constructor(scene, shade) {
    this.scene = scene
    this.rubble = new T.MeshStandardMaterial({ color: 0x393839, roughness: 1 })
    this.designs = new Map()
    this.shades = new Batch(scene, new T.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), shade, false)
    this.spot = new T.Matrix4()
  }

  design(kind, team, faction, wreck) {
    const key = kind + team + faction + wreck
    if (this.designs.has(key)) return this.designs.get(key)
    const model = createModel(kind, team, faction)
    if (wreck) {
      if (DEFS[kind].air) model.getObjectByName('airframe').position.y = 0.31
      model.rotation.z = 0.42
      model.scale.set(0.77, 0.27, 0.78)
    }
    const parts = []
    model.traverse(o => {
      if (o.isMesh) parts.push([o, new Batch(this.scene, o.geometry, wreck ? this.rubble : o.material, o.castShadow)])
    })
    const design = { model, parts }
    this.designs.set(key, design)
    return design
  }

  shadow(x, y, z, r) {
    this.shades.add(this.spot.makeScale(r, r, r).setPosition(x, y, z))
  }

  // Units turn and move their parts. Wrecks keep the pose they were given.
  add({ kind, team = 0, faction, x, y, z, yaw, progress, clock, moving, aim, wreck = false }) {
    const { model, parts } = this.design(kind, team, faction, wreck)
    model.position.set(x, y, z)
    if (!wreck) {
      model.rotation.y = yaw
      model.scale.y = 0.12 + 0.88 * progress
      animateModel(model, clock, moving, aim)
    }
    model.updateMatrixWorld(true)
    for (const [part, batch] of parts) batch.add(part.matrixWorld)
  }

  flush() {
    this.shades.flush()
    for (const { parts } of this.designs.values()) for (const [, batch] of parts) batch.flush()
  }
}
