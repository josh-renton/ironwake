import './style.css'
import { View } from './view.js'
import { Game } from '../shared/game.js'
import { DEFS, BUILD, TECH, DIFFICULTIES, canBuild, isFaction } from '../shared/defs.js'
import { MAPS } from '../shared/map.js'
import { Sound } from './audio.js'
import { $, icon, initHUD, renderHUD, selected, actions, hotkeys, toast } from './hud.js'

import { Lobby } from './lobby.js'

const savedField='ironwake.field',savedFaction='ironwake.faction',savedDifficulty='ironwake.difficulty'
const world=$('#world'), map=$('#map')
const dist=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z)
class Client {
  constructor(){
    this.sound=new Sound()
    this.view=new View(this.sound)
    this.lobby=new Lobby(this)
    this.keys=new Set()
    this.pointers=new Map()
    this.bind()
    let field
    this.faction='combine'
    this.difficulty='easy'
    try{
      field=localStorage.getItem(savedField)
      const faction=localStorage.getItem(savedFaction)
      if(isFaction(faction))this.faction=faction
      const difficulty=localStorage.getItem(savedDifficulty)
      if(Object.hasOwn(DIFFICULTIES,difficulty))this.difficulty=difficulty
    }catch{/* Storage may be disabled. */}
    this.solo(Object.hasOwn(MAPS,field??'')?field:'talus')
    const code=new URLSearchParams(location.search).get('room')
    if(!this.lobby.net.resumeAfterReload()&&code&&/^[a-z2-9]{6}$/i.test(code))this.lobby.multiplayer(code)
    this.last=performance.now()
    this.frame(this.last)
    $('#loading').hidden=true
  }
  reset(team,online,mapId='talus'){
    this.team=team;this.online=online;this.started=online
    this.field=MAPS[mapId]
    this.page={build:0,train:0};this.panel=null
    this.acc=0;this.groups={};this.selection=new Set();this.first=true
    this.view.reset(team,this.field)
    this.clearInput()
    this.lobby.hide()
    $('.minimap').classList.remove('large')
    $('#expand').innerHTML=icon('expand')
    $('#match').textContent=online?'Online 1v1 · '+(team?'Red':'Blue')+' team':'Awaiting orders'
    $('#difficulty').hidden=online
    $('#toast').hidden=true
    $('#battlefield span').textContent=this.field.name
    $('#battlefield').disabled=online
    $('#online span').textContent=online?'Online 1v1':'Multiplayer'
    $('#pause').hidden=online
    $('#online').setAttribute('aria-label',online?'Online match':'Multiplayer')
  }
  chooseFaction(id){
    this.faction=id
    try{localStorage.setItem(savedFaction,id)}catch{/* The choice still applies until this page closes. */}
  }
  setDifficulty(difficulty){
    this.sim.setDifficulty(difficulty)
    this.difficulty=difficulty
    $('#difficulty').innerHTML='AI · '+DIFFICULTIES[difficulty].name+icon('down')
    try{localStorage.setItem(savedDifficulty,difficulty)}catch{/* Keep the choice in this tab. */}
    this.accept(this.sim.snapshot(0))
  }
  solo(mapId=this.field.id,difficulty=this.difficulty){
    this.lobby.leave()
    this.reset(0,false,mapId)
    try{localStorage.setItem(savedField,mapId)}catch{/* The choice still applies to this battle. */}
    this.sim=new Game({ai:true,mapId,difficulty,factions:[this.faction,this.faction==='combine'?'array':'combine']})
    this.setDifficulty(difficulty)
  }
  accept(snap){
    const over=snap.winner!==null
    this.snap=snap
    if(this.first){
      this.selection.add(snap.units.find(u=>u.team===this.team&&u.kind==='commander')?.id)
    }else{
      const remaining=new Set(snap.units.filter(u=>u.team===this.team).map(u=>u.id))
      for(const id of this.selection)if(!remaining.has(id))this.selection.delete(id)
      if(!this.selection.size)this.mode=null
    }
    if(!this.first&&snap.tech.tier>this.tier){
      this.sound.play('connect')
      toast(TECH[snap.tech.tier].name+' complete · New designs unlocked')
    }
    this.tier=snap.tech.tier
    this.view.update(snap)
    renderHUD(this,this.view,this.first)
    this.first=false
    if(over){
      this.sound.play(snap.winner===this.team?'victory':'defeat')
      this.lobby.result()
    }
  }
  error(text){this.sound.play('error');toast(text)}
  clearInput(){
    this.mode=this.drag=this.pointer=this.plan=this.hover=this.pinch=null
    this.pointers.clear();this.keys.clear()
    world.style.cursor='default'
    $('#tooltip').hidden=true
    $('#prompt').hidden=true
    if(this.snap&&!this.first)renderHUD(this,this.view)
  }
  setMode(mode){
    this.mode=mode;this.plan=null
    renderHUD(this,this.view)
    world.style.cursor=mode?'crosshair':'default'
  }
  pick(units,add=false){
    if(!add)this.selection.clear()
    for(const u of units) {
      if(add&&this.selection.has(u.id))this.selection.delete(u.id)
      else this.selection.add(u.id)
    }
    this.setMode(null)
    if(this.selection.size)this.sound.play('select')
  }
  focus(units){
    if(!units.length)return
    const avg=k=>units.reduce((sum,u)=>sum+u[k],0)/units.length
    this.view.focus(avg('x'),avg('z'))
  }
  command(order) {
    if(this.lobby.open||this.first)return false
    const msg={ids:[...this.selection],...order}
    if(this.online)this.lobby.net.command(msg)
    else{
      const err=this.sim.command(this.team,msg)
      if(err){this.error(err);return false}
      if(!this.started)$('#match').textContent='Skirmish'
      this.started=true
      this.accept(this.sim.snapshot(this.team))
    }
    this.sound.play(['build','produce'].includes(order.type)?'build':'order')
    return true
  }
  togglePanel(name){
    this.panel=this.panel===name?null:name
    this.sound.play('click')
    renderHUD(this,this.view)
  }
  turnPage(page){
    const own=selected(this)
    const list=own.some(u=>DEFS[u.kind].builder)?'build':own.some(u=>u.kind==='factory')?'train':null
    if(!list)return
    this.page[list]=page??1-this.page[list]
    this.sound.play('click')
    // Leaving a tab also puts away a structure picked from it.
    this.setMode(null)
  }
  action(mode){
    if(mode==='selfDefense'){
      const armed=selected(this).filter(u=>u.selfDefense!==undefined)
      this.command({type:mode,ids:armed.map(u=>u.id),enabled:armed.some(u=>!u.selfDefense)})
    }else if(['stop','cancel','toggle'].includes(mode)){
      this.command({type:mode});this.setMode(null)
    } else {
      this.sound.play('click');this.setMode(this.mode===mode?null:mode)
    }
  }
  planAt(p){
    const kind=this.mode
    if(!BUILD.includes(kind))return null
    if(kind==='extractor'){
      const closest=this.field.deposits.reduce((a,b)=>dist(p,a)<dist(p,b)?a:b)
      if(dist(p,closest)<6)p=closest
    }
    return {kind,x:p.x,z:p.z,error:canBuild(this.snap,kind,p.x,p.z)}
  }
  issue(p,hit,append){
    const own=selected(this)
    if(!own.length)return this.error('Select a unit first')
    const builder=own.some(u=>DEFS[u.kind].builder)
    const fab=own.every(u=>u.kind==='factory')
    const enemy=hit&&hit.team!==this.team
    const wreck=this.snap.wrecks.find(w=>dist(w,p)<DEFS[w.kind].radius+1)
    const plan=this.planAt(p)
    let order
    if(plan){
      if(plan.error)return this.error(plan.error)
      order={type:'build',kind:plan.kind,x:plan.x,z:plan.z}
    }else if(this.mode==='reclaim'||(!this.mode&&wreck&&!hit&&builder)){
      if(!wreck)return this.error('Choose a wreck to reclaim')
      order={type:'reclaim',target:wreck.id}
    }else if(this.mode==='repair'||(!this.mode&&hit&&!enemy&&builder&&hit.hp<DEFS[hit.kind].hp)){
      if(!hit||enemy)return this.error('Choose an allied unit')
      order={type:'repair',target:hit.id}
    }else if(enemy&&(!this.mode||this.mode==='attackMove')&&!fab){
      order={type:'attack',target:hit.id}
    }else {
      order={type:this.mode||(fab?'rally':'move'),x:p.x,z:p.z}
    }
    if(this.command({...order,append})){
      this.view.pulse(plan?.x??p.x,plan?.z??p.z,order.type.startsWith('attack'))
      if(!append)this.setMode(null)
    }
  }
  pointerUp(e){
    const drag=this.drag
    this.pointers.delete(e.pointerId)
    this.pinch=null
    this.drag=null
    if(!drag||drag.pan||this.lobby.open)return
    const {clientX:x,clientY:y}=e
    const v=this.view,p=v.point(x,y),list=this.snap.units,hit=v.pick(x,y,list)
    if(drag.box){
      const inside=list.filter(u=>{
        if(u.team!==this.team)return false
        const pos=v.screen(u)
        return (pos.x-drag.x)*(pos.x-x)<=0&&(pos.y-drag.y)*(pos.y-y)<=0
      })
      const mobile=inside.filter(u=>DEFS[u.kind].speed)
      this.pick(mobile.length?mobile:inside,e.shiftKey)
    }else if(drag.button===2&&this.mode)this.setMode(null)
    else if(this.mode||drag.button===2||(e.pointerType==='touch'&&this.selection.size&&hit?.team!==this.team)){
      this.issue(p,hit,e.shiftKey)
    }else if(hit?.team===this.team){
      const double=this.clicked===hit.id&&performance.now()-this.clickedAt<320
      this.clickedAt=performance.now();this.clicked=hit.id
      this.pick(double?list.filter(u=>{
        const pos=v.screen(u)
        return u.kind===hit.kind&&u.team===this.team&&pos.x>0&&pos.x<v.w&&pos.y>0&&pos.y<v.h
      }):[hit],e.shiftKey)
    }else if(hit)this.error('Enemy '+DEFS[hit.kind].name+' · '+Math.round(hit.hp)+' HP')
    else this.pick([])
  }
  pointerMove(e){
    const x=e.clientX,y=e.clientY,d=this.drag
    this.pointer={x,y}
    if(!d)return
    this.pointers.set(e.pointerId,{x,y})
    if(this.pointers.size===2){
      const [a,b]=this.pointers.values()
      const span=Math.hypot(a.x-b.x,a.y-b.y)
      if(this.pinch&&span)this.view.zoomAt(span/this.pinch,(a.x+b.x)/2,(a.y+b.y)/2)
      this.pinch=span;d.pan=true
      return
    }
    d.dx=x-d.x;d.dy=y-d.y
    if(Math.hypot(d.dx,d.dy)>5){
      if(e.pointerType==='touch'||d.button===1)d.pan=true
      else if(!this.mode&&d.button===0)d.box=true
    }
    if(d.pan)this.view.pan(d.prevX-x,d.prevY-y)
    d.prevX=x;d.prevY=y
  }
  onMap(e){
    const rect=map.getBoundingClientRect()
    const p={x:Math.min(1,Math.max(0,(e.clientX-rect.left)/rect.width))*this.field.WIDTH,z:Math.min(1,Math.max(0,(e.clientY-rect.top)/rect.height))*this.field.HEIGHT}
    if(e.button===2||this.mode&&!BUILD.includes(this.mode)){
      if(e.type==='pointerdown')this.issue(p,null,e.shiftKey)
    }else this.view.focus(p.x,p.z)
  }
  keydown(e){
    this.sound.unlock()
    const k=e.key.toLowerCase()
    if(this.lobby.open){
      if(k==='escape'||(k===' '&&$('#resume'))){e.preventDefault();this.lobby.dismiss?.()}
      return
    }
    if(e.altKey||e.metaKey&&!/^[1-9]$/.test(k))return
    this.keys.add(k)
    if(k==='tab'||k===' '||k.startsWith('arrow'))e.preventDefault()
    if(e.repeat)return
    if(/^[1-9]$/.test(k)){
      e.preventDefault()
      if(e.ctrlKey||e.metaKey){
        this.groups[k]=new Set(this.selection)
        toast('Group '+k+' · '+this.selection.size+' selected')
      }else if(this.groups[k]){
        const list=this.snap.units.filter(u=>this.groups[k].has(u.id))
        this.pick(list);this.focus(list)
      }
      return
    }
    if(k==='escape'){
      if(this.mode)this.setMode(null)
      else if($('.minimap').classList.contains('large'))$('#expand').click()
      else if(this.panel)this.togglePanel(this.panel)
      else this.lobby.menu()
    }else if(k===' '&&!this.online)this.lobby.pause()
    else if(k==='h')this.lobby.help()
    else if(k==='u')this.togglePanel('research')
    else if(k==='i')this.togglePanel('flow')
    else if(k==='v')this.turnPage()
    else if(k==='tab')$('#expand').click()
    else if(k==='f')$('#locate').click()
    else if(k==='b'){
      this.pick(this.snap.units.filter(u=>u.team===this.team&&DEFS[u.kind].speed&&!DEFS[u.kind].builder))
    }else if(k==='+'||k==='=')$('#in').click()
    else if(k==='-')$('#out').click()
    else if(hotkeys.includes(k))$('.cards [data-key="'+k+'"]')?.click()
    else{
      const mode=Object.keys(actions).find(a=>actions[a][1].toLowerCase()===k)
      if(mode)$('[data-action="'+mode+'"]')?.click()
    }
  }
  bind(){
    window.addEventListener('resize',()=>this.view.resize())
    window.addEventListener('contextmenu',e=>{if(e.target.tagName!=='INPUT')e.preventDefault()})
    window.addEventListener('pointerdown',()=>this.sound.unlock(),true)
    window.addEventListener('keydown',e=>this.keydown(e))
    window.addEventListener('keyup',e=>this.keys.delete(e.key.toLowerCase()))
    window.addEventListener('blur',()=>{this.keys.clear();this.drag=null;this.pointers.clear()})
    document.addEventListener('visibilitychange',()=>{
      this.last=performance.now()
      if(document.hidden&&!this.online&&this.started&&!this.lobby.open)this.lobby.pause()
    })
    world.onwheel=e=>{
      e.preventDefault()
      this.view.zoomAt(Math.exp(-Math.sign(e.deltaY)*Math.min(.22,Math.abs(e.deltaY)*.0018)),e.clientX,e.clientY)
    }
    world.onpointerdown=e=>{
      e.preventDefault()
      world.setPointerCapture(e.pointerId)
      const x=e.clientX,y=e.clientY
      this.pointers.set(e.pointerId,{x,y})
      this.drag={x,y,button:e.button,prevX:x,prevY:y,pan:e.button===1||this.pointers.size>1}
    }
    world.onpointermove=e=>this.pointerMove(e)
    world.onpointerup=e=>this.pointerUp(e)
    world.onpointercancel=()=>this.clearInput()
    world.onpointerleave=()=>{this.pointer=this.plan=this.hover=null}
    map.onpointerdown=e=>{map.setPointerCapture(e.pointerId);this.onMap(e)}
    map.onpointermove=e=>{if(e.buttons===1)this.onMap(e)}
    $('#expand').onclick=()=>{
      const large=$('.minimap').classList.toggle('large')
      $('#expand').innerHTML=icon(large?'shrink':'expand')
      $('#expand').dataset.tip=large?'Shrink map · Tab':'Expand map · Tab'
    }
    $('#in').onclick=()=>this.view.zoomAt(1.2)
    $('#out').onclick=()=>this.view.zoomAt(1/1.2)
    $('#locate').onclick=()=>{
      const u=this.snap.units.find(u=>u.team===this.team&&u.kind==='commander')
      if(u){this.pick([u]);this.focus([u])}
    }
    $('#selected').onclick=()=>this.focus(selected(this))
    $('#commands').onclick=e=>{
      const btn=e.target.closest('button:not(:disabled)')
      if(btn)this.action(btn.dataset.action)
    }
    $('#tech').onclick=()=>this.togglePanel('research')
    $('#economy').onclick=e=>{if(e.target.closest('#metal,#energy'))this.togglePanel('flow')}
    $('#systems').onclick=e=>{
      const btn=e.target.closest('button:not(:disabled)')
      if(!btn)return
      const {panel,order}=btn.dataset
      if(order)this.command({type:order})
      else this.togglePanel(panel)
    }
    $('#production').onclick=e=>{
      const btn=e.target.closest('button')
      if(!btn)return
      const {kind,group,page}=btn.dataset
      if(page)this.turnPage(Number(page))
      else if(kind&&DEFS[kind].tier>this.snap.tech.tier)this.error('Research '+TECH[DEFS[kind].tier].name+' first')
      else if(group)this.pick(selected(this).filter(u=>u.kind===group))
      else if(BUILD.includes(kind))this.action(kind)
      else this.command({type:'produce',kind})
    }
    $('#queue').onclick=e=>{
      const btn=e.target.closest('[data-slot]')
      if(btn)this.command({type:'cancel',index:Number(btn.dataset.slot)})
    }
  }
  frame(now){
    const v=this.view,elapsed=Math.max(0,Math.min((now-this.last)/1000,.3))
    this.last=now
    if(!this.lobby.open){
      if(!this.online&&this.started){
        this.acc+=elapsed
        let stepped=false
        while(this.acc>=.05){this.sim.step(.05);this.acc-=.05;stepped=true}
        if(stepped)this.accept(this.sim.snapshot(0))
      }
      const axis=(a,b)=>Number(this.keys.has(a))-Number(this.keys.has(b))
      const dx=axis('arrowright','arrowleft'),dy=axis('arrowdown','arrowup')
      if(dx||dy)v.pan(dx*elapsed*730,dy*elapsed*730)
      if(this.pointer){
        const {x,y}=this.pointer
        const hit=v.pick(x,y,this.snap.units)
        this.hover=hit?.id
        this.plan=this.planAt(v.point(x,y))
        world.style.cursor=this.drag?.pan?'grabbing':this.plan?.error?'not-allowed':this.mode?'crosshair':hit?'pointer':'default'
      }
    }
    if(!this.first)v.draw(this,now*.001,Math.min(elapsed,.1))
    requestAnimationFrame(t=>this.frame(t))
  }
}

initHUD()
if(world.getContext('webgl2',{antialias:true,alpha:true,powerPreference:'high-performance'})){
  new Client()
}else $('#loading small').textContent='WebGL 2 is unavailable. Enable hardware acceleration and reload.'
