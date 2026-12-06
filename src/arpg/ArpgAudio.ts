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

  public playMeleeHit(opts: { crit?: boolean; armored?: boolean; finisher?: boolean; blocked?: boolean } = {}): void {
    this.ensureUnlocked();
    const now = performance.now();
    if (now - this.lastHitTs < 24) return;
    this.lastHitTs = now;

    if (opts.blocked) {
      this.playSample('armor_clang', { volume: 0.72, rate: 1.08, jitter: 0.08 });
      this.playSubThump(130, 58, 0.09, 0.25);
      return;
    }

    // Layer 1: Real meaty chop/slice transient
    const sliceKey: SfxKey = opts.finisher || opts.crit ? 'hit_chop' : Math.random() < 0.5 ? 'hit_slice1' : 'hit_slice2';
    this.playSample(sliceKey, { volume: opts.crit || opts.finisher ? 0.85 : 0.68, rate: opts.finisher ? 0.86 : 1.0, jitter: 0.1 });

    // Layer 2: Armor clang / chainmail crunch
    if (opts.armored || opts.crit) {
      this.playSample(opts.crit ? 'armor_clang' : 'armor_hit', {
        volume: opts.crit ? 0.55 : 0.48,
        rate: opts.crit ? 1.15 : 0.96,
        jitter: 0.09,
      });
    }

    // Layer 3: Visceral sub-bass chest thump!
    this.playSubThump(
      opts.finisher || opts.crit ? 115 : 92,
      opts.finisher || opts.crit ? 34 : 42,
      opts.finisher || opts.crit ? 0.16 : 0.1,
      opts.finisher || opts.crit ? 0.48 : 0.3,
    );
  }

  private ensureWhirlwindGraph(): void {
    if (this.wwInitialized || !this.ctx || !this.dryBus) return;
    const ctx = this.ctx;

    // Seamless 2.0s pink-ish wind noise buffer
    const len = Math.floor(ctx.sampleRate * 2.0);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.045;
        b6 = w * 0.115926;
      }
      // Crossfade last 1024 samples with start so loop seam is 100% inaudible
      const fade = 1024;
      for (let i = 0; i < fade; i++) {
        const t = i / fade;
        data[len - fade + i] = data[len - fade + i] * (1 - t) + data[i] * t;
      }
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    noise.loop = true;

    // Layer 1: Primary air-cleaving bandpass whoosh swept by rotation-synced LFO
    const whooshFilter = ctx.createBiquadFilter();
    whooshFilter.type = 'bandpass';
    whooshFilter.frequency.value = 540;
    whooshFilter.Q.value = 2.3;

    const whooshGain = ctx.createGain();
    whooshGain.gain.value = 0.72;

    // Layer 2: Crisp high-air steel blade cutting edge
    const edgeFilter = ctx.createBiquadFilter();
    edgeFilter.type = 'bandpass';
    edgeFilter.frequency.value = 1850;
    edgeFilter.Q.value = 3.2;

    const edgeGain = ctx.createGain();
    edgeGain.gain.value = 0.24;

    // Layer 3: Progressive tornado wind rumble (quiet at Stage 0, builds as Whirlwind evolves!)
    const rumbleFilter = ctx.createBiquadFilter();
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.value = 165;

    const rumbleGain = ctx.createGain();
    rumbleGain.gain.value = 0.06;

    // Rotation LFO driving smooth WHOOSH-WHOOSH-WHOOSH frequency sweep (ZERO clicking!)
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 3.8;

    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 250;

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

  /** Smooth continuous wind-cleaving dual-axe Whirlwind sound (no percussive clicking!) */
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
      const targetVol = 0.36 + powerNorm * 0.16;
      this.wwMasterGain.gain.setTargetAtTime(targetVol, now, 0.045);
      this.wwLfo.frequency.setTargetAtTime(3.8 * Math.min(2.0, spinRateMult), now, 0.08);
      this.wwLfoDepth.gain.setTargetAtTime(240 + powerNorm * 140, now, 0.08);
      this.wwWhooshFilter.frequency.setTargetAtTime(520 * Math.sqrt(spinRateMult) + powerNorm * 120, now, 0.08);
      this.wwEdgeFilter.frequency.setTargetAtTime(1780 * Math.sqrt(spinRateMult), now, 0.08);
      this.wwRumbleGain.gain.setTargetAtTime(0.06 + powerNorm * 0.28, now, 0.12);
      this.wwActive = true;
    } else if (this.wwActive || !active) {
      this.wwMasterGain.gain.setTargetAtTime(0.0001, now, 0.09);
      this.wwActive = false;
    }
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

  public playLightningCrack(): void {
    if (this.muted || !this.ctx || !this.dryBus) return;
    this.playSample('steel_draw', { volume: 0.24, rate: 1.8, jitter: 0.15 });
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
