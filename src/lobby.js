import { $, icon, timeText, toast } from './hud.js'
import { Network } from './network.js'
import { MAPS } from '../shared/map.js'
import { DIFFICULTIES, FACTIONS } from '../shared/defs.js'
import { chart } from './atlas.js'

const button=(id,symbol,text,style='standard')=>'<button class="'+style+'" id="'+id+'">'+icon(symbol)+text+'</button>'

export class Lobby {
  constructor(game) {
    this.game=game
    this.modal=$('#modal')
    this.net=new Network(s=>this.connection(s),s=>this.receive(s),e=>game.error(e))
    $('#online').onclick=()=>game.online?this.menu():this.multiplayer()
    $('#pause').onclick=()=>this.pause()
    $('#menu').onclick=()=>this.menu()
    $('#help').onclick=()=>this.help()
    $('#battlefield').onclick=()=>{if(!game.online)this.battlefields()}
    $('#difficulty').onclick=()=>this.difficulty()
    $('#sound').onclick=()=>{
      const on=!game.sound.enabled
      game.sound.setEnabled(on)
      if(on)game.sound.play('click')
      $('#sound').innerHTML=icon(on?'volume':'mute')
      $('#sound').dataset.tip=on?'Mute sound':'Enable sound'
      $('#sound').setAttribute('aria-label',$('#sound').dataset.tip)
    }
    this.modal.addEventListener('click',e=>{if(e.target===this.modal)this.dismiss?.()})
  }
  get open(){return !this.modal.hidden}
  hide(){
    this.modal.hidden=true;this.modal.innerHTML=''
    this.dismiss=null
    $('#pause').innerHTML=icon('pause')
    $('#tooltip').hidden=true
  }
  dialog(symbol,label,title,body,dismiss=()=>this.hide()){
    this.game.clearInput()
    this.modal.hidden=false
    this.modal.innerHTML='<section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title">'+
      '<div class="caption">'+icon(symbol)+label+'<span class="line"></span>'+(dismiss?'<button id="dismiss" aria-label="Close">'+icon('close')+'</button>':'')+'</div>'+
      '<h1 id="dialog-title">'+title+'</h1>'+body+'</section>'
    this.dismiss=dismiss
    if(dismiss)$('#dismiss').onclick=dismiss
    this.modal.querySelector('button:not(#dismiss)')?.focus({preventScroll:true})
  }
  pause(){
    if(this.game.online)return
    this.dialog('pause','Skirmish','Game paused','<p>'+this.game.field.name+' · '+timeText(this.game.snap.time)+'</p><div class="buttons">'+button('resume','play','Resume','cyan')+button('settings','settings','Menu')+'</div>')
    $('#resume').onclick=()=>this.hide()
    $('#settings').onclick=()=>this.menu()
    $('#pause').innerHTML=icon('play')
  }
  menu(){
    const live=this.game.online
    this.dialog('settings','Ironwake','Game menu',
      '<p>'+(live?'Online match in progress. The battle continues while this menu is open.':'Skirmish paused · '+this.game.field.name)+'</p><div class="stack">'+
      button('resume','play','Resume','cyan')+button('controls','keyboard','Controls')+
      (live?button('surrender','exit','Surrender'):
        button('change-difficulty','crosshair','AI difficulty · '+DIFFICULTIES[this.game.difficulty].name)+
        button('change-field','mountain','New battle')+button('multi','users','Multiplayer')+button('restart','restart','Restart skirmish'))+'</div>')
    $('#resume').onclick=()=>this.hide()
    $('#controls').onclick=()=>this.help(()=>this.menu())
    if(live)$('#surrender').onclick=()=>this.confirm(true)
    else{
      $('#change-difficulty').onclick=()=>this.difficulty(()=>this.menu())
      $('#change-field').onclick=()=>this.battlefields(()=>this.menu())
      $('#multi').onclick=()=>this.multiplayer()
      $('#restart').onclick=()=>this.game.started?this.confirm(false):this.game.solo()
    }
  }
  confirm(live){
    this.dialog('siren','Confirm',live?'Surrender match?':'Restart skirmish?',
      '<p>'+(live?'Your opponent will win.':'This will end your current battle and reset both bases.')+'</p><div class="buttons">'+
      button('confirm',live?'exit':'restart',live?'Surrender':'Restart','standard danger')+button('back','close','Cancel')+'</div>',()=>this.menu())
    $('#back').onclick=()=>this.menu()
    $('#confirm').onclick=()=>{
      if(live){this.hide();this.net.command({type:'surrender'})}
      else this.game.solo()
    }
  }
  help(back=()=>this.hide()){
    this.dialog('keyboard','Field manual','Controls',
      '<p>Protect your Commander and destroy the enemy Commander. The diamond marks their starting base on the map.</p>'+
      '<div class="shortcuts">'+[
        ['Select / select group','Click / drag'],
        ['Move, attack, repair or reclaim','Right-click'],
        ['Add a unit or queue an order','Shift + click'],
        ['Pan the camera','Arrows / middle drag'],
        ['Zoom / expand map','Scroll / Tab'],
        ['Find Commander / select army','F / B'],
        ['Toggle self-defense','Z'],
        ['Research / resource flow','U / I'],
        ['Switch build or production tab','V'],
        ['Save / recall a group','Ctrl + 1–9 / 1–9'],
        ['Cancel / pause solo','Esc / Space']
      ].map(([label,value])=>'<div><span>'+label+'</span><b>'+value+'</b></div>').join('')+'</div>'+
      '<p>Select a builder to place structures. Extractors need a metal deposit. Select a factory to queue troops and right-click to set its rally point. Empty reserves slow construction.</p>'+
      '<p>Build a research lab from the Industry tab. Research unlocks new factory units and power systems. Combat units gain experience for damage and kills. Gold deposits yield more metal.</p>'+
      '<p>On touchscreens, tap a unit then a destination, drag to pan, and pinch to zoom.</p>'+button('back','arrow','Back','cyan'),back)
    $('#back').onclick=back
  }
  difficultyOptions(){
    const choices=Object.entries(DIFFICULTIES).map(([id,level])=>
      '<button data-level="'+id+'" aria-pressed="false">'+level.name+'</button>')
    return '<div class="difficulty-options" role="group" aria-label="AI difficulty">'+choices.join('')+
      '</div><p id="difficulty-info" aria-live="polite"></p>'
  }
  bindDifficulty(){
    const options=this.modal.querySelectorAll('[data-level]')
    const choose=id=>{
      for(const option of options)option.setAttribute('aria-pressed',String(option.dataset.level===id))
      $('#difficulty-info').textContent=DIFFICULTIES[id].description
    }
    for(const option of options)option.onclick=()=>{
      choose(option.dataset.level)
      this.game.sound.play('click')
    }
    choose(this.game.difficulty)
    return ()=>this.modal.querySelector('[data-level][aria-pressed=true]').dataset.level
  }
  difficulty(back=()=>this.hide()){
    this.dialog('crosshair','Solo skirmish','AI difficulty',this.difficultyOptions()+
      '<div class="buttons">'+button('back','close','Cancel')+button('apply','check','Apply','cyan')+'</div>',back)
    const selected=this.bindDifficulty()
    $('#back').onclick=back
    $('#apply').onclick=()=>{
      this.game.setDifficulty(selected())
      this.hide()
    }
  }
  mapOptions(){
    return '<div id="map-options">'+Object.values(MAPS).map(m=>
      '<button class="map-card" data-field="'+m.id+'" aria-pressed="false">'+
        '<img alt="" src="'+chart(m).preview+'">'+
        '<span class="map-copy"><strong>'+m.name+'</strong><span class="map-stats">'+m.WIDTH+' × '+m.HEIGHT+
        ' <span>'+icon('wind')+Math.round(m.wind*100)+'%</span></span></span>'+
        '<span class="map-check">'+icon('check')+'</span></button>'
    ).join('')+'</div><div id="faction-options">'+Object.entries(FACTIONS).map(([id,f])=>
      '<button class="faction-card" data-faction="'+id+'" aria-pressed="false"><img alt="" src="'+this.game.view.images(0,id)[f.swaps.tank??'tank']+'">'+
      '<span><strong>'+f.name+'</strong>'+f.description+'</span></button>').join('')+'</div>'
  }
  bindMaps(){
    const enlist=id=>{
      this.game.chooseFaction(id)
      for(const option of this.modal.querySelectorAll('.faction-card'))option.setAttribute('aria-pressed',String(option.dataset.faction===id))
    }
    $('#faction-options').onclick=e=>{
      const option=e.target.closest('.faction-card')
      if(option){enlist(option.dataset.faction);this.game.sound.play('click')}
    }
    enlist(this.game.faction)
    const choose=id=>{
      this.mapChoice=id
      for(const option of this.modal.querySelectorAll('.map-card'))option.setAttribute('aria-pressed',String(option.dataset.field===id))
      const map=MAPS[id]
      $('#map-intel').innerHTML='<span>'+map.description+'</span>'+map.name+' · '+map.deposits.length+' deposits · '+map.rich.length*2+' rich · '+Math.round(map.wind*100)+'% wind'
    }
    $('#map-options').onclick=e=>{
      const option=e.target.closest('.map-card')
      if(option){choose(option.dataset.field);this.game.sound.play('click')}
    }
    choose(this.game.field.id)
  }
  battlefields(back=()=>this.hide()){
    this.dialog('mountain','Solo skirmish','New battle',
      '<h2>AI difficulty</h2>'+this.difficultyOptions()+this.mapOptions()+'<p id="map-intel"></p>'+
      (this.game.started?'<p>Starting a new battle ends the current skirmish.</p>':'')+
      '<div class="buttons">'+button('back','close','Back')+button('begin','play','Start skirmish','cyan')+'</div>',back)
    $('.dialog').classList.add('map-dialog')
    const selected=this.bindDifficulty()
    this.bindMaps()
    $('#back').onclick=back
    $('#begin').onclick=()=>this.game.solo(this.mapChoice,selected())
  }
  multiplayer(code=''){
    const ended=this.game.snap.winner!==null
    const back=()=>ended?this.result():this.hide()
    this.dialog('globe','Online · 1v1','Multiplayer',
      '<p>Choose your faction, and a battlefield to host or find a match. A room code uses the host’s map.'+(this.game.started&&!ended?' Joining a match will replace your skirmish.':'')+'</p>'+
      this.mapOptions()+'<p id="map-intel"></p>'+
      '<div class="buttons">'+button('quick','radio','Quick match','cyan')+button('host','plus','Create private room')+'</div>'+
      '<div class="separator">or join a room</div>'+
      '<form id="join"><input id="invite" maxlength="6" placeholder="Room code" aria-label="Room code" autocomplete="off" autocapitalize="characters" spellcheck="false">'+
      button('enter','arrow','Join','cyan')+'</form>',back)
    $('.dialog').classList.add('map-dialog','multiplayer')
    this.bindMaps()
    $('#host').onclick=()=>this.net.host(this.mapChoice,this.game.faction)
    $('#quick').onclick=()=>this.net.quick(this.mapChoice,this.game.faction)
    if(code){$('#invite').value=code;$('#enter').focus()}
    $('#join').onsubmit=e=>{
      e.preventDefault()
      const code=$('#invite').value.trim().toUpperCase()
      if(!/^[A-Z2-9]{6}$/.test(code))return this.game.error('Enter a six-character room code')
      this.net.join(code,this.game.faction)
    }
  }
  connection(status){
    const {state,code,team,mapId}=status
    this.status=status
    const cancel=()=>this.net.close()
    switch(state){
      case 'connecting':
      case 'searching':
      case 'waiting': {
        const host=state==='waiting'
        const local=['localhost','127.0.0.1','[::1]'].includes(location.hostname)
        this.dialog('radio','Online · 1v1'+(mapId?' · '+MAPS[mapId].name:''),host?'Room ready':state==='searching'?'Finding opponent':'Connecting',
          (host?'<p>Share this code with a player on the same server.</p><div id="code">'+code+'</div><div class="buttons">'+
          button('copy','copy','Copy code','cyan')+(local?'':button('share','globe','Copy link'))+'</div>':'')+
          '<p class="waiting">'+icon('radio')+(host?'Waiting for opponent':state==='searching'?'Searching for a player on this server':'Contacting match server')+'</p>'+
          button('cancel','close','Cancel'),cancel)
        $('#cancel').onclick=cancel
        if(host){
          const copy=async text=>{
            try{await navigator.clipboard.writeText(text);toast('Copied to clipboard')}
            catch{
              const sel=window.getSelection()
              sel.selectAllChildren($('#code'));toast('Select and copy the room code')
            }
          }
          $('#copy').onclick=()=>copy(code)
          if(!local)$('#share').onclick=()=>copy(location.origin+'/?room='+code)
        }
        break
      }
      case 'playing':
        this.hide()
        if(!this.game.online){
          this.game.reset(team,true,mapId)
          this.game.sound.play('connect')
          toast(team?'Red team · Match started':'Blue team · Match started')
        }else toast('Connection restored')
        break
      case 'disconnected':
      case 'reconnecting':
        if(state==='disconnected'&&!this.game.online)this.game.reset(team,true,mapId)
        this.dialog('radio','Network',state==='disconnected'?'Opponent disconnected':'Reconnecting',
          '<p>Waiting up to '+(status.seconds||30)+' seconds to restore the connection. The match is paused.</p>'+
          button('leave','exit',this.game.online?'Surrender':'Cancel'),null)
        $('#leave').onclick=cancel
        break
      case 'closed':
        if(this.intentional)return
        if(this.game.online)this.game.solo()
        this.multiplayer()
        break
    }
  }
  receive(snap){
    if(this.game.online)this.game.accept(snap)
  }
  leave(){
    this.intentional=true;this.net.close();this.intentional=false
  }
  result(){
    const {snap,team,online}=this.game
    if(online)this.leave()
    this.game.online=false
    const outcome=snap.winner===-1?'Draw':snap.winner===team?'Victory':'Defeat'
    this.dialog(outcome==='Victory'?'trophy':'shield','Match complete',outcome,
      '<p>'+this.game.field.name+' · '+timeText(snap.time)+' · '+snap.resources.count+' units and structures remaining</p><div class="buttons">'+
      button('again','restart','New skirmish','cyan')+button('multi','users','Multiplayer')+'</div>',null)
    $('#again').onclick=()=>this.game.solo()
    $('#multi').onclick=()=>this.multiplayer()
  }
}
