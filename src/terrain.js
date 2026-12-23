import * as T from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { MAPS } from '../shared/map.js'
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
export function height(x,z,map=MAPS.talus) {
  const bank=map.shore(x,z)
  if(onBridge(x,z,0,map)) return .165
  const y=noise(x*.08,z*.08)*.63+noise(x*.19,z*.19)*.19
    + noise(x*.034,z*.034)*.95 - clamp((1.7-bank)/4)*2.3
  // Ease dry approaches onto the deck without lifting the river at the rails.
  return bank>1.1 && onBridge(x,z,1.2,map) ? mix(y,.15,.61) : y
}
function talusRoad(x,z) {
  if(x>110){x=220-x;z=160-z}
  const bend = 125 - 17*clamp((83-x)/51) + Math.sin(x*.19)*1.55
  const path=Math.abs(bend-z) + Math.max(0,30-x)
  const fork=Math.abs(x-51-(110-z)*.92 + 3.4*Math.sin(z*.17))*.78+Math.max(0,z-115,49-z)
  const spur=Math.abs(z-80+3.3*Math.sin((x-103)*.17))+Math.max(0,73-x)
  return Math.min(path,fork,spur,Math.hypot((x-36)*.68,z-104)*.86)
}

// Routes drawn in world coordinates, mirrored with each starting area.
// Island roads link the two pairs of shorter bridges at Frostfall.
const tracks={
  frost:[
    [[43,158],[47,168],[71,172],[102,190],[137,196],[174,196]],
    [[64,171],[77,154],[82,137],[105,99],[103,85],[144,84]],
    [[103,85],[110,62],[129,33],[138,28],[165,28]],
    [[144,84],[158,109],[174,140]],
  ],
  ember:[
    [[47,210],[51,222],[73,226],[110,246],[149,256],[211,256]],
    [[67,225],[85,210],[115,191],[166,200],[240,200]],
    [[115,191],[126,166],[146,137],[175,144],[198,144]],
    [[146,137],[150,99],[145,88],[191,88]],
    [[145,88],[159,46],[179,32],[238,32]],
  ]
}
function roads(map) {
  if(map.id==='talus')return talusRoad
  const {WIDTH:W,HEIGHT:H}=map
  const segments=[]
  for(const track of map.tracks??tracks[map.id])for(let i=1;i<track.length;i++){
    const [x,z]=track[i-1],dx=track[i][0]-x,dz=track[i][1]-z
    const length2=dx*dx+dz*dz
    segments.push({x,z,dx,dz,length2},{x:W-x,z:H-z,dx:-dx,dz:-dz,length2})
  }
  return (x,z)=>{
    x+=noise(x*.07,z*.062)*2.3
    z+=noise(x*.047,z*.068)*2.8
    let min=100
    for(const s of segments){
      const u=x-s.x,v=z-s.z,t=clamp((u*s.dx+v*s.dz)/s.length2)
      const d=(u-t*s.dx)**2+(v-t*s.dz)**2
      if(d<min)min=d
    }
    return Math.sqrt(min)
  }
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

const palette={
  talus:[0x9da754,0x406837,0xa28e64,0x736e5c,0xc4ac83],
  frost:[0xe6f6ff,0x6997b8,0x839fb7,0x466480,0xc3dfed],
  ember:[0xeebf7e,0xac5d33,0xce8853,0x863f27,0xf7d79e],
}

function ground(scene,detail,map,surface) {
  const {WIDTH:W,HEIGHT:H,cliffs,shore}=map
  const frost=map.theme==='frost',ember=map.theme==='ember'
  // Broad maps use a coarser mesh to keep loading quick and memory modest.
  const density=Math.min(ember?1.46:1.6,Math.sqrt(1.1e6/(W+60)/(H+60)))
  const geo=map.id==='talus' ? new T.PlaneGeometry(W+60,H+60,528,416) :
    new T.PlaneGeometry(W+60,H+60,Math.ceil((W+60)*density),Math.ceil((H+60)*density))
  geo.rotateX(-Math.PI/2);geo.translate(W/2,0,H/2)
  const {position:p,uv}=geo.attributes
  const cols=new Float32Array(p.count*3)
  const c=new T.Color()
  const [light,deep,dry,stone,gravel]=(map.palette??palette[map.theme]).map(col=>new T.Color(col))
  const rowCliffs=new Map()
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),z=p.getZ(i),bank=shore(x,z),path=surface(x,z)
    let cliff=100
    if(!rowCliffs.has(z))rowCliffs.set(z,cliffs.filter(a=>Math.abs(z-a.z)<18))
    for(const a of rowCliffs.get(z)){
      const dx=x-a.x,dz=z-a.z
      if(Math.abs(dx)<18&&Math.abs(dz)<18) cliff=Math.min(cliff,Math.sqrt(dx*dx+dz*dz)-a.r)
    }
    const f=noise(x*.38,z*.38),g=noise(x*1.1,z*1.1),l=noise(x*.059,z*.059)
    let grass=clamp(.46+l*.89+noise(x*.137,z*.137)*.65+f*.43+g*.46)
    if(frost)grass=clamp(.8+l*1.25+noise(x*.08,z*.05)*.9+f*.22+g*.13)
    if(ember){
      const drift=x*.32+z*.18+noise(x*.033,z*.037)*2.8
      grass=clamp(.56+l*.72+Math.sin(drift)*.11+Math.sin(4.5*drift)*.06+g*.18)
    }
    const edge=Math.min(bank,cliff)
    const dirt=clamp((4.8-path+f*4+g*2)/3)
    c.copy(deep).lerp(light,grass)
    c.lerp(dry,clamp(.2+noise(x*.105+50,z*.12)*.95+g*.75)*(ember?.55:frost?.24:.8))
    c.lerp(stone,clamp((4-edge+f*3+g*3)*.24))
    c.lerp(gravel,clamp(1.15-bank*.54+g*.65)*.86)
    c.lerp(dry,dirt*.93).lerp(gravel,dirt*clamp(1-Math.abs(path-1.48)*1.65)*.58)
    const shade=map.theme==='talus' ? .94+f*.36+g*.42+l*.16 : .99+f*.12+g*.17+l*.12
    c.multiplyScalar(shade*(1-clamp((1-cliff)*.21)*.65))
    c.toArray(cols,i*3)
    p.setY(i,height(x,z,map)+g*.083)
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
function river(scene,detail,map) {
  const {HEIGHT:H,riverX,riverWidth}=map
  const geo=new T.PlaneGeometry(1,H+60,map.island?50:20,2*(H+60))
  const p=geo.attributes.position
  for(let i=0;i<p.count;i++){
    const z=H/2-p.getY(i), u=p.getX(i)*2
    const x=riverX(z)+u*(riverWidth(z)+2.3)
    p.setXYZ(i,x,-.69,z)
    if(map.island)geo.attributes.uv.setX(i,.5+.5*clamp(.84+map.shore(x,z)*.12))
  }
  const deep={talus:[.015,.117,.164],frost:[.009,.083,.208],ember:[.009,.164,.146]}
  const shallow={talus:[.078,.42,.43],frost:[.12,.52,.71],ember:[.09,.51,.36]}
  const material=new T.ShaderMaterial({
    uniforms:{
      clock:{value:0},detail:{value:detail},
      deep:{value:new T.Vector3(...deep[map.theme])},
      shallow:{value:new T.Vector3(...shallow[map.theme])},
    },
    vertexShader:`
      varying vec2 loc; varying float dist;
      void main(){loc=position.xz;dist=abs(uv.x-.5)*2.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}
    `,
    fragmentShader:`
      varying vec2 loc; varying float dist;
      uniform sampler2D detail;uniform float clock;
      uniform vec3 deep; uniform vec3 shallow;
      void main(){
        vec2 t=vec2(clock*.016,clock*.027);
        float a=texture2D(detail,loc*vec2(.028,.062)-t).g;
        float b=texture2D(detail,loc*vec2(.036,.12)+t*.78).g;
        float edge=smoothstep(.22,1.,dist+a*.17-.1);
        vec3 c=mix(deep,shallow,edge);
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

// Wind cuts ledges into the desert plateaus. The same scaffold forms jagged
// glacier walls, with fractured blue faces and snow on the upper shelves.
function outcrop(batch,map,rand,x,z,r,h) {
  const ice=map.theme==='frost'
  const n=ice?8:11, angle=rand()*6.28, y=height(x,z,map)-.26
  const ridges=ice ?
    [[1,0,0x334c65],[.86,.38,0x536d8a],[.7,.87,0x64889e],[.67,1,0xd4efff]] :
    [[1,0,0x723523],[.91,.23,0x8e3c23],[.76,.27,0xc25b2d],[.69,.5,0xb4512d],
      [.73,.52,0x6f2718],[.68,.61,0xe49152],[.58,.63,0x963220],
      [.54,.92,0xa24321],[.55,.96,0xd57941],[.51,1,0xeea864]]
  const facet=Array.from({length:n},(_,i)=>{
    const a=angle+(i+rand()*.3)*Math.PI*2/n
    const rad=r*(.78+rand()*.28)
    return {dx:Math.sin(a)*rad,dz:Math.cos(a)*rad,elevation:.85+rand()*(ice?.45:.14),tint:.78+rand()*.29}
  })
  let lower, cap
  const lean=(rand()-.5)*r*.42
  for(const [width,top,col] of ridges) {
    const ring=facet.map(({dx,dz,elevation})=>[x+dx*width+lean*top,y+elevation*h*top,z+dz*width])
    cap=new T.Color(col)
    if(lower){
      for(let i=0;i<n;i++){
        const j=(i+1)%n
        const shade=cap.clone().multiplyScalar(facet[i].tint)
        batch.tri(lower[i],lower[j],ring[j],shade)
        batch.tri(lower[i],ring[j],ring[i],shade)
      }
    }
    lower=ring
  }
  const tip=[x+lean,y+h*(ice?1.18:.96),z]
  for(let i=0;i<n;i++)batch.tri(lower[i],lower[(i+1)%n],tip,cap)
}

// Thick ribs and a few red flowers on cacti, all merged into local brush tiles.
function cactus(batch,rand,x,y,z,h) {
  const tint=new T.Color(rand()<.5?0x587749:0x457461)
  function stem(start,dx,h,rad) {
    let base
    for(const [level,w] of [[0,.7],[.18,1],[.87,.92],[1,.25]]){
      const off=dx*Math.min(1,level*5.55)
      const ring=Array.from({length:6},(_,i)=>{
        const a=i*Math.PI/3
        return [x+off+Math.sin(a)*rad*w,start+level*h,z+Math.cos(a)*rad*w]
      })
      if(base)for(let i=0;i<6;i++){
        const j=(i+1)%6, shade=tint.clone().multiplyScalar(i%2?1.1:.82)
        batch.tri(base[i],base[j],ring[i],shade)
        batch.tri(base[j],ring[j],ring[i],shade)
      }
      base=ring
    }
  }
  stem(y,0,h,h*.095)
  stem(y+h*.24,h*.24,h*.42,h*.071)
  if(rand()>.29)stem(y+h*.45,-h*.22,h*.36,h*.059)
  const flower=new T.Color(0xff6d36)
  batch.tri([x-.14,y+h*.97,z],[x+.14,y+h*.97,z],[x+.12,y+h+.21,z],flower)
}

function wilds(scene,rand,detail,shadows,map,surface) {
  const {WIDTH:W,HEIGHT:H,cliffs,deposits,crossings,riverX,riverWidth,shore}=map
  const frost=map.theme==='frost',ember=map.theme==='ember'
  const tiles=new Map(), ores=new Batch()
  // Scenery grows with the land, but thins out before it strains the browser.
  const growth=W*H/{talus:35200,frost:68992,ember:114048}[map.theme]
  const scatter=Math.min(growth,6),length=H/{talus:160,frost:224,ember:288}[map.theme]
  function tileAt(x,z) {
    const key=Math.floor(x/32)+Math.floor(z/32)*100
    if(!tiles.has(key)) tiles.set(key,{needles:new Batch(),brush:new Batch(),rocks:[]})
    return tiles.get(key)
  }
  const stone=new T.DodecahedronGeometry(1,0),p=stone.attributes.position
  const temp=new T.Object3D()
  function rock(x,z,w,h,depth,scale=1) {
    temp.position.set(x,height(x,z,map)-h*.16,z)
    temp.rotation.set(rand()*.5,rand()*6.28,(rand()-.5)*.86)
    temp.scale.set(w,h,depth);temp.updateMatrix()
    const color=new T.Color()
    if(ember)color.setHSL(.045+rand()*.026,.45+rand()*.25,.29+rand()*.26,T.SRGBColorSpace)
    else if(frost)color.setHSL(.546+rand()*.08,.14+rand()*.24,.35+rand()*.41,T.SRGBColorSpace)
    else color.setHSL(.56+rand()*.08,.04+rand()*.085,.32+rand()*.21,T.SRGBColorSpace)
    // Keep consuming the same random stream even where a deck hides scenery.
    if(onBridge(x,z,w*.7,map))return
    tileAt(x,z).rocks.push([temp.matrix.clone(),color.multiplyScalar(scale)])
    if(w>1)shadows.push([x,z,w*1.6])
  }
  for(const a of cliffs){
    if(ember||frost) {
      const batch=tileAt(a.x,a.z).needles
      outcrop(batch,map,rand,a.x,a.z,a.r,a.r*(.8+rand()*.68))
      for(let i=0;i<(ember?3:8);i++) {
        const angle=rand()*Math.PI*2,d=(.4+.4*rand())*a.r
        outcrop(batch,map,rand,a.x+Math.sin(angle)*d,a.z+Math.cos(angle)*d,
          a.r*(.27+.25*rand()),a.r*(.36+rand()*(ember?.58:.88)))
      }
      shadows.push([a.x,a.z,a.r*1.5])
    }
    for(let i=0;i<(ember?26:frost?36:66);i++){
      const ang=rand()*6.28, r=rand()**.69,d=r*(a.r+2.8)
      const w=(.35+rand()*.84)*(1.1-r)*a.r*(ember?.28:frost?.54:.72)+.1
      rock(a.x+d*Math.sin(ang),a.z+d*Math.cos(ang),w,w*(.7+rand()*1.45),w*(.72+rand()*.52))
    }
  }
  for(let i=0;i<(frost?1350:ember?930:670)*length;i++){
    const z=rand()*H
    if(crossings.some(c=>Math.abs(z-c)<8.8))continue
    if(map.causeway&&Math.abs(z-H/2)<map.causeway)continue
    const offset=frost&&map.island(z)>0&&rand()<.42 ? map.island(z) : riverWidth(z)
    const x=riverX(z)+(rand()>.5?1:-1)*(offset+rand()*3-1),w=.15+rand()**3*1.24
    rock(x,z,w,w*(.4+rand()),w*.92)
  }
  function pine(x,z,h) {
    if(shore(x,z)<2.5 || surface(x,z)<3.5 || deposits.some(p=>(x-p.x)**2+(z-p.z)**2<13))return
    const needles=onBridge(x,z,.9,map) ? null : tileAt(x,z).needles
    const y=height(x,z,map)-.16
    if(ember){
      if(needles)cactus(needles,rand,x,y,z,h*.55)
      shadows.push([x,z,h*.19])
      return
    }
    if(needles)shadows.push([x,z,h*.43])
    const base=frost?new T.Color(0x235054):new T.Color().setHSL(.32+rand()*.105,.27+rand()*.26,.195+rand()*.13,T.SRGBColorSpace)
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
        const tint=(frost&&j%2===0 ? new T.Color(0xe3faff) : base.clone()).multiplyScalar(.59+.46*rand()+v*.54)
        needles?.tri(ring[i],ring[(i+1)%16],tip,tint,tint,tint.clone().multiplyScalar(.57))
      }
    }
  }
  const groves=map.groves??(frost?[
    [19,158,10,14,43],[28,136,9,5,22],[27,184,9,5,42],[54,197,9,6,34],
    [84,193,9,6,20],[97,157,6,12,22],[79,132,9,8,23],[52,126,7,7,28],
    [34,75,15,12,46],[63,46,7,6,29],[91,27,9,8,27],[116,12,10,6,39],
    [64,102,12,7,18],[72,65,11,7,27],[122,183,12,9,31],[108,211,11,8,29],
    [20,31,11,8,18],[14,211,17,11,34],[89,105,9,8,28],[166,118,4,4,8]
  ]:ember?[
    [29,213,8,8,7],[29,235,7,8,10],[63,241,9,6,7],[94,211,5,10,6],
    [56,191,9,4,7],[84,194,6,7,8],[104,234,8,5,8],[67,261,8,6,7],
    [119,154,14,12,15],[181,57,15,8,10],[89,112,11,11,12],[24,120,15,12,13],
    [117,68,11,9,8],[60,53,10,10,8],[161,201,18,12,11],[133,264,8,7,6],
    [20,68,14,10,7],[181,138,10,6,8],[49,160,9,11,8],[161,239,14,12,14]
  ]:[
    [13,93,10,8,48],[21,84,10,6,28],[9,115,9,11,58],[17,126,10,6,51],[32,132,9,5,24],
    [52,133,8,5,20],[74,136,10,6,35],[78,92,5,9,14],[57,74,8,6,34],[38,69,11,6,41],
    [33,43,12,8,43],[34,19,8,10,26],[71,48,6,8,30],[93,23,8,8,20],[118,127,7,9,28],
    [106,148,16,7,32],[11,60,8,9,36],[10,14,10,11,33],[50,7,8,6,24],[131,94,8,7,17]
  ])
  for(const [x,z,rx,rz,count] of groves)for(let i=0;i<count;i++) {
    const a=rand()*6.28,r=Math.sqrt(rand()), xx=x+Math.sin(a)*rx*r, zz=z+Math.cos(a)*rz*r, h=2.2+(rand()**.74)*5.2
    pine(xx,zz,h);pine(W-xx,H-zz,h)
  }
  for(let i=0;i<(ember?2700:frost?1900:1380)*scatter;i++){
    const x=rand()*W,z=rand()*H
    if(shore(x,z)<0)continue
    const w=.12+rand()**4*.38
    for(let j=0;j<4;j++){
      const s=w*(.28+rand())
      rock(x+rand()*2,z+rand()*2,s,s*.65,s*.84,1.19)
    }
  }
  for(const {x,z,rich} of deposits) {
    for(let i=0;i<29;i++){
      const a=rand()*6.28,r=rand()*2.4,xx=x+r*Math.sin(a),zz=z+r*Math.cos(a)
      const y=height(xx,zz,map)-.08,w=.25+rand()*.56,h=w*(.6+rand()*1.35)*(rich?1.45:1)
      const color=rich?new T.Color(rand()>.47?0xffdb5c:0xef921e):new T.Color(rand()>.47?0xbecbd1:0x93abb4)
      const tip=[xx+rand()*.48,y+h,zz+.15]
      for(let k=0;k<5;k++){
        const f=k*1.257
        ores.tri([xx+Math.sin(f)*w,y,zz+Math.cos(f)*w],[xx+Math.sin(f+1.257)*w,y,zz+Math.cos(f+1.257)*w],tip,color,color,new T.Color(rich?0xfff7bd:0xd3faff))
      }
    }
  }
  for(let i=0;i<12400*Math.min(growth,3.5);i++) {
    const x=rand()*W,z=rand()*H
    if(shore(x,z)<1 || surface(x,z)<3 || noise(x*.14,z*.14)<-.02)continue
    const brush=onBridge(x,z,.9,map) ? null : tileAt(x,z).brush
    const c=new T.Color(frost?0x91b4be:ember?(rand()<.62?0xb19c51:0xc2ac64):(rand()<.62?0x789644:0xafb64e))
    const flower=rand()<.12
    for(let j=0;j<11;j++){
      const xx=x+(rand()-.5)*1.8,zz=z+(rand()-.5)*1.8,y=height(xx,zz,map)-.04,h=.12+rand()*.33
      const tip=[xx+rand()*.35-.11,y+h,zz+rand()*.23]
      brush?.tri([xx-.096,y,zz],[xx+.097,y,zz],tip,c,c,flower?new T.Color(frost?0xe6ffff:0xffde60):c.clone().multiplyScalar(1.7))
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

export function terrain(scene,map=MAPS.talus) {
  const rand=rng(42),detail=detailTexture(rand),shadows=[],surface=roads(map)
  ground(scene,detail,map,surface)
  const time=river(scene,detail,map)
  bridges(scene,map)
  wilds(scene,rand,detail,shadows,map,surface)
  const shade=new T.InstancedMesh(new T.PlaneGeometry(2,2).rotateX(-Math.PI*.5),shadeMaterial(),shadows.length)
  const mat=new T.Matrix4()
  shadows.forEach(([x,z,r],i)=>shade.setMatrixAt(i,mat.makeScale(r,1,r).setPosition(x,height(x,z,map)+.068,z)))
  scene.add(shade)
  return time
}
