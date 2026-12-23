import { Decoder } from '../shared/wire.js'

// Session storage survives a reload of this tab. A normal navigation must
// never take over the seat of a different tab, even if its storage was copied.
const savedSeat = 'ironwake.match'

export class Network {
  constructor(onStatus, onSnapshot, onError, endpoint) {
    this.onStatus = onStatus
    this.onSnapshot = onSnapshot
    this.onError = onError
    this.endpoint = endpoint || (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws'
  }

  host(mapId = 'talus', faction = 'combine') { this.start({type: 'host', mapId, faction}) }
  quick(mapId = 'talus', faction = 'combine') { this.start({type: 'quick', mapId, faction}) }
  join(code, faction = 'combine') { this.start({type: 'join', code: code.toUpperCase().trim(), faction}) }

  command(order) {
    if (this.socket?.readyState !== WebSocket.OPEN || this.finished) return
    if (this.status.state === 'playing' || order.type === 'surrender') {
      this.socket.send(JSON.stringify({type: 'command', order}))
    }
  }

  remember() {
    if (typeof window === 'undefined') return
    try {
      if (!this.token || this.finished) sessionStorage.removeItem(savedSeat)
      else sessionStorage.setItem(savedSeat, JSON.stringify({
        code: this.status.code, token: this.token, team: this.status.team,
      }))
    } catch { /* Storage may be disabled. Same-page reconnect still works. */ }
  }

  resumeAfterReload() {
    if (performance.getEntriesByType('navigation')[0]?.type !== 'reload') return false
    let seat
    try { seat = JSON.parse(sessionStorage.getItem(savedSeat)) } catch { return false }
    if (!seat?.code || !seat.token) return false
    this.token = seat.token
    this.status = {state: 'reconnecting', team: seat.team, code: seat.code, seconds: 30}
    this.deadline = Date.now() + 30000
    this.onStatus(this.status)
    this.connect({type: 'resume', token: this.token, code: seat.code})
    return true
  }

  close() {
    if (!this.status) return
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({type: 'leave'}))
    this.detach()
    this.token = this.status = null
    this.remember()
    this.onStatus({state: 'closed'})
  }

  start(request) {
    this.close()
    this.finished = false
    this.status = {state: 'connecting'}
    this.onStatus(this.status)
    this.connect(request)
  }

  detach() {
    clearTimeout(this.retry)
    clearInterval(this.watchdog)
    const socket = this.socket
    this.socket = null
    socket?.close()
  }

  connect(request) {
    const socket = this.socket = new WebSocket(this.endpoint)
    let seen = Date.now()
    const decoder = new Decoder()
    this.watchdog = setInterval(() => {
      // A sleeping device or broken route may silently drop TCP without a close event.
      if (this.socket === socket && Date.now() - seen > 12000) this.lost()
    }, 2000)
    socket.onopen = () => {
      if (socket === this.socket) socket.send(JSON.stringify({...request, wire: 1}))
    }
    socket.onclose = () => {
      if (socket === this.socket) this.lost()
    }
    socket.onmessage = e => {
      if (socket !== this.socket) return
      seen = Date.now()
      const msg = JSON.parse(e.data)
      if (msg.type === 'status') {
        this.token = msg.token
        this.status = msg.status
        if (['playing', 'disconnected'].includes(msg.status.state)) this.remember()
        this.onStatus(this.status)
      } else if (msg.type === 'frame') {
        const view = decoder.decode(msg.data)
        this.finished = view.winner != null
        if (this.finished) this.remember()
        this.onSnapshot(view)
      } else if (msg.type === 'error') {
        this.onError(msg.message)
        if (msg.fatal) this.close()
      }
    }
  }

  lost() {
    this.detach()
    if (this.finished) return // Keep the final result onscreen until the player leaves.
    if (this.token && this.status.state !== 'reconnecting') {
      this.deadline = Date.now() + 30000
      this.status = {...this.status, state: 'reconnecting', seconds: 30}
      this.onStatus(this.status)
    }
    if (!this.token || Date.now() >= this.deadline) {
      this.onError(this.token ? 'Connection lost. Match expired.' : 'Could not connect to the game server.')
      this.close()
      return
    }
    this.retry = setTimeout(() => this.connect({
      type: 'resume', token: this.token, code: this.status.code,
    }), 800)
  }
}
