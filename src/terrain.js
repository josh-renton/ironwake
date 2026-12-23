import * as T from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { WIDTH as W, HEIGHT as H, cliffs, deposits, crossings, riverX, riverWidth, shore } from '../shared/map.js'
import { bridges, onBridge } from './bridges.js'

export function rng(seed) {
  return () => ((seed = Math.imul(1664525,seed)+1013904223|0) >>> 0) / 4294967296
}
const random = rng(238)
const lut = Float32Array.from({length: 65536}, () => random()-.5)
const mix = (a,b,t) => a + (b-a)*t
const clamp = a => Math.max(0,Math.min(1,a))
function noise(x,z,mask=255) {
  const i=Math.floor(x), j=Math.floor(z), a=i&mask, b=(i+1)&mask, c=(j&mask)<<8, d=((j+1)&mask)<<8
  let u=x-i, v=z-j
  u*=u*(3-2*u); v*=v*(3-2*v)
  return mix(mix(lut[c+a],lut[c+b],u),mix(lut[d+a],lut[d+b],u),v)
}
export function height(x,z) {
  const bank=shore(x,z)
  if(onBridge(x,z)) return .165
  const y=noise(x*.08,z*.08)*.63+noise(x*.19,z*.19)*.19
    + noise(x*.034,z*.034)*.95 - clamp((1.7-bank)/4)*2.3
  // Ease dry approaches onto the deck without lifting the river at the rails.
  return bank>1.1 && onBridge(x,z,1.2) ? mix(y,.15,.61) : y
}
function surface(x,z) {
  if(x>110){x=W-x;z=H-z}
  const bend = 125 - 17*clamp((83-x)/51) + Math.sin(x*.19)*1.55
  const path=Math.abs(bend-z) + Math.max(0,30-x)
  const fork=Math.abs(x-51-(110-z)*.92 + 3.4*Math.sin(z*.17))*.78+Math.max(0,z-115,49-z)
  const spur=Math.abs(z-80+3.3*Math.sin((x-103)*.17))+Math.max(0,73-x)
  return Math.min(path,fork,spur,Math.hypot((x-36)*.68,z-104)*.86)
}

// A grainy seamless albedo and bump field shared by the grass, dirt and stone.
function detailTexture(rand) {
  const n=768, bytes=new Uint8Array(n*n*4)
  for(let y=0;y<n;y++) for(let x=0;x<n;x++) {
    const u=x/n,v=y/n
    const a=noise(u*16,v*16,15), b=noise(u*64,v*64,63), c=noise(u*256,v*256)
    const shade=196+a*37+b*54+c*65+(rand()-.5)*69
    const grit=rand()<.022?rand()*90-30:0
    const i=4*(y*n+x)
    bytes[i]=Math.min(255,shade+grit+b*12)
    bytes[i+1]=Math.min(255,shade+grit)
    bytes[i+2]=Math.min(255,shade+grit-b*33)
    bytes[i+3]=255
  }
  const tex=new T.DataTexture(bytes,n,n)
  tex.wrapS=tex.wrapT=T.RepeatWrapping
  tex.magFilter=T.LinearFilter; tex.minFilter=T.LinearMipmapLinearFilter
  tex.generateMipmaps=true; tex.needsUpdate=true
  tex.anisotropy=4
  return tex
}

// Keep one continuous set of vertex normals and UVs, but draw only the index
// rectangles whose bounds intersect the camera. This also avoids border seams.
function tiledPlane(scene,geo,material,receiveShadow) {
  const {widthSegments:nx,heightSegments:nz}=geo.parameters
  const p=geo.attributes.position, step=64
  const point=new T.Vector3()
  for(let z=0; z<nz; z+=step) for(let x=0; x<nx; x+=step) {
    const w=Math.min(step,nx-x), h=Math.min(step,nz-z)
    const tile=new T.BufferGeometry(), bounds=new T.Box3()
    const indices=new geo.index.array.constructor(w*h*6)
    for(let row=0; row<=h; row++) {
      const offset=((z+row)*nx+x)*6
      if(row<h) indices.set(geo.index.array.subarray(offset,offset+w*6),row*w*6)
      const start=(z+row)*(nx+1)+x
      for(let i=start;i<=start+w;i++) bounds.expandByPoint(point.fromBufferAttribute(p,i))
    }
    for(const [key,attr] of Object.entries(geo.attributes)) tile.setAttribute(key,attr)
    tile.setIndex(new T.BufferAttribute(indices,1))
    tile.boundingBox=bounds
    tile.boundingSphere=bounds.getBoundingSphere(new T.Sphere())
    const mesh=new T.Mesh(tile,material)
    mesh.receiveShadow=receiveShadow
    scene.add(mesh)
  }
}

function ground(scene,detail) {
  const geo=new T.PlaneGeometry(W+60,H+60,528,416)
  geo.rotateX(-Math.PI/2);geo.translate(W/2,0,H/2)
  const {position:p,uv}=geo.attributes
  const cols=new Float32Array(p.count*3)
  const c=new T.Color(), light=new T.Color(0x9da754), deep=new T.Color(0x406837), dry=new T.Color(0xa28e64)
  const stone=new T.Color(0x736e5c), gravel=new T.Color(0xc4ac83)
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),z=p.getZ(i),bank=shore(x,z),path=surface(x,z)
    let cliff=100
    for(const a of cliffs){
      const dx=x-a.x,dz=z-a.z
      if(Math.abs(dx)<18&&Math.abs(dz)<18) cliff=Math.min(cliff,Math.sqrt(dx*dx+dz*dz)-a.r)
    }
    const f=noise(x*.38,z*.38),g=noise(x*1.1,z*1.1),l=noise(x*.059,z*.059)
    const grass=clamp(.46+l*.89+noise(x*.137,z*.137)*.65+f*.43+g*.46)
    const edge=Math.min(bank,cliff)
    const dirt=clamp((4.8-path+f*4+g*2)/3)
    c.copy(deep).lerp(light,grass)
    c.lerp(dry,clamp(.2+noise(x*.105+50,z*.12)*.95+g*.75)*.8)
    c.lerp(stone,clamp((4-edge+f*3+g*3)*.24))
    c.lerp(gravel,clamp(1.15-bank*.54+g*.65)*.86)
    c.lerp(dry,dirt*.93).lerp(gravel,dirt*clamp(1-Math.abs(path-1.48)*1.65)*.58)
    c.multiplyScalar((.94+f*.36+g*.42+l*.16)*(1-clamp((1-cliff)*.21)*.65))
    c.toArray(cols,i*3)
    p.setY(i,height(x,z)+g*.083)
    uv.setXY(i,x/29,z/29)
  }
  geo.setAttribute('color',new T.BufferAttribute(cols,3));geo.computeVertexNormals()
  const mat=new T.MeshStandardMaterial({vertexColors:true,map:detail,roughness:1,bumpMap:detail,bumpScale:.06})
  tiledPlane(scene,geo,mat,true)
  const bounds=new T.BufferGeometry().setFromPoints([[0,0],[W,0],[W,H],[0,H],[0,0]].map(([x,z])=>new T.Vector3(x,.68,z)))
  const line=new T.Line(bounds,new T.LineDashedMaterial({color:0xffdf98,dashSize:1.2,gapSize:.55,transparent:true,opacity:.55}))
  line.computeLineDistances();scene.add(line)
}

// Shallow animated alpine river flowing beneath the bridge decks.
function river(scene,detail) {
  const geo=new T.PlaneGeometry(1,H+60,20,440)
  const p=geo.attributes.position
  for(let i=0;i<p.count;i++){
    const z=H/2-p.getY(i), u=p.getX(i)*2
    p.setXYZ(i,riverX(z)+u*(riverWidth(z)+2.3),-.69,z)
  }
  const material=new T.ShaderMaterial({
    uniforms:{clock:{value:0},detail:{value:detail}},
    vertexShader:`
      varying vec2 loc; varying float dist;
      void main(){loc=position.xz;dist=abs(uv.x-.5)*2.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}
    `,
    fragmentShader:`
      varying vec2 loc; varying float dist;
      uniform sampler2D detail;uniform float clock;
      void main(){
        vec2 t=vec2(clock*.016,clock*.027);
        float a=texture2D(detail,loc*vec2(.028,.062)-t).g;
        float b=texture2D(detail,loc*vec2(.036,.12)+t*.78).g;
        float edge=smoothstep(.22,1.,dist+a*.17-.1);
        vec3 c=mix(vec3(.015,.117,.164),vec3(.078,.42,.43),edge);
        c*=.76+(a+b-1.)*.48;
        c+=smoothstep(.86,1.02,dist+.26*(a+b-1.48))*vec3(.43,.48,.45);
        c+=smoothstep(1.85,2.,a+b)*.68;
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`
  })
  tiledPlane(scene,geo,material,false)
  return material.uniforms.clock
}

// Triangles with vertex shading for layered fir branches, rocks and brush.
class Batch {
  pos=[];colors=[]
  tri(a,b,c,ca,cb=ca,cc=ca) {
    this.pos.push(...a,...b,...c)
    this.colors.push(ca.r,ca.g,ca.b,cb.r,cb.g,cb.b,cc.r,cc.g,cc.b)
  }
  mesh(scene,material,cast=true) {
    if(!this.pos.length)return
    const geo=new T.BufferGeometry()
    geo.setAttribute('position',new T.Float32BufferAttribute(this.pos,3))
    geo.setAttribute('color',new T.Float32BufferAttribute(this.colors,3))
    geo.computeVertexNormals()
    const mesh=new T.Mesh(geo,material);mesh.castShadow=cast;mesh.receiveShadow=true;scene.add(mesh)
    return mesh
  }
}

function wilds(scene,rand,detail,shadows) {
  const tiles=new Map(), ores=new Batch()
  function tileAt(x,z) {
    const key=Math.floor(x/32)+Math.floor(z/32)*100
    if(!tiles.has(key)) tiles.set(key,{needles:new Batch(),brush:new Batch(),rocks:[]})
    return tiles.get(key)
  }
  const stone=new T.DodecahedronGeometry(1,0),p=stone.attributes.position
  const temp=new T.Object3D()
  function rock(x,z,w,h,depth,scale=1) {
    temp.position.set(x,height(x,z)-h*.16,z)
    temp.rotation.set(rand()*.5,rand()*6.28,(rand()-.5)*.86)
    temp.scale.set(w,h,depth);temp.updateMatrix()
    const color=new T.Color().setHSL(.56+rand()*.08,.04+rand()*.085,.32+rand()*.21,T.SRGBColorSpace)
    // Keep consuming the same random stream even where a deck hides scenery.
    if(onBridge(x,z,w*.7))return
    tileAt(x,z).rocks.push([temp.matrix.clone(),color.multiplyScalar(scale)])
    if(w>1)shadows.push([x,z,w*1.6])
  }
  for(const a of cliffs){
    for(let i=0;i<66;i++){
      const ang=rand()*6.28, r=rand()**.69,d=r*(a.r+2.8)
      const w=(.35+rand()*.84)*(1.1-r)*a.r*.72+.1
      rock(a.x+d*Math.sin(ang),a.z+d*Math.cos(ang),w,w*(.7+rand()*1.45),w*(.72+rand()*.52))
    }
  }
  for(let i=0;i<670;i++){
    const z=rand()*H
    if(crossings.some(c=>Math.abs(z-c)<8.8))continue
    const x=riverX(z)+(rand()>.5?1:-1)*(riverWidth(z)+rand()*3-1),w=.15+rand()**3*1.24
    rock(x,z,w,w*(.4+rand()),w*.92)
  }
  function pine(x,z,h) {
    if(shore(x,z)<2.5 || surface(x,z)<3.5 || deposits.some(p=>(x-p.x)**2+(z-p.z)**2<13))return
    const needles=onBridge(x,z,.9) ? null : tileAt(x,z).needles
    const y=height(x,z)-.16
    if(needles)shadows.push([x,z,h*.43])
    const base=new T.Color().setHSL(.32+rand()*.105,.27+rand()*.26,.195+rand()*.13,T.SRGBColorSpace)
    const bark=new T.Color(0x4c3526)
    for(let i=0;i<3;i++){
      const a=i*2.094, b=a+2.094
      needles?.tri([x+.14*Math.sin(a),y,z+.14*Math.cos(a)],[x+.14*Math.sin(b),y,z+.14*Math.cos(b)],[x,y+h*.86,z],bark)
    }
    const wide=.17+rand()*.115
    for(let j=0;j<7;j++){
      const v=j/7, radius=h*wide*(1-.77*v)
      const by=y+h*(.15+v*.78),tip=[x,by+h*(.38-.19*v),z]
      const ring=[]
      for(let i=0;i<16;i++){
        const a=i*.3927+j*1.64,rr=radius*(i%2?.46+rand()*.2:.78+rand()*.32)
        ring.push([x+Math.sin(a)*rr,by+(rand()-.5)*.096*h+(i%2)*h*.058,z+Math.cos(a)*rr])
      }
      for(let i=0;i<16;i++){
        const tint=base.clone().multiplyScalar(.59+.46*rand()+v*.54)
        needles?.tri(ring[i],ring[(i+1)%16],tip,tint,tint,tint.clone().multiplyScalar(.57))
      }
    }
  }
  const groves=[
    [13,93,10,8,48],[21,84,10,6,28],[9,115,9,11,58],[17,126,10,6,51],[32,132,9,5,24],
    [52,133,8,5,20],[74,136,10,6,35],[78,92,5,9,14],[57,74,8,6,34],[38,69,11,6,41],
    [33,43,12,8,43],[34,19,8,10,26],[71,48,6,8,30],[93,23,8,8,20],[118,127,7,9,28],
    [106,148,16,7,32],[11,60,8,9,36],[10,14,10,11,33],[50,7,8,6,24],[131,94,8,7,17]
  ]
  for(const [x,z,rx,rz,count] of groves)for(let i=0;i<count;i++) {
    const a=rand()*6.28,r=Math.sqrt(rand()), xx=x+Math.sin(a)*rx*r, zz=z+Math.cos(a)*rz*r, h=2.2+(rand()**.74)*5.2
    pine(xx,zz,h);pine(W-xx,H-zz,h)
  }
  for(let i=0;i<1380;i++){
    const x=rand()*W,z=rand()*H
    if(shore(x,z)<0)continue
    const w=.12+rand()**4*.38
    for(let j=0;j<4;j++){
      const s=w*(.28+rand())
      rock(x+rand()*2,z+rand()*2,s,s*.65,s*.84,1.19)
    }
  }
  for(const {x,z} of deposits) {
    for(let i=0;i<29;i++){
      const a=rand()*6.28,r=rand()*2.4,xx=x+r*Math.sin(a),zz=z+r*Math.cos(a)
      const y=height(xx,zz)-.08,w=.25+rand()*.56,h=w*(.6+rand()*1.35)
      const color=new T.Color(rand()>.47?0xbecbd1:0x93abb4)
      const tip=[xx+rand()*.48,y+h,zz+.15]
      for(let k=0;k<5;k++){
        const f=k*1.257
        ores.tri([xx+Math.sin(f)*w,y,zz+Math.cos(f)*w],[xx+Math.sin(f+1.257)*w,y,zz+Math.cos(f+1.257)*w],tip,color,color,new T.Color(0xd3faff))
      }
    }
  }
  for(let i=0;i<12400;i++) {
    const x=rand()*W,z=rand()*H
    if(shore(x,z)<1 || surface(x,z)<3 || noise(x*.14,z*.14)<-.02)continue
    const brush=onBridge(x,z,.9) ? null : tileAt(x,z).brush
    const c=new T.Color(rand()<.62?0x789644:0xafb64e)
    const flower=rand()<.12
    for(let j=0;j<11;j++){
      const xx=x+(rand()-.5)*1.8,zz=z+(rand()-.5)*1.8,y=height(xx,zz)-.04,h=.12+rand()*.33
      const tip=[xx+rand()*.35-.11,y+h,zz+rand()*.23]
      brush?.tri([xx-.096,y,zz],[xx+.097,y,zz],tip,c,c,flower?new T.Color(0xffde60):c.clone().multiplyScalar(1.7))
    }
  }
  const rockMat=new T.MeshStandardMaterial({map:detail,roughness:.97,flatShading:true})
  const foliage=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide})
  for(let i=0;i<p.count;i++) {
    stone.attributes.uv.setXY(i,(p.getX(i)+p.getY(i)*.45)*.23,(p.getZ(i)+p.getY(i)*.63)*.23)
  }
  // Reuse the vertices of each pentagonal face without smoothing its edges.
  const indexedStone=mergeVertices(stone)
  for(const {rocks:data,needles,brush} of tiles.values()) {
    if(data.length){
      const rocks=new T.InstancedMesh(indexedStone,rockMat,data.length)
      data.forEach(([m,c],i)=>{rocks.setMatrixAt(i,m);rocks.setColorAt(i,c)})
      rocks.computeBoundingBox()
      rocks.boundingSphere=rocks.boundingBox.getBoundingSphere(new T.Sphere())
      rocks.castShadow=rocks.receiveShadow=true
      scene.add(rocks)
    }
    needles.mesh(scene,foliage)
    brush.mesh(scene,foliage,false)
  }
  ores.mesh(scene,new T.MeshStandardMaterial({vertexColors:true,roughness:.33,metalness:.34}))
}
export function shadeMaterial() {
  const canvas=document.createElement('canvas');canvas.width=canvas.height=96
  const ctx=canvas.getContext('2d'),rad=ctx.createRadialGradient(48,48,0,48,48,48)
  rad.addColorStop(0,'#05151cee');rad.addColorStop(.5,'#06121a99');rad.addColorStop(1,'#07101600')
  ctx.fillStyle=rad;ctx.fillRect(0,0,96,96)
  return new T.MeshBasicMaterial({map:new T.CanvasTexture(canvas),transparent:true,opacity:.8,depthWrite:false})
}

export function terrain(scene) {
  const rand=rng(42),detail=detailTexture(rand),shadows=[]
  ground(scene,detail)
  const time=river(scene,detail)
  bridges(scene)
  wilds(scene,rand,detail,shadows)
  const shade=new T.InstancedMesh(new T.PlaneGeometry(2,2).rotateX(-Math.PI*.5),shadeMaterial(),shadows.length)
  const mat=new T.Matrix4()
  shadows.forEach(([x,z,r],i)=>shade.setMatrixAt(i,mat.makeScale(r,1,r).setPosition(x,height(x,z)+.068,z)))
  scene.add(shade)
  return time
}
