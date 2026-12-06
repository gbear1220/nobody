import type { ItemRarity } from './types';

/**
 * Cozy-Gothic Diablo-2-inspired Web Audio Synthesizer & Subtle Dark Lute BGM.
 * Zero external MP3 dependencies, mobile Safari safe (auto-unlock & 'interrupted' recovery).
 */
export class ArpgAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private muted = false;
  private bgmTimer: number | null = null;
  private bgmStep = 0;
  private lastHitTs = 0;
  private lastCoinTs = 0;

  constructor() {
    if (typeof window !== 'undefined') {
      const unlock = () => this.ensureUnlocked();
      window.addEventListener('pointerdown', unlock, { passive: true });
      window.addEventListener('keydown', unlock, { passive: true });
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && this.ctx && this.ctx.state !== 'running') {
          this.ctx.resume().catch(() => {});
        }
      });
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.42, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  public ensureUnlocked(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.42;
      const comp = this.ctx.createDynamicsCompressor();
      this.master.connect(comp);
      comp.connect(this.ctx.destination);

      // Pre-bake 0.6s white noise buffer for zero-GC impacts/slashes
      const len = Math.floor(this.ctx.sampleRate * 0.6);
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const ch = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state !== 'running') {
      this.ctx.resume().catch(() => {});
    }
  }

  /** Subtle Tristram-inspired D-minor gothic acoustic pluck arpeggio. */
  public startBgm(): void {
    if (this.bgmTimer !== null || typeof window === 'undefined') return;
    const notes = [146.83, 220.0, 293.66, 349.23, 329.63, 293.66, 220.0, 261.63, 130.81, 196.0, 261.63, 329.63, 293.66, 246.94, 220.0, 174.61];
    this.bgmTimer = window.setInterval(() => {
      if (this.muted || !this.ctx || this.ctx.state !== 'running' || !this.master) return;
      const now = this.ctx.currentTime;
      const freq = notes[this.bgmStep % notes.length];
      this.bgmStep++;

      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1100, now);
      filter.frequency.exponentialRampToValueAtTime(260, now + 0.55);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.085, now + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.62);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.64);

      // Soft dungeon bass pulse every 4 steps
      if (this.bgmStep % 4 === 1) {
        const sub = this.ctx.createOscillator();
        const sg = this.ctx.createGain();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(freq * 0.5, now);
        sg.gain.setValueAtTime(0.001, now);
        sg.gain.linearRampToValueAtTime(0.08, now + 0.04);
        sg.gain.exponentialRampToValueAtTime(0.001, now + 1.1);
        sub.connect(sg);
        sg.connect(this.master);
        sub.start(now);
        sub.stop(now + 1.15);
      }
    }, 340);
  }

  public stopBgm(): void {
    if (this.bgmTimer !== null) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
  }

  private ready(): boolean {
    return !this.muted && Boolean(this.ctx && this.master && this.ctx.state === 'running');
  }

  public playSwordSlash(heavy = false): void {
    if (!this.ready() || !this.ctx || !this.master || !this.noiseBuf) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = heavy ? 1.6 : 2.4;
    bp.frequency.setValueAtTime(heavy ? 950 : 1650, now);
    bp.frequency.exponentialRampToValueAtTime(heavy ? 240 : 420, now + (heavy ? 0.19 : 0.12));
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(heavy ? 0.32 : 0.22, now + 0.016);
    g.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.21 : 0.13));
    src.connect(bp);
    bp.connect(g);
    g.connect(this.master);
    src.start(now);
    src.stop(now + 0.22);
  }

  public playBowShot(): void {
    if (!this.ready() || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(115, now + 0.085);
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  public playMagicCast(kind: 'arcane' | 'fire' | 'frost' | 'lightning' = 'arcane'): void {
    if (!this.ready() || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = kind === 'lightning' ? 'sawtooth' : 'sine';
    const f0 = kind === 'frost' ? 880 : kind === 'fire' ? 280 : kind === 'lightning' ? 1120 : 540;
    const f1 = kind === 'frost' ? 1420 : kind === 'fire' ? 110 : kind === 'lightning' ? 320 : 880;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f1, now + 0.14);
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  public playHit(crit = false, armored = false): void {
    if (!this.ready() || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    if (now - this.lastHitTs < 0.042) return;
    this.lastHitTs = now;

    // Crunchy low-mid impact thump
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = armored ? 'square' : 'triangle';
    osc.frequency.setValueAtTime(crit ? 260 : armored ? 210 : 155, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.09);
    g.gain.setValueAtTime(crit ? 0.34 : 0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.11);

    if (crit || armored) {
      const ping = this.ctx.createOscillator();
      const pg = this.ctx.createGain();
      ping.type = 'sine';
      ping.frequency.setValueAtTime(crit ? 1280 : 860, now);
      ping.frequency.exponentialRampToValueAtTime(crit ? 1860 : 520, now + 0.12);
      pg.gain.setValueAtTime(crit ? 0.16 : 0.09, now);
      pg.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      ping.connect(pg);
      pg.connect(this.master);
      ping.start(now);
      ping.stop(now + 0.14);
    }
  }

  public playDestructibleBreak(mat: 'wood' | 'pottery' | 'gold'): void {
    if (!this.ready() || !this.ctx || !this.master || !this.noiseBuf) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = mat === 'pottery' ? 2400 : mat === 'gold' ? 1800 : 620;
    filt.Q.value = mat === 'pottery' ? 3.2 : 1.5;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    src.connect(filt);
    filt.connect(g);
    g.connect(this.master);
    src.start(now);
    src.stop(now + 0.17);
    if (mat === 'gold') this.playCoinClink();
  }

  public playCoinClink(): void {
    if (!this.ready() || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    if (now - this.lastCoinTs < 0.06) return;
    this.lastCoinTs = now;
    for (const [offset, freq] of [[0, 1760], [0.045, 2349]] as const) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + offset);
      g.gain.setValueAtTime(0.11, now + offset);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.14);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now + offset);
      osc.stop(now + offset + 0.15);
    }
  }

  /** Iconic Diablo-2-inspired rarity drop chime! */
  public playLootDrop(rarity: ItemRarity): void {
    if (!this.ready() || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    const chords: Record<ItemRarity, number[]> = {
      common: [523.25],
      magic: [587.33, 880.0],
      rare: [587.33, 739.99, 1174.66],
      unique: [440.0, 587.33, 880.0, 1318.5],
    };
    const notes = chords[rarity];
    notes.forEach((f, idx) => {
      if (!this.ctx || !this.master) return;
      const t = now + idx * 0.055;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.18, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
      osc.connect(g);
      g.connect(this.master);
      osc.start(t);
      osc.stop(t + 0.44);
    });
  }

  public playDash(): void {
    this.playSwordSlash(false);
  }

  public playUlt(): void {
    if (!this.ready() || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.28);
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.36);
  }

  public playBossRoar(): void {
    if (!this.ready() || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(125, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.65);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 340;
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
    osc.connect(lp);
    lp.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.75);
  }

  public playPlayerHurt(): void {
    if (!this.ready() || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(62, now + 0.14);
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.17);
  }
}
