import type { Game } from './game';
import { clamp, dist } from './utils';

export class Audio {
  private game: Game;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private last: Record<string, number> = {};
  muted = false;

  constructor(game: Game) {
    this.game = game;
  }

  init(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.42;
    master.connect(ctx.destination);
    this.ctx = ctx;
    this.master = master;

    const len = Math.floor(ctx.sampleRate * 0.7);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noise = buf;
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(m ? 0 : 0.42, this.ctx.currentTime, 0.05);
    }
  }

  toggle(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  private volAt(x: number, y: number): number {
    const cam = this.game.camera;
    const d = dist(x, y, cam.x, cam.y);
    return clamp(1.15 - d / 1500, 0.1, 1);
  }

  private can(name: string, gap: number): boolean {
    const now = performance.now();
    if ((this.last[name] ?? 0) + gap > now) return false;
    this.last[name] = now;
    return true;
  }

  play(name: string, x = 0, y = 0): void {
    if (this.muted) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const vol = this.volAt(x, y);

    switch (name) {
      case 'shoot':
        if (!this.can(name, 45)) return;
        this.blip(230, 90, 0.09, 0.055 * vol, 'square');
        break;
      case 'boom':
        if (!this.can(name, 70)) return;
        this.noiseBurst(0.24, 0.16 * vol, 700);
        this.blip(95, 38, 0.22, 0.11 * vol, 'sine');
        break;
      case 'explode':
        if (!this.can(name, 90)) return;
        this.noiseBurst(0.6, 0.26 * vol, 420);
        this.blip(70, 25, 0.5, 0.15 * vol, 'sine');
        break;
      case 'work':
        if (!this.can(name, 130)) return;
        this.noiseBurst(0.05, 0.035 * vol, 1200);
        break;
      case 'tool':
        if (!this.can(name, 90)) return;
        this.noiseBurst(0.22, 0.09 * vol, 520);
        this.blip(170, 70, 0.2, 0.055 * vol, 'sine');
        break;
      case 'toolpick':
        this.blip(540, 700, 0.06, 0.03, 'triangle');
        break;
      case 'eraser':
        if (!this.can(name, 80)) return;
        this.noiseBurst(0.12, 0.05 * vol, 900);
        this.blip(420, 240, 0.12, 0.04 * vol, 'triangle');
        break;
      case 'place':
        if (!this.can(name, 80)) return;
        this.blip(330, 440, 0.12, 0.07 * vol, 'triangle');
        break;
      case 'queue':
        this.blip(620, 620, 0.04, 0.035, 'square');
        break;
      case 'order':
        this.blip(480, 380, 0.05, 0.025, 'sine');
        break;
      case 'spawn':
        this.blip(260, 520, 0.12, 0.05 * vol, 'triangle');
        break;
      case 'complete':
        this.seq([392, 523, 659], 0.09, 0.055);
        break;
      case 'done':
        if (!this.can(name, 200)) return;
        this.blip(520, 620, 0.08, 0.03 * vol, 'sine');
        break;
      case 'unitdown':
        if (!this.can(name, 80)) return;
        this.noiseBurst(0.15, 0.08 * vol, 900);
        break;
      case 'crack':
        if (!this.can(name, 260)) return;
        this.noiseBurst(0.09, 0.035 * vol, 1600);
        this.blip(190, 90, 0.08, 0.02 * vol, 'triangle');
        break;
      case 'collapse':
        if (!this.can(name, 150)) return;
        this.noiseBurst(0.55, 0.2 * vol, 340);
        this.blip(62, 26, 0.5, 0.1 * vol, 'sine');
        break;
      case 'meteorwarn':
        this.blip(180, 760, 1.4, 0.07, 'sawtooth');
        break;
      case 'meteor':
        if (!this.can(name, 200)) return;
        this.noiseBurst(1.1, 0.32 * vol, 280);
        this.blip(55, 20, 0.9, 0.18 * vol, 'sine');
        break;
      case 'error':
        this.blip(140, 110, 0.16, 0.06, 'sawtooth');
        break;
      case 'victory':
        this.seq([392, 523, 659, 784], 0.16, 0.12);
        break;
      case 'defeat':
        this.seq([330, 262, 196, 147], 0.22, 0.12);
        break;
      case 'click':
        this.blip(700, 700, 0.025, 0.02, 'sine');
        break;
    }
  }

  private blip(
    f0: number,
    f1: number,
    dur: number,
    gain: number,
    type: OscillatorType
  ): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  private noiseBurst(dur: number, gain: number, cutoff: number): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || !this.noise) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(80, cutoff * 0.35), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter).connect(g).connect(master);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  private seq(freqs: number[], step: number, gain: number): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const t0 = ctx.currentTime;
    freqs.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = f;
      const t = t0 + i * step;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(gain, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + step * 1.8);
      osc.connect(g).connect(master);
      osc.start(t);
      osc.stop(t + step * 2);
    });
  }
}
