import {
  Users as users, Settings as settings, Pause as pause, CircleHelp as help, Timer as timer,
  Crosshair as crosshair, Volume2 as volume, VolumeX as mute, Plus as plus, Minus as minus,
  LocateFixed as locate, Mountain as mountain, Expand as expand, Shrink as shrink, Box as box,
  MousePointer2 as move, Octagon as stop, Wrench as repair, Recycle as reclaim, Swords as attackMove,
  Route as patrol, Flag as rally, Undo2 as cancel, Hammer as hammer, Factory as factory, Layers as layers,
  Gamepad2 as controls, X as close, Play as play, RotateCcw as restart, Copy as copy, Radio as radio,
  LogOut as exit, Globe as globe, ChevronRight as arrow, Keyboard as keyboard, Shield as shield,
  CircleDot as dot, Siren as siren, Mouse as mouse, Trophy as trophy, Scan as scan, ChevronsDown as rank
} from 'lucide'
import { DEFS, BUILD, TRAIN } from '../shared/defs.js'

export const $=s=>document.querySelector(s)
const icons={users,settings,pause,help,timer,crosshair,volume,mute,plus,minus,locate,mountain,expand,shrink,box,move,stop,repair,reclaim,attackMove,patrol,rally,cancel,hammer,factory,layers,controls,close,play,restart,copy,radio,exit,globe,arrow,keyboard,shield,dot,siren,mouse,trophy,scan,rank}
export function icon(key){
  const data=icons[key]
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+data.map(([tag,attrs])=>
    '<'+tag+' '+Object.entries(attrs).map(([k,v])=>k+'="'+v+'"').join(' ')+'/>').join('')+'</svg>'
}
const metal='<svg viewBox="0 0 32 32" aria-hidden="true"><path fill="#81b4cd" d="M1 16 19 6l8 1 4 9-18 11-12-2z"/><path fill="#456884" d="M13 18 28 9l3 7-18 11z"/><path fill="#e6f6ff" d="M1 16 19 5l9 2-15 11z"/><path fill="#b8d8ea" d="m1 16 12 2v9L1 25z"/><path fill="#7091a7" d="m5 15 14-8 4 1-12 8z"/></svg>'
const energy='<svg viewBox="0 0 32 32" aria-hidden="true"><path fill="#ffc139" d="M17 1H9L3 19h10l-3 12L29 12H18l6-11z"/><path fill="#ffe99d" d="M17 1H9L3 19l7-4zM10 31l10-15h-5z"/></svg>'
export const timeText=time=>String(Math.floor(time/60)).padStart(2,'0')+':'+String(Math.floor(time%60)).padStart(2,'0')
const fmt=a=>Math.floor(a).toLocaleString('en-US')
const key=k=>'<span class="letter">'+k+'</span>'
const title=(name,label,tail='')=>'<div class="caption">'+icon(name)+label+'<span class="line"></span>'+tail+'</div>'
const short={factory:'Factory',turret:'Turret'}
export const hotkeys='qwert'
export const actions={
  move:['Move','M','Move to a position'],
  attackMove:['Attack','A','Attack a target or advance and engage enemies'],
  patrol:['Patrol','P','Patrol between here and a destination'],
  stop:['Stop','S','Clear all orders'],
  repair:['Repair','D','Repair an ally or help build a structure'],
  reclaim:['Reclaim','C','Salvage a wreck for metal'],
  rally:['Rally','G','Set a rally point for new units'],
  cancel:['Cancel','X','Cancel the last unit in the production queue']
}
export function selected(state){
  return state.snap.units.filter(u=>state.selection.has(u.id)&&u.team===state.team)
}
let lastPanel='',lastQueue='',timerId
export function toast(message){
  clearTimeout(timerId)
  $('#toast').textContent=message;$('#toast').hidden=false
  timerId=setTimeout(()=>$('#toast').hidden=true,2600)
}

export function initHUD(){
  document.querySelectorAll('[data-icon]').forEach(el=>el.outerHTML=icon(el.dataset.icon))
  $('#economy').innerHTML=['metal','energy','supply'].map((k,i)=>
    '<div class="resource" id="'+k+'" data-tip="'+['Metal reserves and net flow per second','Energy reserves and net flow per second','Units and structures in service'][i]+'">'+[metal,energy,icon('layers')][i]+
    '<div class="stats"><div class="readout">'+['Metal','Energy','Units'][i]+'<span></span></div><div class="economy-values"><b></b><small></small></div>'+
    (i===2?'':'<div class="meter"><span></span></div>')+'</div></div>').join('')
  document.addEventListener('pointerover',e=>{
    const target=e.target.closest('[data-tip],[data-kind]')
    if(!target)return
    const tip=$('#tooltip'),d=DEFS[target.dataset.kind]
    if(d){
      tip.innerHTML='<div class="tiptitle">'+d.name+(target.dataset.key?key(target.dataset.key):'')+'</div><p>'+d.description+'</p>'+
        (d.time?'<div class="tipcost"><div class="cost">'+metal+d.metal+'</div><div class="cost">'+energy+d.energy+'</div><div class="cost">'+icon('timer')+d.time+'s</div></div>':'')
    }else tip.textContent=target.dataset.tip
    tip.hidden=false
    const box=target.getBoundingClientRect()
    tip.style.left=Math.min(innerWidth-tip.offsetWidth-12,Math.max(12,box.x+box.width/2-tip.offsetWidth/2))+'px'
    tip.style.top=(box.y>innerHeight*.5?box.y-tip.offsetHeight-11:box.bottom+10)+'px'
  })
  document.addEventListener('pointerout',()=>$('#tooltip').hidden=true)
  document.addEventListener('pointerdown',()=>$('#tooltip').hidden=true)
}

export function renderHUD(state,view,force=false){
  const {snap,mode}=state,r=snap.resources
  $('#time').textContent=timeText(snap.time)
  for(const k of ['metal','energy','supply']){
    const val=k==='supply'?r.count:r[k],max=k==='supply'?r.cap:r[k+'Cap']
    $('#'+k+' b').textContent=fmt(val)
    $('#'+k+' small').textContent='/ '+fmt(max)
    if(k!=='supply'){
      const rate=r[k+'Rate'],el=$('#'+k+' .readout span')
      el.textContent=(rate>=0?'+':'')+rate.toFixed(1)+'/s'
      el.style.color=rate<0?'#ff9276':''
      $('#'+k+' .meter span').style.width=(val/max*100)+'%'
    }
  }
  const warning=$('#warning')
  warning.hidden=r.working>=.999&&r.count<r.cap
  warning.textContent=r.count>=r.cap?'Unit limit reached':'Low reserves · Production at '+Math.round(r.working*100)+'%'
  const list=selected(state),u=list[0],d=u&&DEFS[u.kind],one=list.length===1
  const leader=list.find(a=>DEFS[a.kind].builder),fab=leader?null:list.find(a=>a.kind==='factory')
  const mobile=list.some(a=>DEFS[a.kind].speed),combat=list.some(a=>DEFS[a.kind].damage)
  const cards=leader?BUILD:fab?TRAIN:[]
  const panel=[state.team,list.map(a=>a.id),u?.progress===1,mode,!!fab?.queue.length].join('/')
  const images=view.portraits[state.team]
  if(force||panel!==lastPanel){
    lastPanel=panel
    $('#tooltip').hidden=true
    const portrait=$('#selected'),prod=$('#production'),orders=$('#commands')
    if(!u){
      portrait.innerHTML=title('scan','Selection')+'<div class="hint">Click a unit or drag a box to select a group.</div>'
    }else{
      portrait.innerHTML='<button id="selection-focus" data-tip="Center camera on selection"><img id="hero" alt=""><div><strong>'+ (one?d.name:list.length+' units')+'</strong><em></em></div></button>'+
        '<div class="statline">'+icon('plus')+'<b></b><small></small>'+(one&&u.kind==='commander'?key('F'):'')+'</div><div id="hpbar" class="meter"><span></span></div>'
      $('#hero').src=images[u.kind]
    }
    if(cards.length&&(!one||u.progress===1)){
      prod.innerHTML=title(leader?'hammer':'factory',leader?'Build structures':'Produce units')+
        '<div class="cards">'+cards.map((kind,i)=>'<button class="card '+(kind===mode?'active':'')+'" data-kind="'+kind+'" data-key="'+hotkeys[i]+'">'+key(hotkeys[i])+'<img alt=""><span>'+(short[kind]||DEFS[kind].name)+'</span></button>').join('')+'</div>'
      prod.querySelectorAll('img').forEach((img,i)=>img.src=images[cards[i]])
    }else if(!u){
      prod.innerHTML=title('mouse','Field controls')+'<div class="hint">Right-click to move or attack. Use the arrow keys to pan and scroll to zoom. Press F to find your Commander.</div>'
    }else if(one){
      prod.innerHTML=title('shield',u.progress===1?'Unit intel':'Under construction')+'<div class="hint">'+d.description+'</div>'
    }else{
      const kinds=[...new Set(list.map(a=>a.kind))]
      prod.innerHTML=title('layers','Unit group')+'<div id="groups">'+kinds.map(kind=>'<button data-group="'+kind+'" data-tip="Select '+DEFS[kind].name+'"><img alt=""><span>'+list.filter(a=>a.kind===kind).length+' × '+DEFS[kind].name+'</span></button>').join('')+'</div>'
      prod.querySelectorAll('img').forEach((img,i)=>img.src=images[kinds[i]])
    }
    const enabled={move:mobile,attackMove:combat,patrol:mobile,stop:mobile||fab,repair:leader,reclaim:leader,rally:fab,cancel:fab?.queue.length}
    const cmds=fab?['rally','stop','cancel']:['move','attackMove','patrol','stop','repair','reclaim']
    orders.innerHTML=title('crosshair','Orders')+'<div class="orders">'+cmds.map(k=>
      '<button class="order '+(mode===k?'active':'')+'" data-action="'+k+'" data-tip="'+(fab&&k==='stop'?'Clear rally point':actions[k][2])+' · '+actions[k][1]+'"'+(enabled[k]?'':' disabled')+'>'+key(actions[k][1])+icon(k)+'<span>'+actions[k][0]+'</span></button>').join('')+'</div>'
  }
  if(u){
    const hp=list.reduce((a,b)=>a+b.hp,0),max=list.reduce((a,b)=>a+DEFS[b.kind].hp,0)
    $('.statline b').textContent=fmt(hp)
    $('.statline small').textContent='/ '+fmt(max)
    $('#hpbar span').style.width=(100*hp/max)+'%'
    $('#hpbar span').style.background=hp/max>.5?'':hp/max>.25?'var(--gold)':'#ff785f'
    $('#selected em').textContent=!one?'Selected':u.progress<1?'Building '+Math.floor(100*u.progress)+'%':
      u.queue.length?'In production':actions[u.orders[0]?.type]?.[0]||({build:'Building',attack:'Attacking'}[u.orders[0]?.type])||(d.speed?'Idle':'Online')
  }
  const q=$('#queue'),sig=[state.team,fab?.id,...(fab?.queue||[])].join(',')
  if(force||lastQueue!==sig){
    lastQueue=sig;q.hidden=!fab?.queue.length
    q.innerHTML=(fab?.queue||[]).map((kind,i)=>'<button class="slot" data-slot="'+i+'" data-tip="Cancel '+DEFS[kind].name+'"><img alt=""><span></span></button>').join('')
    q.querySelectorAll('img').forEach((img,i)=>img.src=images[fab.queue[i]])
  }
  if(!q.hidden)q.querySelector('span').style.width=(100*fab.production)+'%'
  const prompt=$('#prompt')
  prompt.hidden=!mode
  if(mode)prompt.textContent=(actions[mode]?.[2]||('Place '+DEFS[mode].name))+'   ·   Esc to cancel'
}
