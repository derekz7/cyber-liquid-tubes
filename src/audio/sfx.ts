/** Tiny WebAudio synth: no audio files to download. */
class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  muted = localStorage.getItem('clt.muted') === '1';

  private ensure(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.35;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  toggle(): boolean {
    this.muted = !this.muted;
    localStorage.setItem('clt.muted', this.muted ? '1' : '0');
    return this.muted;
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, delay = 0, slideTo?: number): void {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  select(): void {
    this.tone(660, 0.09, 'triangle', 0.25, 0, 990);
  }

  deny(): void {
    this.tone(180, 0.14, 'square', 0.12, 0, 120);
  }

  /** Bubbly glug sequence that roughly follows the pour duration. */
  pour(seconds: number): void {
    const count = Math.max(3, Math.round(seconds * 11));
    for (let i = 0; i < count; i++) {
      const f = 260 + i * 22 + Math.random() * 60;
      this.tone(f, 0.07, 'sine', 0.22, 0.3 + (i * seconds) / count, f * 1.7);
    }
  }

  complete(): void {
    [784, 988, 1319].forEach((f, i) => this.tone(f, 0.18, 'triangle', 0.22, i * 0.07));
  }

  win(): void {
    [523, 659, 784, 1047, 1319, 1568].forEach((f, i) => this.tone(f, 0.28, 'sawtooth', 0.1, i * 0.09));
  }
}

export const sfx = new Sfx();
