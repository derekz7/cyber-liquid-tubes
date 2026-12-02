import { Container, Graphics, Rectangle } from 'pixi.js';
import gsap from 'gsap';
import { clipHalfPlane, polygonArea, surfaceFor, tubeInterior, type Pt } from './geometry.ts';
import { NEON_CYAN, NEON_MAGENTA, PALETTE } from './palette.ts';

export interface TubeMetrics {
  cap: number;
  w: number;
  h: number;
  rimH: number;
  lift: number;
  poly: Pt[];
  unitArea: number;
}

/** Proportions are multiples of the tube width w: 4 units of 0.82w plus 0.5w of headroom. */
export function makeMetrics(w: number, cap: number): TubeMetrics {
  const unitH = w * 0.82;
  const headroom = w * 0.5;
  const h = cap * unitH + headroom;
  const poly = tubeInterior(w, h);
  const unitArea = (polygonArea(poly) - w * headroom) / cap;
  return { cap, w, h, rimH: w * 0.17, lift: w * 0.55, poly, unitArea };
}

interface Bubble {
  x: number;
  y: number;
  r: number;
  v: number;
  wob: number;
}

/**
 * One glass tube. Its local origin is the top-left of the interior. Liquid is redrawn every
 * frame from (colors, amount, rotation, time): bands stay level however the tube is tilted,
 * the top surface ripples, and small bubbles rise through the liquid.
 */
export class TubeView {
  readonly index: number;
  readonly root = new Container();
  m!: TubeMetrics;

  colors: number[] = [];
  /** Visible liquid volume in units; fractional while a pour is running. */
  amount = 0;
  homeX = 0;
  homeY = 0;
  /** Surface agitation 0..1; decays over time, raised by pours and handling. */
  energy = 0.4;

  selected = false;
  busy = false;
  done = false;
  hinted = false;

  private readonly glow = new Graphics();
  private readonly back = new Graphics();
  private readonly liquidBox = new Container();
  private readonly liquid = new Graphics();
  private readonly shade = new Graphics();
  private readonly mask = new Graphics();
  private readonly front = new Graphics();
  private readonly rim = new Graphics();
  private readonly hint = new Graphics();
  private readonly phase = Math.random() * Math.PI * 2;
  private readonly bubbles: Bubble[] = [];
  private lastRot = 0;
  private hintTween: gsap.core.Tween | null = null;

  constructor(index: number) {
    this.index = index;
    this.liquidBox.addChild(this.liquid, this.shade);
    this.liquidBox.mask = this.mask;
    this.root.addChild(this.glow, this.back, this.liquidBox, this.mask, this.front, this.rim, this.hint);
    this.root.eventMode = 'static';
    this.root.cursor = 'pointer';
    this.hint.alpha = 0;
  }

  setMetrics(m: TubeMetrics): void {
    this.m = m;
    const pad = m.w * 0.35;
    this.root.hitArea = new Rectangle(-pad, -m.rimH - m.lift, m.w + pad * 2, m.h + m.rimH + m.lift + pad);
    this.bubbles.length = 0;
    this.drawStatic();
    this.drawChrome();
  }

  setContent(colors: number[]): void {
    this.colors = colors.slice();
    this.amount = colors.length;
  }

  place(x: number, y: number): void {
    gsap.killTweensOf(this.root);
    gsap.killTweensOf(this.root.position);
    this.homeX = x;
    this.homeY = y;
    this.root.pivot.set(0, 0);
    this.root.rotation = 0;
    this.root.position.set(x, y - (this.selected ? this.m.lift : 0));
  }

  splash(strength = 1): void {
    this.energy = Math.min(1, this.energy + strength);
  }

  /** Called every frame. */
  update(time: number, dt: number): void {
    const rot = this.root.rotation;
    // Turning the tube sloshes the liquid; otherwise it calms down to a gentle idle ripple.
    this.energy = Math.min(1, this.energy + Math.abs(rot - this.lastRot) * 1.6);
    this.lastRot = rot;
    this.energy += (0.12 - this.energy) * (1 - Math.exp(-dt * 1.4));
    this.stepBubbles(dt);
    this.drawLiquid(time);
  }

  setSelected(on: boolean): void {
    this.selected = on;
    gsap.killTweensOf(this.root.position);
    gsap.to(this.root.position, {
      y: this.homeY - (on ? this.m.lift : 0),
      duration: on ? 0.3 : 0.22,
      ease: on ? 'back.out(2.2)' : 'power2.out',
    });
    this.splash(on ? 0.55 : 0.35);
    this.drawChrome();
  }

  setDone(on: boolean): void {
    if (this.done === on) return;
    this.done = on;
    this.drawChrome();
    if (on) gsap.fromTo(this.rim.scale, { x: 1.3, y: 1.3 }, { x: 1, y: 1, duration: 0.5, ease: 'back.out(3)' });
  }

  setHint(on: boolean, color = NEON_MAGENTA): void {
    this.hinted = on;
    this.hintTween?.kill();
    this.hintTween = null;
    if (on) {
      this.drawOutline(this.hint, color, 1);
      this.hint.alpha = 0.2;
      this.hintTween = gsap.to(this.hint, { alpha: 1, duration: 0.45, yoyo: true, repeat: -1, ease: 'sine.inOut' });
    } else {
      this.hint.alpha = 0;
    }
  }

  shake(): void {
    if (this.busy) return;
    const x = this.homeX;
    gsap.killTweensOf(this.root, 'x');
    gsap.fromTo(
      this.root,
      { x: x - 5 },
      { x: x + 5, duration: 0.05, repeat: 5, yoyo: true, ease: 'sine.inOut', onComplete: () => void (this.root.x = x) },
    );
    this.splash(0.4);
  }

  /** Layer position of a local point, valid for any pivot/rotation. */
  toLayer(p: Pt): Pt {
    const r = this.root;
    const c = Math.cos(r.rotation);
    const s = Math.sin(r.rotation);
    const dx = p.x - r.pivot.x;
    const dy = p.y - r.pivot.y;
    return { x: r.x + dx * c - dy * s, y: r.y + dx * s + dy * c };
  }

  topColor(): number {
    return PALETTE[this.colors[this.colors.length - 1]] ?? NEON_CYAN;
  }

  // ---- drawing -------------------------------------------------------------

  private drawStatic(): void {
    const { w, h, poly } = this.m;
    this.back.clear().poly(poly).fill({ color: 0x15113a, alpha: 0.6 });
    this.mask.clear().poly(poly).fill(0xffffff);

    // Cylindrical shading over the liquid: bright on the left, falling off to the right.
    const s = this.shade.clear();
    const strips = 10;
    for (let i = 0; i < strips; i++) {
      const t = i / (strips - 1);
      const light = Math.max(0, 0.22 - t * 0.9);
      const dark = Math.max(0, (t - 0.55) * 0.55);
      const x = (w * i) / strips;
      if (light > 0) s.rect(x, 0, w / strips + 0.5, h).fill({ color: 0xffffff, alpha: light * 0.6 });
      if (dark > 0) s.rect(x, 0, w / strips + 0.5, h).fill({ color: 0x05031a, alpha: dark });
    }

    const f = this.front.clear();
    const t = Math.max(1.6, w * 0.05);
    f.poly(poly).stroke({ color: 0xdff8ff, alpha: 0.6, width: t, join: 'round' });
    f.poly(poly).stroke({ color: NEON_CYAN, alpha: 0.18, width: t * 2.6, join: 'round' });
    f.roundRect(w * 0.13, h * 0.07, w * 0.1, h * 0.66, w * 0.05).fill({ color: 0xffffff, alpha: 0.22 });
    f.roundRect(w * 0.13, h * 0.76, w * 0.1, h * 0.06, w * 0.05).fill({ color: 0xffffff, alpha: 0.16 });
    f.roundRect(w * 0.78, h * 0.12, w * 0.045, h * 0.4, w * 0.02).fill({ color: 0xffffff, alpha: 0.1 });
  }

  /** Outer glow + rim; color depends on state (idle / selected / done). */
  drawChrome(): void {
    const { w, rimH } = this.m;
    const color = this.done ? this.topColor() : this.selected ? 0xffffff : NEON_CYAN;
    const strength = this.done ? 1 : this.selected ? 0.8 : 0.22;
    this.drawOutline(this.glow, color, strength);

    const over = w * 0.09;
    this.rim.pivot.set(w / 2, 0);
    this.rim.position.set(w / 2, 0);
    const r = this.rim.clear();
    r.roundRect(-over, -rimH, w + over * 2, rimH, rimH * 0.5)
      .fill({ color: this.done ? color : 0x2a2462 })
      .stroke({ color: this.done ? 0xffffff : 0x9fefff, alpha: this.done ? 0.9 : 0.55, width: Math.max(1, w * 0.03) });
    r.roundRect(-over * 0.4, -rimH * 0.72, w * 0.42, rimH * 0.22, rimH * 0.1).fill({ color: 0xffffff, alpha: 0.35 });
  }

  private drawOutline(g: Graphics, color: number, strength: number): void {
    const { w, poly } = this.m;
    g.clear();
    const passes = [
      [w * 0.46, 0.045],
      [w * 0.28, 0.08],
      [w * 0.14, 0.15],
    ] as const;
    for (const [width, alpha] of passes) g.poly(poly).stroke({ color, alpha: alpha * strength * 2, width, join: 'round' });
  }

  private stepBubbles(dt: number): void {
    const { w, h } = this.m;
    const upright = Math.abs(this.root.rotation) < 0.01 && !this.busy;
    if (!upright || this.amount < 0.3) {
      this.bubbles.length = 0;
      return;
    }
    const surface = surfaceFor(this.m.poly, 0, 1, this.amount * this.m.unitArea);
    if (this.bubbles.length < 5 && Math.random() < dt * (0.9 + this.amount * 0.25)) {
      this.bubbles.push({
        x: w * (0.22 + Math.random() * 0.56),
        y: h - w * (0.2 + Math.random() * 0.3),
        r: w * (0.025 + Math.random() * 0.035),
        v: w * (0.5 + Math.random() * 0.7),
        wob: Math.random() * Math.PI * 2,
      });
    }
    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      const b = this.bubbles[i];
      b.y -= b.v * dt;
      b.wob += dt * 6;
      if (b.y - b.r < surface + w * 0.04) this.bubbles.splice(i, 1);
    }
  }

  private drawLiquid(time: number): void {
    const g = this.liquid.clear();
    const { poly, unitArea, w } = this.m;
    const th = this.root.rotation;
    const gx = Math.sin(th);
    const gy = Math.cos(th);
    const n = Math.min(this.colors.length, Math.ceil(this.amount - 1e-4));
    if (n <= 0 || this.amount <= 1e-4) return;

    // Straight interfaces between colors; only the free surface on top moves.
    let prev = Infinity;
    for (let k = 0; k < n - 1; k++) {
      const c = surfaceFor(poly, gx, gy, (k + 1) * unitArea);
      let band = clipHalfPlane(poly, gx, gy, c, 1);
      if (prev !== Infinity) band = clipHalfPlane(band, gx, gy, prev, -1);
      if (band.length >= 3) g.poly(band).fill({ color: PALETTE[this.colors[k]] });
      prev = c;
    }

    const top = surfaceFor(poly, gx, gy, this.amount * unitArea);
    const floor = prev === Infinity ? this.maxDepth(gx, gy) + w : prev;
    const surface = this.wavySurface(top, floor, gx, gy, time);
    const topColor = PALETTE[this.colors[n - 1]];
    // Close the top band by running back along the straight interface (or below the tube bottom).
    const tx = gy;
    const ty = -gx;
    const first = surface[0];
    const last = surface[surface.length - 1];
    const sFirst = first.x * tx + first.y * ty;
    const sLast = last.x * tx + last.y * ty;
    const band: Pt[] = [
      ...surface,
      { x: tx * sLast + gx * floor, y: ty * sLast + gy * floor },
      { x: tx * sFirst + gx * floor, y: ty * sFirst + gy * floor },
    ];
    g.poly(band).fill({ color: topColor });

    // Meniscus: a bright line that follows the ripple.
    g.moveTo(surface[0].x, surface[0].y);
    for (let i = 1; i < surface.length; i++) g.lineTo(surface[i].x, surface[i].y);
    g.stroke({ color: 0xffffff, alpha: 0.55, width: Math.max(1.2, w * 0.045), cap: 'round', join: 'round' });

    for (const b of this.bubbles) {
      const bx = b.x + Math.sin(b.wob) * w * 0.03;
      g.circle(bx, b.y, b.r).fill({ color: 0xffffff, alpha: 0.18 }).stroke({ color: 0xffffff, alpha: 0.5, width: 1 });
    }
  }

  private maxDepth(gx: number, gy: number): number {
    let hi = -Infinity;
    for (const p of this.m.poly) hi = Math.max(hi, p.x * gx + p.y * gy);
    return hi;
  }

  /** Surface polyline at depth `c` across the tube, rippled by two travelling sine waves. */
  private wavySurface(c: number, floor: number, gx: number, gy: number, time: number): Pt[] {
    const { w, poly } = this.m;
    const tx = gy;
    const ty = -gx;
    // Extent of the interior along the surface direction, padded so the mask trims the ends.
    let sMin = Infinity;
    let sMax = -Infinity;
    for (const p of poly) {
      const s = p.x * tx + p.y * ty;
      if (s < sMin) sMin = s;
      if (s > sMax) sMax = s;
    }
    sMin -= w * 0.2;
    sMax += w * 0.2;
    const amp = w * (0.018 + 0.085 * this.energy);
    const k1 = (Math.PI * 2) / (w * 1.15);
    const k2 = (Math.PI * 2) / (w * 0.62);
    const steps = 18;
    const pts: Pt[] = [];
    for (let i = 0; i <= steps; i++) {
      const s = sMin + ((sMax - sMin) * i) / steps;
      const wave = amp * (0.62 * Math.sin(s * k1 + time * 3.2 + this.phase) + 0.38 * Math.sin(s * k2 - time * 4.6 + this.phase * 2));
      // Never let a trough dip below the color interface underneath.
      const d = Math.min(c - wave, floor - 0.5);
      pts.push({ x: tx * s + gx * d, y: ty * s + gy * d });
    }
    return pts;
  }
}
