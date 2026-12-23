import * as T from 'three'
import { createModel } from './models.js'
import { Fleet } from './fleet.js'
import { terrain, height, shadeMaterial } from './terrain.js'
import { DEFS, roster, BUILD, maxShield } from '../shared/defs.js'
import { MAPS } from '../shared/map.js'
import { chart } from './atlas.js'

const theta=.235, s=Math.sin(theta), c=Math.cos(theta), pitch=.803
const tilt=Math.sin(pitch), lean=Math.cos(pitch)
const clamp=(n,a,b)=>Math.min(b,Math.max(a,n))
const turn=(a,b,t)=>a+Math.atan2(Math.sin(b-a),Math.cos(b-a))*t
const tau=Math.PI*2
// Soft glows are painted once and stamped. Blurring every shot or explosion
// separately slows large battles far more than drawing the units does.
function sprite(size,from,to,stops) {
  const canvas=document.createElement('canvas');canvas.width=canvas.height=size
  const ctx=canvas.getContext('2d'),mid=size/2,g=ctx.createRadialGradient(mid,mid,mid*from,mid,mid,mid*to)
  for(const [at,color] of stops)g.addColorStop(at,color)
  ctx.fillStyle=g;ctx.fillRect(0,0,size,size)
  return canvas
}
const stamp=(ctx,image,x,y,r)=>ctx.drawImage(image,x-r,y-r,2*r,2*r)
const tops={commander:6.2,scout:2,tank:2.3,artillery:2.4,engineer:2.4,drone:5.1,factory:5.6,generator:5.4,extractor:4.6,turret:3.7,radar:6.3,
  lab:7.2,wind:8.4,depot:3.7,converter:5,fusion:6.4,skiff:2,arc:3.6,prism:5,flak:3,walker:5.3,lancer:2,bomber:5.4,colossus:3.2}

export class View {
  constructor(sound) {
    this.sound=sound
    this.renderer=new T.WebGLRenderer({antialias:true,canvas:document.querySelector('#world'),alpha:true,powerPreference:'high-performance'})
    this.renderer.shadowMap.enabled=true
    this.renderer.shadowMap.type=T.PCFSoftShadowMap
    this.overlay=document.querySelector('#overlay').getContext('2d')
    this.map=document.querySelector('#map').getContext('2d')
    this.scene=new T.Scene()
    this.scene.background=new T.Color(0x18242c)
    this.camera=new T.OrthographicCamera(-1,1,1,-1,.5,550)
    this.sun=new T.DirectionalLight(0xffedd2,2.65)
    const sun=this.sun
    sun.castShadow=true
    sun.shadow.mapSize.set(2048,2048)
    sun.shadow.normalBias=.055;sun.shadow.bias=-.00026
    Object.assign(sun.shadow.camera,{left:-61,right:61,top:61,bottom:-61,near:5,far:320})
    sun.shadow.camera.updateProjectionMatrix()
    const rim=new T.DirectionalLight(0xd9f0ff,.6)
    rim.position.set(4,5,-7)
    this.scene.add(sun,sun.target,rim,new T.HemisphereLight(0xe0efff,0xb5b094,1.46))
    this.fleet=new Fleet(this.scene,shadeMaterial())
    this.blueprint=['#ff5d4f','#43ffca'].map(color=>new T.MeshBasicMaterial({color,transparent:true,opacity:.53,depthWrite:false}))
    // A soft round stamp that clears the fog around a unit.
    this.glow=sprite(128,.72/1.1,1.09/1.1,[[0,'#000'],[1,'#0000']])
    this.flash=sprite(128,0,1,[[0,'#fffdd6'],[.24,'#ffb241'],[.6,'#ff600867'],[1,'#ff601000']])
    this.smoke=['#676365b4','#24242ade'].map(core=>sprite(128,0,1,[[0,core],[.53,'#35363a9e'],[1,'#1e232800']]))
    this.units=new Map()
    this.fx=[]; this.shots=new Map()
    this.portraits=new Map()
    this.factions=['combine','combine']
    this.reset(0,MAPS.talus)
    this.resize()
  }
  images(team,faction) {
    const key=team+faction
    if(!this.portraits.has(key)){
      this.portraits.set(key,this.makePortraits(team,faction))
      this.resize()
    }
    return this.portraits.get(key)
  }
  makePortraits(team,faction) {
    const r=this.renderer,sc=new T.Scene(),cache={}
    const sun=new T.DirectionalLight(0xfff3da,3.15);sun.position.set(5,8,4)
    const back=new T.DirectionalLight(0x98cfff,3.3);back.position.set(-3,3,-4)
    sc.add(new T.HemisphereLight(0xe3eeff,0x8cadd2,1.9),sun,back)
    r.setPixelRatio(1)
    r.setSize(256,192,false)
    {
      for(const kind of ['commander',...BUILD,...roster(faction)]){
        const model=createModel(kind,team,faction)
        sc.add(model)
        const hero=kind==='commander'
        const cam=new T.OrthographicCamera(-4,4,3,-3,.1,120)
        cam.position.set(hero?-14:16,hero?7:19,27);cam.lookAt(0,0,0)
        cam.updateMatrixWorld()
        const box=new T.Box3().setFromObject(model,true)
        const center=box.getCenter(new T.Vector3())
        cam.position.add(center);cam.updateMatrixWorld()
        const bounds=new T.Box3()
        model.traverse(o=>{
          if(!o.isMesh)return
          const m=cam.matrixWorldInverse.clone().multiply(o.matrixWorld)
          const pos=o.geometry.attributes.position,tmp=new T.Vector3()
          for(let i=0;i<pos.count;i++)bounds.expandByPoint(tmp.fromBufferAttribute(pos,i).applyMatrix4(m))
        })
        const size=bounds.getSize(new T.Vector3()),mid=bounds.getCenter(new T.Vector3())
        const frame=Math.max(size.x*.75,size.y)*(hero?.74:1.03)
        cam.left=mid.x-frame/1.5;cam.right=mid.x+frame/1.5
        cam.top=(hero?bounds.max.y+.1:mid.y+frame/2);cam.bottom=cam.top-frame
        cam.updateProjectionMatrix()
        r.render(sc,cam);cache[kind]=r.domElement.toDataURL()
        sc.remove(model)
      }
    }
    return cache
  }
  reset(team,field) {
    this.preview(null)
    if(this.field!==field){
      if(this.land) {
        const resources=new Set()
        this.land.traverse(o=>{
          if(o.geometry)resources.add(o.geometry)
          if(o.isInstancedMesh)resources.add(o)
          if(o.material){
            resources.add(o.material)
            if(o.material.map)resources.add(o.material.map)
          }
        })
        this.scene.remove(this.land)
        for(const resource of resources)resource.dispose()
      }
      this.field=field
      this.land=new T.Group()
      this.scene.add(this.land)
      this.clock=terrain(this.land,field)
      this.prepareMap()
    }
    const {spawns}=field
    this.units.clear();this.fx.length=0;this.shots.clear()
    this.team=team;this.lastEvent=0;this.zoom=1
    this.x=spawns[team].x;this.z=spawns[team].z+(team?6.6:-1.8)
    this.sync()
  }
  resize(){
    this.w=innerWidth;this.h=innerHeight
    const ratio=Math.min(devicePixelRatio,1.65)
    this.renderer.setPixelRatio(ratio)
    this.renderer.setSize(this.w,this.h,false)
    const ctx=this.overlay
    ctx.canvas.width=this.w*ratio;ctx.canvas.height=this.h*ratio
    ctx.scale(ratio,ratio)
    this.sync()
  }
  sync(){
    if(!this.w)return
    const narrow=this.w<.85*this.h
    const scale=this.scale=Math.min(this.w/(narrow?57:83),this.h/48)*this.zoom
    const hw=this.w/(2*scale),hh=this.h/(2*scale)
    const cam=this.camera
    Object.assign(cam,{left:-hw,right:hw,top:hh,bottom:-hh})
    cam.position.set(this.x+s*lean*200,tilt*200,this.z+c*lean*200)
    cam.lookAt(this.x,0,this.z);cam.updateProjectionMatrix()
    this.sun.target.position.set(this.x,0,this.z)
    this.sun.position.set(this.x-85,119,this.z-51)
  }
  focus(x,z){
    this.x=clamp(x,0,this.field.WIDTH);this.z=clamp(z,0,this.field.HEIGHT);this.sync()
  }
  pan(dx,dy){
    this.focus(this.x+(dx*c+dy*s/tilt)/this.scale,this.z+(dy*c/tilt-dx*s)/this.scale)
  }
  zoomAt(f,x=this.w/2,y=this.h/2){
    const a=this.point(x,y)
    this.zoom=clamp(this.zoom*f,.49*Math.sqrt(220/this.field.WIDTH),2.45);this.sync()
    const b=this.point(x,y)
    this.focus(this.x+a.x-b.x,this.z+a.z-b.z)
  }
  // Hovercraft ride just above the water instead of the riverbed.
  floor(u,p=u){
    const y=height(p.x,p.z,this.field)
    return DEFS[u.kind].hover?Math.max(y,-.55):y
  }
  project({x,z},y=height(x,z,this.field)){
    const dx=x-this.x,dz=z-this.z
    return {x:this.w/2+this.scale*(dx*c-dz*s),y:this.h/2+this.scale*((dx*s+dz*c)*tilt-y*lean)}
  }
  point(px,py){
    const dx=(px-this.w/2)/this.scale,dz=(py-this.h/2)/this.scale/tilt
    const x=this.x+dx*c+dz*s,z=this.z+dz*c-dx*s,dy=height(x,z,this.field)*lean/tilt
    return {x:x+dy*s,z:z+dy*c}
  }
  screen(u){
    return this.project(u,this.floor(u)+(DEFS[u.kind].air?DEFS[u.kind].muzzle:tops[u.kind]*.4))
  }
  pick(x,y,units){
    let closest=1.1,hit=null
    for(const u of units){
      const p=this.screen(u),d=DEFS[u.kind]
      const w=Math.max(12,this.scale*(d.radius+.25))
      const h=Math.max(12,this.scale*(d.radius*.69+tops[u.kind]*.34))
      const dist=Math.hypot((x-p.x)/w,(y-p.y)/h)
      if(dist<closest){hit=u;closest=dist}
    }
    return hit
  }
  prepareMap(){
    const {WIDTH:W,HEIGHT:H}=this.field
    // Fog and minimap pixels per world unit. The fog is redrawn constantly.
    const res=this.res=Math.min(2,792/W)
    this.mapBG=chart(this.field).canvas
    this.map.canvas.width=W*res
    this.map.canvas.height=H*res
    const fog=document.createElement('canvas');fog.width=W*res;fog.height=H*res
    this.fog=fog.getContext('2d')
    this.fogTexture=new T.CanvasTexture(fog)
    this.fogTexture.generateMipmaps=false;this.fogTexture.minFilter=T.LinearFilter
    const mat=new T.MeshBasicMaterial({map:this.fogTexture,transparent:true,depthWrite:false,depthTest:false})
    const veil=new T.Mesh(new T.PlaneGeometry(W,H).rotateX(-Math.PI/2),mat)
    veil.position.set(W/2,.1,H/2);veil.renderOrder=5;this.land.add(veil)
    const shade=new T.MeshBasicMaterial({color:0x0b1622,opacity:.87,transparent:true,depthWrite:false,depthTest:false})
    for(const [x,z,w,h] of [[-18,H/2,36,H+72],[W+18,H/2,36,H+72],[W/2,-18,W,36],[W/2,H+18,W,36]]){
      const edge=new T.Mesh(new T.PlaneGeometry(w,h).rotateX(-Math.PI/2),shade)
      edge.position.set(x,0,z);edge.renderOrder=5;this.land.add(edge)
    }
  }
  updateMap(snap) {
    const {WIDTH:W,HEIGHT:H}=this.field
    const ctx=this.fog
    ctx.setTransform(this.res,0,0,this.res,0,0)
    ctx.globalCompositeOperation='source-over'
    ctx.clearRect(0,0,W,H);ctx.fillStyle='rgba(7,16,33,.59)';ctx.fillRect(0,0,W,H)
    ctx.globalCompositeOperation='destination-out'
    const cleared=new Set()
    for(const u of snap.units){
      if(u.team!==this.team||u.progress<1)continue
      const x=u.x,z=u.z,r=DEFS[u.kind].sight
      // Units standing together clear the same patch of fog.
      const spot=Math.round(x/3)+','+Math.round(z/3)+','+r
      if(cleared.has(spot))continue
      cleared.add(spot)
      stamp(ctx,this.glow,x,z,r*1.1)
    }
    this.fogTexture.needsUpdate=true
  }
  minimap(snap,selection){
    const {WIDTH:W,HEIGHT:H,deposits,spawns}=this.field
    const ctx=this.map
    ctx.setTransform(this.res,0,0,this.res,0,0)
    ctx.drawImage(this.mapBG,0,0,W,H);ctx.drawImage(this.fog.canvas,0,0,W,H)
    // Marks keep a readable size on screen, however large the field.
    const dot=W<400?Math.sqrt(W/220):W/295,line=Math.max(1,W/396)
    for(const p of deposits){
      const r=(p.rich?2.2:1.2)*dot
      ctx.fillStyle=p.rich?'#ffcb53':'#d6e6c9'
      ctx.fillRect(p.x-r,p.z-r,r*2,r*2)
    }
    const enemy=spawns[1-this.team]
    ctx.save();ctx.translate(enemy.x,enemy.z);ctx.rotate(Math.PI*.25);ctx.strokeStyle=this.team?'#54cfff':'#ff7464';ctx.lineWidth=1.5*line;ctx.strokeRect(-4*line,-4*line,8*line,8*line);ctx.restore()
    ctx.fillStyle=this.team?'#54cfff':'#ff8755'
    for(const p of snap.contacts)ctx.fillRect(p.x-1.5*line,p.z-1.5*line,3*line,3*line)
    for(const u of snap.units){
      const r=dot*(u.kind==='commander'?3.3:DEFS[u.kind].speed?1.9:2.45)
      ctx.fillStyle='#121c26';ctx.fillRect(u.x-r-.5*line,u.z-r-.5*line,2*r+line,r*2+line)
      ctx.fillStyle=selection.has(u.id)?'#fff':u.team===0?'#36d5ff':'#ff6551'
      ctx.fillRect(u.x-r,u.z-r,2*r,2*r)
    }
    ctx.beginPath()
    for(const [x,y] of [[0,0],[this.w,0],[this.w,this.h],[0,this.h]]){
      const p=this.point(x,y);ctx.lineTo(p.x,p.z)
    }
    ctx.closePath();ctx.strokeStyle='#edfbff';ctx.lineWidth=1.1*line;ctx.stroke()
  }
  track(u,wreck) {
    const obj={wreck,yaw:u.yaw||0,aim:u.turretYaw||0,x:u.x,z:u.z}
    this.units.set(u.id,obj)
    return obj
  }
  // Near enough to the screen to be seen, or to cast a shadow into it.
  near(p,margin=14) {
    const m=margin*this.scale
    return p.x>-m&&p.x<this.w+m&&p.y>-m&&p.y<this.h+m
  }
  update(snap) {
    this.factions=snap.factions
    this.updateMap(snap)
    const all=new Set()
    for(const list of [snap.units,snap.wrecks])for(const u of list){
      all.add(u.id)
      const obj=this.units.get(u.id)||this.track(u,list===snap.wrecks)
      obj.target=u
    }
    for(const id of this.units.keys())if(!all.has(id))this.units.delete(id)
    let latest=this.lastEvent
    for(const e of snap.events){
      if(e.id<=this.lastEvent)continue
      latest=Math.max(e.id,latest)
      const p=this.project(e)
      const audible=p.x>-100&&p.x<this.w+100&&p.y>-100&&p.y<this.h+100
      if(audible||e.type==='built'&&e.team===this.team)
        this.sound.play(e.type==='fire'?'shot':e.type,.67,clamp(2*p.x/this.w-1,-1,1))
      // In the thick of a battle, small flashes give way to explosions.
      if(audible&&(this.fx.length<240||e.type==='explode'))this.fx.push({...e,t:0})
    }
    this.lastEvent=latest
    const shots=new Map()
    for(const p of snap.projectiles){
      const prev=this.shots.get(p.id)||{...p}
      prev.target=p;shots.set(p.id,prev)
    }
    this.shots=shots
  }
  preview(plan) {
    if(this.planKind!==plan?.kind) {
      if(this.ghost)this.scene.remove(this.ghost)
      this.ghost=null;this.planKind=plan?.kind
      if(plan){
        this.ghost=createModel(plan.kind,this.team,this.factions[this.team])
        this.ghost.rotation.y=this.team*Math.PI
        this.scene.add(this.ghost)
      }
    }
    if(!plan)return
    this.ghost.traverse(o=>{if(o.isMesh){o.material=this.blueprint[+!plan.error];o.castShadow=false}})
    this.ghost.position.set(plan.x,height(plan.x,plan.z,this.field)+.2,plan.z)
  }
  draw(state,t,dt) {
    const {snap,selection,hover,plan,drag,mode}=state
    const k=1-Math.exp(-dt*19)
    this.clock.value=t
    for(const o of this.units.values()){
      const u=o.target
      const moving=Math.hypot(u.x-o.x,u.z-o.z)>.028
      o.x+=(u.x-o.x)*k;o.z+=(u.z-o.z)*k
      if(!o.wreck){
        o.yaw=turn(o.yaw,u.yaw,k*.82);o.aim=turn(o.aim,u.turretYaw,k)
        if(u.kind==='wind')o.spin=(o.spin||0)+dt*snap.resources.wind/15
      }
      const y=o.y=this.floor(u,o)
      o.seen=this.near(this.project(o,y))
      if(!o.seen)continue
      this.fleet.shadow(o.x,y+.085,o.z,DEFS[u.kind].radius*1.58)
      const clock=u.kind==='wind'?o.spin:u.kind==='converter'&&u.progress===1&&!u.metalRate?0:t
      this.fleet.add({kind:u.kind,team:u.team,faction:this.factions[u.team??0],x:o.x,y,z:o.z,
        yaw:o.yaw,progress:u.progress,clock,moving,aim:o.aim-o.yaw,wreck:o.wreck})
    }
    this.fleet.flush()
    this.preview(plan)
    this.renderer.render(this.scene,this.camera)
    const ctx=this.overlay
    ctx.clearRect(0,0,this.w,this.h)
    this.minimap(snap,selection)
    this.markDeposits(snap,mode,t)
    const group=selection.size>3
    if(group)this.groupOrders(selection,snap,t)
    for(const u of snap.units){
      const o=this.units.get(u.id),d=DEFS[u.kind],sel=selection.has(u.id),enemy=u.team!==this.team
      // Selected structures may show a range ring that reaches into view.
      if(!o.seen&&!(sel&&!group)&&!d.builder)continue
      const base=this.project(o,o.y),r=(d.radius+.7)*this.scale
      if(sel||hover===u.id){
        const col=enemy?'#ff6f56':sel?'#70f5ff':'#dafaff'
        this.ring(base,group?r*.79:r,group?col+'d0':col,sel&&!group)
        if(sel&&!group)this.orders(u,snap,t)
        if(sel&&!group&&(mode==='attackMove'||u.kind==='turret'||u.kind==='radar')){
          const radius=d.range||d.radar
          if(radius)this.ring(base,radius*this.scale,'#ffcc796e',false,true)
        }
      }
      if(!enemy&&d.builder&&u.orders.length)this.beam(u,snap,t)
      const ratio=u.hp/d.hp
      if(u.rank>0){
        const top=this.project(o,o.y+tops[u.kind]+.75+d.radius*.2)
        const x=top.x+clamp((d.radius+1)*this.scale*1.2,31,76)/2+10
        ctx.beginPath()
        for(let i=0;i<u.rank;i++){
          const y=top.y-1-i*4
          ctx.moveTo(x-4,y);ctx.lineTo(x,y-2.7);ctx.lineTo(x+4,y)
        }
        ctx.strokeStyle='#06121ab0';ctx.lineWidth=4;ctx.stroke()
        ctx.strokeStyle='#ffdb74';ctx.lineWidth=2;ctx.stroke()
      }
      if((sel&&!group)||enemy||hover===u.id||ratio<.999||u.shield<maxShield(this.factions[u.team],u.kind)*.99||u.progress<1||u.production>0){
        const p=this.project(o,o.y+tops[u.kind]*(.12+.88*u.progress)+.75+d.radius*.2)
        const width=clamp((d.radius+1)*this.scale*1.2,31,76), x=Math.round(p.x-width/2),y=Math.round(p.y)-4
        ctx.fillStyle='#071513ce';ctx.fillRect(x-2,y-2,width+4,7)
        ctx.fillStyle=enemy?'#ff7560':ratio>.48?'#72f599':ratio>.23?'#ffcb63':'#ff6756'
        ctx.fillRect(x,y,width*ratio,3)
        const full=maxShield(this.factions[u.team],u.kind)
        if(full){
          ctx.fillStyle='#071513ce';ctx.fillRect(x-2,y-6,width+4,4)
          ctx.fillStyle='#c79bff';ctx.fillRect(x,y-5,width*u.shield/full,2)
        }
        if(u.progress<1||u.production>0) {
          ctx.fillStyle='#071513e0';ctx.fillRect(x-2,y+5,width+4,5)
          ctx.fillStyle='#6ce6ff';ctx.fillRect(x,y+5,width*(u.progress<1?u.progress:u.production),3)
        }
        if(u.kind==='commander'){
          ctx.strokeStyle=enemy?'#ff725d':'#7af2ff';ctx.lineWidth=2.3;ctx.shadowBlur=3;ctx.shadowColor='#001627'
          for(let i=0;i<2;i++){
            ctx.beginPath();ctx.moveTo(p.x-6,y-9-i*4);ctx.lineTo(p.x,y-12-i*4);ctx.lineTo(p.x+6,y-9-i*4);ctx.stroke()
          }
          ctx.shadowBlur=0
        }
      }
    }
    if(plan){
      const col=plan.error?'#ff5746':'#75ffd2', d=DEFS[plan.kind]
      this.ring(this.project(plan),d.radius*this.scale,col,true)
      if(d.range||d.radar)this.ring(this.project(plan),(d.range||d.radar)*this.scale,col+'88',false,true)
    }
    if(mode==='reclaim')for(const w of snap.wrecks){
      const p=this.project(w)
      this.ring(p,DEFS[w.kind].radius*this.scale,'#ffc65b',false)
    }
    this.effects(ctx,dt,k)
    if(drag?.box){
      ctx.fillStyle='#32ceff25';ctx.strokeStyle='#7deaff';ctx.lineWidth=1
      ctx.fillRect(drag.x,drag.y,drag.dx,drag.dy);ctx.strokeRect(drag.x,drag.y,drag.dx,drag.dy)
    }
  }
  groupOrders(selection,snap,t) {
    // One path per formation. Separate groups sent to different objectives
    // should still show both routes when selected together.
    const groups=[]
    for(const u of snap.units){
      if(!selection.has(u.id))continue
      const dest=u.orders[0]||u.rally
      if(!dest||dest.x==null)continue
      let group=groups.find(g=>g.type===dest.type&&Math.hypot(g.x-dest.x,g.z-dest.z)<28)
      if(!group){
        group={...dest,sx:0,sz:0,n:0}
        groups.push(group)
      }
      group.n++
      group.x+=(dest.x-group.x)/group.n
      group.z+=(dest.z-group.z)/group.n
      group.sx+=u.x
      group.sz+=u.z
    }
    this.overlay.save()
    this.overlay.globalAlpha=.75
    for(const g of groups)this.orders({x:g.sx/g.n,z:g.sz/g.n,orders:[g]},snap,t)
    this.overlay.restore()
  }
  ring(p,r,color,bright=false,dashed=false) {
    const ctx=this.overlay
    ctx.save()
    ctx.translate(p.x,p.y);ctx.scale(1,tilt)
    ctx.lineWidth=bright?2.25:1.65;ctx.strokeStyle=color
    if(dashed)ctx.setLineDash([7,6])
    if(bright){
      ctx.shadowColor='#103643';ctx.shadowBlur=4
      ctx.fillStyle=color+'18';ctx.beginPath();ctx.arc(0,0,r,0,tau);ctx.fill()
      for(let i=0;i<4;i++){
        ctx.rotate(Math.PI*.5);ctx.beginPath();ctx.arc(0,0,r+4,-.25,.25);ctx.stroke()
      }
    }
    ctx.beginPath();ctx.arc(0,0,r,0,tau);ctx.stroke()
    ctx.restore()
  }
  orders(u,snap,t){
    const ctx=this.overlay
    let from=this.project(u)
    for(const o of u.rally?[u.rally]:u.orders){
      const to=o.target?[...snap.units,...snap.wrecks].find(a=>a.id===o.target):o
      if(!to)continue
      const p=this.project(to),color=o.type?.startsWith('attack')?'#ff8668':'#97f7ff'
      ctx.save();ctx.strokeStyle=color;ctx.lineWidth=1.6;ctx.setLineDash([6,6]);ctx.lineDashOffset=-22*t
      ctx.beginPath();ctx.moveTo(from.x,from.y);ctx.lineTo(p.x,p.y);ctx.stroke();ctx.restore()
      this.ring(p,o.type==='build'?DEFS[o.kind].radius*this.scale:6,color)
      from=p
    }
  }
  beam(u,snap,t){
    const o=u.orders[0]
    if(!o.target||!['build','repair','reclaim'].includes(o.type))return
    const b=(o.type==='reclaim'?snap.wrecks:snap.units).find(a=>a.id===o.target)
    if(!b||Math.hypot(u.x-b.x,u.z-b.z)>DEFS[b.kind].radius+6.5)return
    const start=this.project(u,DEFS[u.kind].muzzle??1.6),end=this.project(b,(b.progress??.2)*tops[b.kind]*.5)
    const ctx=this.overlay
    ctx.save();ctx.globalCompositeOperation='lighter'
    ctx.strokeStyle=o.type==='reclaim'?'#ffb958':'#5ffffe';ctx.shadowBlur=10;ctx.shadowColor=ctx.strokeStyle
    for(let i=0;i<3;i++){
      ctx.lineWidth=.8;ctx.beginPath();ctx.moveTo(start.x,start.y)
      ctx.lineTo(end.x+Math.sin(t*9+i)*11,end.y+Math.cos(t*11+i)*10);ctx.stroke()
    }
    ctx.restore()
  }
  markDeposits(snap,mode,t) {
    const ctx=this.overlay,extractors=snap.units.filter(u=>u.kind==='extractor')
    for(const v of this.field.deposits){
      const p=this.project(v)
      if(p.x<0||p.x>this.w||p.y<0||p.y>this.h||extractors.some(u=>Math.hypot(u.x-v.x,u.z-v.z)<1))continue
      if(mode==='extractor')this.ring(p,3*this.scale+Math.sin(t*4)*3,'#9bff97',true)
      ctx.save();ctx.translate(p.x,p.y-1.65*this.scale)
      ctx.lineWidth=1.25;ctx.fillStyle='#102322de';ctx.strokeStyle=v.rich?'#ffce5c':'#b7f7d4'
      ctx.beginPath()
      for(let i=0;i<6;i++)ctx.lineTo(10*Math.sin(i*tau/6),10*Math.cos(i*tau/6))
      ctx.closePath();ctx.fill();ctx.stroke()
      ctx.fillStyle=v.rich?'#ffce5c':'#adffce';ctx.beginPath();ctx.moveTo(-5,2);ctx.lineTo(-2,-3);ctx.lineTo(4,-3);ctx.lineTo(5,2);ctx.fill()
      ctx.restore()
    }
  }
  pulse(x,z,red=false) {
    this.fx.push({x,z,type:'ping',t:0,red})
  }
  effects(ctx,dt,k) {
    ctx.save();ctx.globalCompositeOperation='lighter'
    const tips=[]
    for(const team of [0,1]){
      ctx.beginPath()
      for(const shot of this.shots.values()){
        if(shot.team!==team)continue
        const p=this.project(shot,shot.y)
        for(const key of ['x','z','y'])shot[key]+=(shot.target[key]-shot[key])*k
        const q=this.project(shot,shot.y)
        if(!this.near(q,2))continue
        ctx.moveTo(p.x,p.y);ctx.lineTo(q.x,q.y);tips.push(q)
      }
      const color=team?'#ff7031':'#42bdff'
      for(const [width,alpha] of [[13,'1c'],[8,'38'],[3.5,'ff']]){
        ctx.lineWidth=width;ctx.strokeStyle=color+alpha;ctx.stroke()
      }
    }
    ctx.fillStyle='#fff'
    for(const q of tips)ctx.fillRect(q.x-2,q.y-2,4,4)
    ctx.restore()
    this.fx=this.fx.filter(e=>{
      e.t+=dt
      const ping=e.type==='ping'||e.type==='built',big=e.type==='explode',hit=e.type==='hit'
      const f=e.t/(ping?.56:big?1.55:hit?.38:.16)
      if(f>=1)return false
      const p=this.project(e,height(e.x,e.z,this.field)+(e.type==='fire'?DEFS[e.kind].muzzle:.8))
      ctx.save();ctx.globalAlpha=1-f
      if(ping){
        this.ring(p,(.5+f*2)*this.scale,e.red?'#ff7052':'#92ffed',true)
      }else{
        const r=this.scale*(big?5.2:hit?2.3:1.3)
        if(big){
          // Soft drifting smoke above a fast pressure wave.
          const wave=Math.min(1,f*2.9)
          ctx.globalAlpha=(1-wave)*.7
          this.ring(p,r*wave*2.2,'#ffcd87')
          ctx.globalAlpha=1-f
          for(let j=0;j<13;j++){
            const a=j*2.4+e.id,rad=r*(.29+.52*f)
            const x=p.x+Math.cos(a)*r*.67*f+r*f*.44
            const y=p.y-(1.46+Math.sin(a)*.77)*f*r
            stamp(ctx,this.smoke[j%3?1:0],x,y,rad)
          }
          ctx.globalAlpha=Math.max(0,1-1.6*f)
        }
        ctx.globalCompositeOperation='lighter'
        stamp(ctx,this.flash,p.x,p.y,r*(.43+f))
        ctx.strokeStyle='#ffad4e';ctx.lineWidth=1.8;ctx.beginPath()
        for(let i=0;i<(big?36:6);i++){
          const a=i*7.17+e.id,r1=(i%7+1)*.58*r*f
          const y=p.y+(big?r*(f*f*2.6-f*1.24):0)
          ctx.moveTo(p.x+Math.cos(a)*r1,y+Math.sin(a)*r1*.84)
          ctx.lineTo(p.x+Math.cos(a)*r1*1.15,y+Math.sin(a)*r1*.97)
        }
        ctx.stroke()
      }
      ctx.restore();return true
    })
  }
}
