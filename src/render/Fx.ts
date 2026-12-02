import { Container, Graphics, Sprite, type Renderer, type Texture } from 'pixi.js';

interface Particle {
  s: Sprite;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  gravity: number;
}

export interface StreamState {
  x: number;
  y0: number;
  y1: number;
  color: number;
  /** 0..1, animated in and out. */
  width: number;
}

/** Pour streams and pooled additive particles. */
export class Fx {
  readonly layer = new Container();
  private readonly streamLayer = new Graphics();
  private readonly partLayer = new Container();
  private readonly tex: Texture;
  private readonly live: Particle[] = [];
  private readonly pool: Sprite[] = [];
  private readonly streams = new Set<StreamState>();
  private time = 0;
  unit = 40;

  constructor(renderer: Renderer) {
    const dot = new Graphics();
    dot.circle(16, 16, 16).fill({ color: 0xffffff, alpha: 0.25 });
    dot.circle(16, 16, 9).fill({ color: 0xffffff, alpha: 0.6 });
    dot.circle(16, 16, 5).fill({ color: 0xffffff, alpha: 1 });
    this.tex = renderer.generateTexture(dot);
    dot.destroy();
    this.partLayer.blendMode = 'add';
    this.layer.addChild(this.streamLayer, this.partLayer);
  }

  addStream(s: StreamState): void {
    this.streams.add(s);
  }

  removeStream(s: StreamState): void {
    this.streams.delete(s);
  }

  burst(x: number, y: number, color: number, count = 26, speed = 1): void {
    for (let i = 0; i < count; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.3;
      const v = (120 + Math.random() * 260) * speed;
      this.spawn(x, y, color, Math.cos(a) * v, Math.sin(a) * v, 0.6 + Math.random() * 0.6, 0.14 + Math.random() * 0.22, 520);
    }
  }

  private spawn(x: number, y: number, color: number, vx: number, vy: number, life: number, size: number, gravity: number): void {
    const s = this.pool.pop() ?? new Sprite(this.tex);
    s.anchor.set(0.5);
    s.tint = color;
    s.position.set(x, y);
    s.alpha = 1;
    s.visible = true;
    const sz = size * (this.unit / 40);
    s.scale.set(sz);
    this.partLayer.addChild(s);
    this.live.push({ s, vx, vy, life, max: life, size: sz, gravity });
  }

  clear(): void {
    this.streams.clear();
    this.streamLayer.clear();
    for (const p of this.live) {
      p.s.visible = false;
      this.pool.push(p.s);
    }
    this.live.length = 0;
  }

  update(dt: number): void {
    this.time += dt;
    const g = this.streamLayer.clear();
    for (const st of this.streams) {
      if (st.width <= 0.01 || st.y1 <= st.y0) continue;
      const w = this.unit * 0.2 * st.width;
      const wob = Math.sin(this.time * 40) * w * 0.08;
      g.roundRect(st.x - w / 2 + wob, st.y0, w, st.y1 - st.y0, w / 2).fill({ color: st.color, alpha: 0.95 });
      g.rect(st.x - w * 0.12 + wob, st.y0, w * 0.24, st.y1 - st.y0).fill({ color: 0xffffff, alpha: 0.45 });
      g.roundRect(st.x - w * 1.3, st.y0, w * 2.6, st.y1 - st.y0, w).fill({ color: st.color, alpha: 0.12 });
      if (Math.random() < 0.8) {
        const vx = (Math.random() - 0.5) * 160;
        this.spawn(st.x, st.y1, st.color, vx, -60 - Math.random() * 120, 0.3 + Math.random() * 0.2, 0.08 + Math.random() * 0.08, 700);
      }
    }

    for (let i = this.live.length - 1; i >= 0; i--) {
      const p = this.live[i];
      p.life -= dt;
      if (p.life <= 0) {
        p.s.visible = false;
        this.partLayer.removeChild(p.s);
        this.pool.push(p.s);
        this.live.splice(i, 1);
        continue;
      }
      p.vy += p.gravity * dt;
      p.vx *= 0.985;
      p.s.x += p.vx * dt;
      p.s.y += p.vy * dt;
      const k = p.life / p.max;
      p.s.alpha = k;
      p.s.scale.set(p.size * (0.4 + 0.6 * k));
    }
  }
}
