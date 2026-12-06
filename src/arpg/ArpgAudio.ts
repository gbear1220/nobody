type SfxKey =
  | 'swish1'
  | 'swish2'
  | 'swish_heavy'
  | 'swing1'
  | 'swing2'
  | 'steel_draw'
  | 'magic_pull'
  | 'spell_cast'
  | 'armor_clang'
  | 'armor_hit'
  | 'roll_cloth'
  | 'potion_heal'
  | 'coin1'
  | 'coin2'
  | 'colossus_roar'
  | 'hit_chop'
  | 'hit_slice1'
  | 'hit_slice2'
  | 'pot_break'
  | 'slam_impact'
  | 'step1'
  | 'step2'
  | 'ui_click'
  | 'dungeon_ambience';

const SFX_FILES: Record<SfxKey, string> = {
  swish1: '/assets/arpg/sfx/swish1.wav',
  swish2: '/assets/arpg/sfx/swish2.wav',
  swish_heavy: '/assets/arpg/sfx/swish_heavy.wav',
  swing1: '/assets/arpg/sfx/swing1.wav',
  swing2: '/assets/arpg/sfx/swing2.wav',
  steel_draw: '/assets/arpg/sfx/steel_draw.wav',
  magic_pull: '/assets/arpg/sfx/magic_pull.wav',
  spell_cast: '/assets/arpg/sfx/spell_cast.wav',
  armor_clang: '/assets/arpg/sfx/armor_clang.wav',
  armor_hit: '/assets/arpg/sfx/armor_hit.wav',
  roll_cloth: '/assets/arpg/sfx/roll_cloth.wav',
  potion_heal: '/assets/arpg/sfx/potion_heal.wav',
  coin1: '/assets/arpg/sfx/coin1.wav',
  coin2: '/assets/arpg/sfx/coin2.wav',
  colossus_roar: '/assets/arpg/sfx/colossus_roar.wav',
  hit_chop: '/assets/arpg/sfx/hit_chop.ogg',
  hit_slice1: '/assets/arpg/sfx/hit_slice1.ogg',
  hit_slice2: '/assets/arpg/sfx/hit_slice2.ogg',
  pot_break: '/assets/arpg/sfx/pot_break.ogg',
  slam_impact: '/assets/arpg/sfx/slam_impact.ogg',
  step1: '/assets/arpg/sfx/step1.ogg',
  step2: '/assets/arpg/sfx/step2.ogg',
  ui_click: '/assets/arpg/sfx/ui_click.ogg',
  dungeon_ambience: '/assets/arpg/sfx/dungeon_ambience.ogg',
};

/**
 * Multi-layered Real CC0 Combat Foley Audio Engine + Stone Crypt Reverb!
 * - Replaces toy oscillator beeps with real CC0 WAV/OGG sword swishes, steel clangs,
 *   heavy meaty chops, wood/pot breaks, cloth combat rolls, potion bubbles & subterranean ambience.
 * - Routes combat SFX through a lightweight procedural stone-crypt ConvolverNode (~18% wet)
 *   + layers a crisp sub-bass impact thump on melee hits and slams for visceral Diablo weight.
 */
export class ArpgAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private dryBus: GainNode | null = null;
  private reverbBus: GainNode | null = null;
  private buffers = new Map<SfxKey, AudioBuffer>();
  private loadingStarted = false;
  private ambienceNode: AudioBufferSourceNode | null = null;
  private muted = false;
  private lastHitTs = 0;

  // Continuous silky wind-cleaving dual-axe cyclone synthesizer (replaces choppy per-tick swish clicks!)
  private wwInitialized = false;
  private wwMasterGain: GainNode | null = null;
  private wwWhooshFilter: BiquadFilterNode | null = null;
  private wwEdgeFilter: BiquadFilterNode | null = null;
  private wwRumbleGain: GainNode | null = null;
  private wwLfo: OscillatorNode | null = null;
  private wwLfoDepth: GainNode | null = null;
  private wwActive = false;
  private whiteNoiseBuf: AudioBuffer | null = null;

  public ensureUnlocked(): void {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();

      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.72;
      this.master.connect(this.ctx.destination);

      this.dryBus = this.ctx.createGain();
      this.dryBus.gain.value = 1.0;
      this.dryBus.connect(this.master);

      // Subtle Stone Crypt Reverb (0.45s decaying stereo impulse response)
      const convolver = this.ctx.createConvolver();
      convolver.buffer = this.buildCryptImpulse(this.ctx, 0.45, 2.8);
      this.reverbBus = this.ctx.createGain();
      this.reverbBus.gain.value = 0.22;
      convolver.connect(this.reverbBus);
      this.reverbBus.connect(this.master);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    if (!this.loadingStarted) {
      this.loadingStarted = true;
      void this.preloadAll();
    }
  }

  private buildCryptImpulse(ctx: AudioContext, durationSec: number, decay: number): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * durationSec);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const env = Math.pow(1 - i / len, decay);
        data[i] = (Math.random() * 2 - 1) * env;
      }
    }
    return buf;
  }

  private async preloadAll(): Promise<void> {
    if (!this.ctx) return;
    const entries = Object.entries(SFX_FILES) as Array<[SfxKey, string]>;
    await Promise.all(
      entries.map(async ([key, url]) => {
        try {
          const res = await fetch(url);
          if (!res.ok || !this.ctx) return;
          const arr = await res.arrayBuffer();
          const decoded = await this.ctx.decodeAudioData(arr);
          this.buffers.set(key, decoded);
        } catch {
          // Non-fatal fallback
        }
      }),
    );
    this.startAmbience();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.72, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  public startAmbience(): void {
    this.ensureUnlocked();
    if (!this.ctx || !this.master || this.ambienceNode) return;
    const buf = this.buffers.get('dungeon_ambience');
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const gain = this.ctx.createGain();
    gain.gain.value = 0.22;
    src.connect(gain);
    gain.connect(this.master);
    src.start();
    this.ambienceNode = src;
  }

  private playSample(
    key: SfxKey,
    opts: { volume?: number; rate?: number; jitter?: number; wet?: boolean } = {},
  ): void {
    if (this.muted || !this.ctx || !this.dryBus) return;
    const buf = this.buffers.get(key);
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const jitter = opts.jitter ?? 0.08;
    const baseRate = opts.rate ?? 1.0;
    src.playbackRate.value = Math.max(0.5, baseRate * (1 + (Math.random() - 0.5) * 2 * jitter));

    const gain = this.ctx.createGain();
    gain.gain.value = opts.volume ?? 0.6;
    src.connect(gain);
    gain.connect(this.dryBus);
    if (opts.wet !== false && this.reverbBus) {
      gain.connect(this.reverbBus);
    }
    src.start();
  }

  private playSubThump(freqStart: number, freqEnd: number, duration: number, volume: number): void {
    if (this.muted || !this.ctx || !this.dryBus) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freqStart, t);
    osc.frequency.exponentialRampToValueAtTime(freqEnd, t + duration);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(volume, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + duration);

    osc.connect(g);
    g.connect(this.dryBus);
    osc.start(t);
    osc.stop(t + duration + 0.01);
  }

  public playSwordSwing(step: number, heavy = false): void {
    this.ensureUnlocked();
    if (heavy) {
      this.playSample('swish_heavy', { volume: 0.72, rate: 0.86, jitter: 0.05 });
      this.playSample('swing2', { volume: 0.38, rate: 0.82, jitter: 0.06 });
    } else if (step % 2 === 0) {
      this.playSample('swish1', { volume: 0.58, rate: 1.0, jitter: 0.09 });
      this.playSample('swing1', { volume: 0.28, rate: 1.08, jitter: 0.08 });
    } else {
      this.playSample('swish2', { volume: 0.62, rate: 1.06, jitter: 0.09 });
    }
  }

  public playMeleeHit(opts: { crit?: boolean; armored?: boolean; finisher?: boolean; blocked?: boolean; whirlwind?: boolean } = {}): void {
    this.ensureUnlocked();
    const now = performance.now();
    const minGap = opts.whirlwind ? 92 : 28;
    if (now - this.lastHitTs < minGap) return;
    this.lastHitTs = now;

    if (opts.blocked) {
      this.playSample('armor_clang', { volume: opts.whirlwind ? 0.34 : 0.65, rate: 1.08, jitter: 0.08 });
      return;
    }

    if (opts.whirlwind) {
      // Crisp, clean wind-blade flesh slice during Whirlwind (ZERO clunky percussive knocking!)
      const sliceKey: SfxKey = Math.random() < 0.5 ? 'hit_slice1' : 'hit_slice2';
      this.playSample(sliceKey, { volume: opts.crit ? 0.48 : 0.34, rate: opts.crit ? 1.12 : 1.04, jitter: 0.1 });
      if (opts.crit) {
        this.playSubThump(105, 42, 0.08, 0.22);
      }
      return;
    }

    const sliceKey: SfxKey = opts.finisher || opts.crit ? 'hit_chop' : Math.random() < 0.5 ? 'hit_slice1' : 'hit_slice2';
    this.playSample(sliceKey, { volume: opts.crit || opts.finisher ? 0.8 : 0.64, rate: opts.finisher ? 0.86 : 1.0, jitter: 0.1 });
    if (opts.armored || opts.crit) {
      this.playSample(opts.crit ? 'armor_clang' : 'armor_hit', {
        volume: opts.crit ? 0.45 : 0.38,
        rate: opts.crit ? 1.15 : 0.96,
        jitter: 0.09,
      });
    }
    this.playSubThump(
      opts.finisher || opts.crit ? 115 : 92,
      opts.finisher || opts.crit ? 34 : 42,
      opts.finisher || opts.crit ? 0.15 : 0.09,
      opts.finisher || opts.crit ? 0.42 : 0.26,
    );
  }

  private getWhiteNoiseBuffer(): AudioBuffer | null {
    if (!this.ctx) return null;
    if (this.whiteNoiseBuf) return this.whiteNoiseBuf;
    const len = Math.floor(this.ctx.sampleRate * 1.2);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.whiteNoiseBuf = buf;
    return buf;
  }

  private ensureWhirlwindGraph(): void {
    if (this.wwInitialized || !this.ctx || !this.dryBus) return;
    const ctx = this.ctx;

    // Seamless 2.0s peak-normalized stereo pink-wind noise buffer (audible & lush!)
    const len = Math.floor(ctx.sampleRate * 2.0);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      let peak = 0.001;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        const v = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
        data[i] = v;
        if (Math.abs(v) > peak) peak = Math.abs(v);
        b6 = w * 0.115926;
      }
      // Peak-normalize to 0.85 so bandpass wind vortex is clearly audible!
      const norm = 0.85 / peak;
      for (let i = 0; i < len; i++) data[i] *= norm;
      const fade = 1024;
      for (let i = 0; i < fade; i++) {
        const t = i / fade;
        data[len - fade + i] = data[len - fade + i] * (1 - t) + data[i] * t;
      }
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    noise.loop = true;

    // Layer 1: Primary sweeping wind-vortex body ("휘이이이-휘이이이!")
    const whooshFilter = ctx.createBiquadFilter();
    whooshFilter.type = 'bandpass';
    whooshFilter.frequency.value = 580;
    whooshFilter.Q.value = 1.6;

    const whooshGain = ctx.createGain();
    whooshGain.gain.value = 0.95;

    // Layer 2: High air-slicing steel blade shimmer
    const edgeFilter = ctx.createBiquadFilter();
    edgeFilter.type = 'bandpass';
    edgeFilter.frequency.value = 1900;
    edgeFilter.Q.value = 2.4;

    const edgeGain = ctx.createGain();
    edgeGain.gain.value = 0.36;

    // Layer 3: Warm low cyclone air pressure
    const rumbleFilter = ctx.createBiquadFilter();
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.value = 210;

    const rumbleGain = ctx.createGain();
    rumbleGain.gain.value = 0.24;

    // Rotation LFO driving unmistakable rhythmic spinning vortex whoosh!
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 4.2;

    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 340;

    lfo.connect(lfoDepth);
    lfoDepth.connect(whooshFilter.frequency);
    lfoDepth.connect(edgeFilter.frequency);

    const masterGain = ctx.createGain();
    masterGain.gain.value = 0.0001;

    noise.connect(whooshFilter);
    whooshFilter.connect(whooshGain);
    whooshGain.connect(masterGain);

    noise.connect(edgeFilter);
    edgeFilter.connect(edgeGain);
    edgeGain.connect(masterGain);

    noise.connect(rumbleFilter);
    rumbleFilter.connect(rumbleGain);
    rumbleGain.connect(masterGain);

    masterGain.connect(this.dryBus);
    if (this.reverbBus) masterGain.connect(this.reverbBus);

    noise.start();
    lfo.start();

    this.wwMasterGain = masterGain;
    this.wwWhooshFilter = whooshFilter;
    this.wwEdgeFilter = edgeFilter;
    this.wwRumbleGain = rumbleGain;
    this.wwLfo = lfo;
    this.wwLfoDepth = lfoDepth;
    this.wwInitialized = true;
  }

  /** Loud, smooth, continuous spinning wind-vortex audio (clearly audible from Stage 0!) */
  public updateWhirlwindAudio(active: boolean, spinRateMult: number, evolutionPower: number): void {
    if (active) {
      this.ensureUnlocked();
      this.ensureWhirlwindGraph();
    }
    if (!this.ctx || !this.wwMasterGain || !this.wwWhooshFilter || !this.wwEdgeFilter || !this.wwRumbleGain || !this.wwLfo || !this.wwLfoDepth) {
      return;
    }
    const now = this.ctx.currentTime;
    if (active && !this.muted) {
      const powerNorm = Math.min(1, evolutionPower / 8);
      const targetVol = 0.62 + powerNorm * 0.22;
      this.wwMasterGain.gain.setTargetAtTime(targetVol, now, 0.04);
      this.wwLfo.frequency.setTargetAtTime(4.2 * Math.min(2.1, spinRateMult), now, 0.07);
      this.wwLfoDepth.gain.setTargetAtTime(340 + powerNorm * 160, now, 0.07);
      this.wwWhooshFilter.frequency.setTargetAtTime(560 * Math.sqrt(spinRateMult) + powerNorm * 120, now, 0.07);
      this.wwEdgeFilter.frequency.setTargetAtTime(1850 * Math.sqrt(spinRateMult), now, 0.07);
      this.wwRumbleGain.gain.setTargetAtTime(0.24 + powerNorm * 0.34, now, 0.1);
      this.wwActive = true;
    } else if (this.wwActive || !active) {
      this.wwMasterGain.gain.setTargetAtTime(0.0001, now, 0.09);
      this.wwActive = false;
    }
  }

  /** Thematic SFX #1 ('crush_shockwave'): Deep resonant air-pressure shockwave pulse (NO metallic clunk!) */
  public playShockwavePulse(): void {
    if (this.muted || !this.ctx || !this.dryBus) return;
    const t = this.ctx.currentTime;
    this.playSubThump(128, 34, 0.24, 0.44);
    const nb = this.getWhiteNoiseBuffer();
    if (!nb) return;
    const src = this.ctx.createBufferSource();
    src.buffer = nb;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(460, t);
    f.frequency.exponentialRampToValueAtTime(140, t + 0.22);
    f.Q.value = 1.4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.32, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    src.connect(f);
    f.connect(g);
    g.connect(this.dryBus);
    src.start(t);
    src.stop(t + 0.26);
  }

  /** Thematic SFX #2 ('thunder_arc'): Authentic electric crackle & lightning zap! */
  public playLightningCrack(): void {
    if (this.muted || !this.ctx || !this.dryBus) return;
    const t = this.ctx.currentTime;
    const nb = this.getWhiteNoiseBuffer();
    if (nb) {
      const src = this.ctx.createBufferSource();
      src.buffer = nb;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(3400, t);
      hp.frequency.exponentialRampToValueAtTime(1200, t + 0.13);
      hp.Q.value = 1.8;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.26, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      src.connect(hp);
      hp.connect(g);
      g.connect(this.dryBus);
      src.start(t);
      src.stop(t + 0.15);
    }
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(1450 + Math.random() * 450, t);
    osc.frequency.exponentialRampToValueAtTime(320, t + 0.09);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.09, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.095);
    osc.connect(og);
    og.connect(this.dryBus);
    osc.start(t);
    osc.stop(t + 0.1);
  }

  /** Thematic SFX #3 ('blade_hail'): Crisp airy whistling blade-throw zip (NO sword clunk!) */
  public playBladeVolley(): void {
    if (this.muted || !this.ctx || !this.dryBus) return;
    const t = this.ctx.currentTime;
    const nb = this.getWhiteNoiseBuffer();
    if (!nb) return;
    const src = this.ctx.createBufferSource();
    src.buffer = nb;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(3200, t);
    bp.frequency.exponentialRampToValueAtTime(1150, t + 0.11);
    bp.Q.value = 4.2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.24, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.dryBus);
    src.start(t);
    src.stop(t + 0.13);
  }

  /** Thematic SFX #4 ('rime_gale'): Crystalline icy chime + frost shatter! */
  public playFrostShatter(): void {
    if (this.muted || !this.ctx || !this.dryBus) return;
    const t = this.ctx.currentTime;
    for (const freq of [1760, 2349, 3136]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq * (0.97 + Math.random() * 0.06), t);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.065, t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.24);
      osc.connect(g);
      g.connect(this.dryBus);
      osc.start(t);
      osc.stop(t + 0.25);
    }
  }

  /** Thematic SFX #5 ('inferno_wake'): Warm flame flare whoosh! */
  public playFlameFlare(): void {
    if (this.muted || !this.ctx || !this.dryBus) return;
    const t = this.ctx.currentTime;
    const nb = this.getWhiteNoiseBuffer();
    if (!nb) return;
    const src = this.ctx.createBufferSource();
    src.buffer = nb;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(260, t);
    bp.frequency.exponentialRampToValueAtTime(640, t + 0.16);
    bp.Q.value = 1.2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.28, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.19);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.dryBus);
    src.start(t);
    src.stop(t + 0.2);
  }

  public playGravePull(): void {
    this.ensureUnlocked();
    this.playSample('magic_pull', { volume: 0.78, rate: 0.85, jitter: 0.04 });
    this.playSubThump(140, 44, 0.32, 0.4);
  }

  public playChargeLaunch(): void {
    this.ensureUnlocked();
    this.playSample('swish_heavy', { volume: 0.7, rate: 0.78, jitter: 0.05 });
    this.playSample('roll_cloth', { volume: 0.45, rate: 0.9 });
  }

  public playChargeSlam(): void {
    this.ensureUnlocked();
    this.playSample('slam_impact', { volume: 0.92, rate: 0.74, jitter: 0.04 });
    this.playSample('armor_clang', { volume: 0.55, rate: 0.82, jitter: 0.06 });
    this.playSubThump(125, 28, 0.28, 0.65);
  }

  public playColossusActivate(): void {
    this.ensureUnlocked();
    this.playSample('colossus_roar', { volume: 0.82, rate: 0.82, jitter: 0.03 });
    this.playSample('spell_cast', { volume: 0.65, rate: 0.72, jitter: 0.04 });
    this.playSubThump(95, 26, 0.45, 0.62);
  }

  public playPotionHeal(): void {
    this.ensureUnlocked();
    this.playSample('potion_heal', { volume: 0.78, rate: 1.0, jitter: 0.04 });
    this.playSample('spell_cast', { volume: 0.35, rate: 1.35, jitter: 0.05 });
  }

  public playRoll(): void {
    this.ensureUnlocked();
    this.playSample('roll_cloth', { volume: 0.68, rate: 1.05, jitter: 0.08 });
    this.playSample('swish1', { volume: 0.28, rate: 0.72, jitter: 0.06 });
  }

  public playFootstep(): void {
    this.playSample(Math.random() < 0.5 ? 'step1' : 'step2', { volume: 0.2, rate: 0.95, jitter: 0.12 });
  }

  public playDestructibleBreak(mat: 'wood' | 'pottery' | 'gold'): void {
    this.ensureUnlocked();
    if (mat === 'pottery') {
      this.playSample('pot_break', { volume: 0.74, rate: 1.12, jitter: 0.1 });
    } else if (mat === 'gold') {
      this.playSample('slam_impact', { volume: 0.62, rate: 1.08 });
      this.playSample('coin1', { volume: 0.68, rate: 1.05 });
      this.playSample('coin2', { volume: 0.55, rate: 1.18 });
    } else {
      this.playSample('hit_chop', { volume: 0.78, rate: 0.88, jitter: 0.1 });
      this.playSample('slam_impact', { volume: 0.48, rate: 1.15, jitter: 0.08 });
    }
    this.playSubThump(105, 40, 0.12, 0.34);
  }

  public playEnemyCast(): void {
    this.playSample('spell_cast', { volume: 0.42, rate: 1.08, jitter: 0.08 });
  }

  public playClericHeal(): void {
    this.playSample('spell_cast', { volume: 0.46, rate: 1.42, jitter: 0.05 });
  }

  public playPlayerHurt(): void {
    this.ensureUnlocked();
    this.playSample('armor_hit', { volume: 0.65, rate: 0.85 });
    this.playSubThump(100, 36, 0.15, 0.42);
  }

  public playEssenceChime(major = false): void {
    this.ensureUnlocked();
    this.playSample('steel_draw', { volume: major ? 0.72 : 0.48, rate: major ? 0.88 : 1.12 });
    this.playSample('coin2', { volume: 0.62, rate: major ? 0.94 : 1.15 });
  }

  public playUiClick(): void {
    this.ensureUnlocked();
    this.playSample('ui_click', { volume: 0.55, rate: 1.0, jitter: 0.04, wet: false });
  }
}
