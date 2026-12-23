// Keep clustered impacts from drowning out orders, even at the unit limit.
const cooldown = {shot: .055, hit: .07, explode: .11, error: .28, built: .3, select: .06}

export class Sound {
  constructor() {
    this.enabled = true
    this.last = new Map()
    this.active = []
  }

  // Called from a user gesture. Browsers without audio can still play.
  unlock() {
    if (!this.enabled) return
    if (!this.ctx) {
      const Context = globalThis.AudioContext || globalThis.webkitAudioContext
      if (!Context) return
      let ctx
      try { ctx = new Context() } catch { return }
      this.ctx = ctx
      this.bus = ctx.createGain()
      this.master = ctx.createGain()
      this.master.gain.value = .64
      const compressor = ctx.createDynamicsCompressor()
      compressor.threshold.value = -15
      compressor.knee.value = 12
      compressor.ratio.value = 5
      compressor.attack.value = .003
      compressor.release.value = .18
      this.bus.connect(compressor).connect(this.master).connect(ctx.destination)

      // A short, dark reflection adds distance to the battlefield.
      const echo = ctx.createDelay()
      const filter = ctx.createBiquadFilter()
      const send = ctx.createGain()
      echo.delayTime.value = .092
      filter.frequency.value = 1850
      send.gain.value = .16
      this.bus.connect(echo).connect(filter).connect(send).connect(compressor)

      this.noise = ctx.createBuffer(1, ctx.sampleRate * 2.5, ctx.sampleRate)
      const samples = this.noise.getChannelData(0)
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {})
  }

  setEnabled(enabled) {
    this.enabled = enabled
    if (enabled) this.unlock()
    if (this.ctx) this.master.gain.setTargetAtTime(enabled ? .64 : 0, this.ctx.currentTime, .012)
  }

  play(name, volume = 1, pan = 0) {
    if (!this.enabled || !this.ctx || !(volume > 0)) return
    const ctx = this.ctx, now = ctx.currentTime
    const weapon = name === 'shot' || name === 'explode' || name === 'hit'
    const result = name === 'victory' || name === 'defeat'
    if (now - (this.last.get(name) ?? -1) < (cooldown[name] ?? .03)) return
    this.active = this.active.filter(end => end > now)
    if (!result && this.active.length >= (weapon ? 10 : 14)) return
    this.last.set(name, now)

    const out = ctx.createStereoPanner()
    out.pan.value = Math.min(1, Math.max(-1, pan))
    out.connect(this.bus)
    const pitch = weapon ? .9 + Math.random() * .22 : 1
    let end = now

    // Oscillators use a pitch envelope, noise uses the same sweep on its filter.
    function voice(source, node, from, to, length, level, delay, attack) {
      const start = now + delay, stop = start + length
      const amp = ctx.createGain()
      node.frequency.setValueAtTime(from * pitch, start)
      node.frequency.exponentialRampToValueAtTime(to * pitch, start + length * .7)
      const peak = level * Math.min(volume, 1.5)
      amp.gain.setValueAtTime(0, start)
      amp.gain.linearRampToValueAtTime(peak, start + attack)
      amp.gain.exponentialRampToValueAtTime(peak * .005, stop - .004)
      amp.gain.linearRampToValueAtTime(0, stop)
      node.connect(amp).connect(out)
      if (source === node) source.start(start)
      else source.start(start, Math.random())
      source.stop(stop)
      end = Math.max(end, stop)
    }
    function tone(from, to, length, level, delay = 0, wave = 'sine', attack = .003) {
      const osc = ctx.createOscillator()
      osc.type = wave
      voice(osc, osc, from, to, length, level, delay, attack)
    }
    const noise = (from, to, length, level, delay = 0, type = 'bandpass', attack = .001) => {
      const source = ctx.createBufferSource()
      source.buffer = this.noise
      const filter = ctx.createBiquadFilter()
      filter.type = type
      source.connect(filter)
      voice(source, filter, from, to, length, level, delay, attack)
    }

    switch (name) {
      case 'click':
        noise(4400, 1200, .055, .24)
        tone(650, 240, .065, .115)
        break
      case 'select':
        noise(3400, 850, .085, .24)
        tone(610, 512, .13, .17)
        tone(956, 990, .12, .094, .035)
        break
      case 'order':
        tone(385, 320, .1, .14, 0, 'triangle')
        tone(610, 780, .156, .115, .04)
        noise(2800, 1200, .09, .135)
        break
      case 'error':
        for (const delay of [0, .11]) tone(218, 148, .18, .22, delay, 'triangle')
        break
      case 'build':
        noise(1250, 3500, .22, .3)
        noise(4200, 800, .16, .26, .085)
        tone(140, 75, .24, .31, .08)
        tone(355, 600, .3, .13, .09)
        break
      case 'built':
      case 'connect': {
        const notes = name === 'built' ? [392, 494, 587] : [440, 659, 880]
        notes.forEach((hz, i) => tone(hz, hz, .48, .14, .085 * i))
        break
      }
      case 'shot':
        noise(5800, 480, .22, .62)
        tone(185, 52, .245, .46)
        tone(1260, 220, .13, .137, .006, 'triangle')
        noise(1300, 260, .33, .36, .028, 'lowpass')
        break
      case 'hit':
        noise(5200, 1300, .13, .45)
        noise(2000, 290, .32, .4, .035)
        tone(830, 710, .2, .083)
        tone(270, 72, .17, .29)
        break
      case 'explode':
        noise(4200, 800, .32, .73)
        tone(128, 34, .63, .66)
        noise(1200, 76, 1.4, 1.45, .023, 'lowpass', .024)
        tone(67, 29, .92, .4, .095, 'triangle', .05)
        noise(2300, 310, .64, .34, .16)
        break
      case 'victory':
      case 'defeat': {
        const notes = name === 'victory' ? [294, 440, 587, 740, 880] : [330, 294, 247, 196, 165]
        notes.forEach((hz, i) => {
          tone(hz, hz, 1.15, .16, .16 * i, 'sine', .035)
          tone(hz / 2, hz / 2, 1.5, .15, .16 * i, 'triangle', .045)
        })
        break
      }
    }
    this.active.push(end)
  }
}
