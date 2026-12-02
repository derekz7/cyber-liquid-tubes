import { Application, Container, Graphics } from 'pixi.js';
import gsap from 'gsap';
import { isTubeDone } from '../core/rules.ts';
import type { State } from '../core/types.ts';
import { Fx, type StreamState } from './Fx.ts';
import { capacityAt, surfaceFor, tiltForArea } from './geometry.ts';
import { NEON_CYAN, PALETTE } from './palette.ts';
import { makeMetrics, TubeView, type TubeMetrics } from './TubeView.ts';

const MAX_PER_ROW = 6;

/** PixiJS stage: lays out tubes, runs pour animations and effects. */
export class Scene {
  readonly app = new Application();
  views: TubeView[] = [];
  onTap: (index: number) => void = () => {};

  private readonly tubesLayer = new Container();
  /** Glowing racks the tubes stand on, one per row. */
  private readonly rack = new Graphics();
  private time = 0;
  private fx!: Fx;
  private m!: TubeMetrics;
  private cap = 4;
  private running = 0;
  private layoutPending = false;
  /** Top edge the pouring tube's lip must stay below. */
  private minLipY = 0;

  async init(host: HTMLElement): Promise<void> {
    await this.app.init({
      resizeTo: host,
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      preference: 'webgl',
    });
    host.appendChild(this.app.canvas);
    this.fx = new Fx(this.app.renderer);
    this.tubesLayer.sortableChildren = true;
    this.app.stage.addChild(this.rack, this.tubesLayer, this.fx.layer);
    this.app.renderer.on('resize', () => this.requestLayout());
    this.app.ticker.add((t) => {
      if (this.layoutPending && this.running === 0) this.layout();
      const dt = Math.min(t.deltaMS, 50) / 1000;
      this.time += dt;
      for (const v of this.views) v.update(this.time, dt);
      this.fx.update(dt);
    });
  }

  get animating(): boolean {
    return this.running > 0;
  }

  /** Replaces all tubes with the given state (no animation). */
  setState(state: State, cap: number): void {
    this.cap = cap;
    this.fx.clear();
    if (this.views.length !== state.length) {
      for (const v of this.views) v.root.destroy({ children: true });
      this.views = state.map((_, i) => {
        const v = new TubeView(i);
        v.root.on('pointertap', () => this.onTap(i));
        this.tubesLayer.addChild(v.root);
        return v;
      });
      this.layout();
    }
    state.forEach((t, i) => {
      const v = this.views[i];
      v.busy = false;
      v.selected = false;
      v.setHint(false);
      v.setContent(t);
      v.done = isTubeDone(t, cap);
      v.place(v.homeX, v.homeY);
      v.drawChrome();
    });
  }

  requestLayout(): void {
    this.layoutPending = true;
  }

  private layout(): void {
    this.layoutPending = false;
    const n = this.views.length;
    if (n === 0) return;
    const W = this.app.screen.width;
    const H = this.app.screen.height;
    const rows = n <= MAX_PER_ROW ? 1 : 2;
    const perRow = Math.ceil(n / rows);

    // All sizes are multiples of the tube width w; see makeMetrics.
    const hK = this.cap * 0.82 + 0.5;
    const rimK = 0.17;
    const gapK = perRow > 5 ? 0.78 : 0.95;
    const rackK = 0.42; // rack slab under each row
    const rowGapK = 1.05;
    const topK = hK * 0.7 + 0.5; // room above the top row for a tube pouring into it
    const blockK = topK + rows * (rimK + hK + rackK) + (rows - 1) * rowGapK;
    const wByW = (W * 0.9) / (perRow + (perRow - 1) * gapK + 0.8);
    const wByH = (H * 0.97) / blockK;
    const w = Math.max(18, Math.min(wByW, wByH, 76));

    this.m = makeMetrics(w, this.cap);
    this.fx.unit = w;
    const top = Math.max(0, (H - w * blockK) / 2);
    const y0 = top + w * (topK + rimK);
    const rowStep = w * (hK + rimK + rackK + rowGapK);
    this.minLipY = top + w * 0.8;

    const rack = this.rack.clear();
    for (let row = 0; row < rows; row++) {
      const inRow = Math.min(perRow, n - row * perRow);
      const rowW = w * (inRow + (inRow - 1) * gapK);
      const left = (W - rowW) / 2;
      const ry = y0 + row * rowStep + this.m.h + w * 0.1;
      const pad = w * 0.55;
      // Soft light pool under the row, then the slab with a lit front edge.
      rack.ellipse(W / 2, ry + w * 0.22, rowW / 2 + pad * 1.6, w * 0.42).fill({ color: NEON_CYAN, alpha: 0.05 });
      rack.roundRect(left - pad, ry, rowW + pad * 2, w * 0.2, w * 0.1).fill({ color: 0x241e55 });
      rack.roundRect(left - pad, ry, rowW + pad * 2, w * 0.05, w * 0.025).fill({ color: NEON_CYAN, alpha: 0.55 });
      rack
        .roundRect(left - pad + w * 0.2, ry + w * 0.2, rowW + pad * 2 - w * 0.4, w * 0.05, w * 0.02)
        .fill({ color: 0x000000, alpha: 0.35 });
    }

    this.views.forEach((v, i) => {
      const row = Math.floor(i / perRow);
      const inRow = Math.min(perRow, n - row * perRow);
      const col = i - row * perRow;
      const rowW = w * (inRow + (inRow - 1) * gapK);
      const x = (W - rowW) / 2 + col * w * (1 + gapK);
      const y = y0 + row * rowStep;
      v.setMetrics(this.m);
      v.place(x, y);
    });
  }

  select(i: number, on: boolean): void {
    this.views[i]?.setSelected(on);
  }

  setHint(pair: [number, number] | null): void {
    this.views.forEach((v, i) => v.setHint(!!pair && pair.includes(i), pair && i === pair[0] ? 0xffffff : undefined));
  }

  /**
   * Animates n units moving from tube a to tube b. Views must still show the pre-pour state;
   * `after` holds the post-pour contents of both tubes.
   */
  pour(a: number, b: number, n: number, after: { src: number[]; dst: number[] }): Promise<void> {
    const src = this.views[a];
    const dst = this.views[b];
    const m = this.m;
    const { w, poly, unitArea } = m;
    const color = src.colors[src.colors.length - 1];
    this.running++;
    src.busy = dst.busy = true;
    src.selected = false;
    src.drawChrome();
    gsap.killTweensOf(src.root.position);
    gsap.killTweensOf(src.root);

    const dir = dst.homeX >= src.homeX ? 1 : -1;
    const lipX = dir > 0 ? w : 0;
    // Pivot on the pouring lip so the stream always leaves from one fixed point.
    src.root.pivot.set(lipX, 0);
    src.root.x += lipX;
    src.root.zIndex = 10;
    const startX = src.root.x;
    const startY = src.root.y;

    const L = src.colors.length;
    const Ld = dst.colors.length;
    const thStart = tiltForArea(poly, w, L * unitArea);
    const thEnd = tiltForArea(poly, w, (L - n) * unitArea);
    dst.colors = [...dst.colors, ...Array<number>(n).fill(color)];

    const mouthX = dst.homeX + w / 2;
    const lipAt = (th: number) => ({
      x: mouthX,
      y: Math.max(this.minLipY, dst.homeY - m.rimH - w * 0.45 - m.h * Math.cos(th) * 0.92),
    });
    const stream: StreamState = { x: 0, y0: 0, y1: 0, color: PALETTE[color], width: 0 };
    const pourDur = 0.28 + 0.16 * n;

    return new Promise((resolve) => {
      const tl = gsap.timeline({
        onComplete: () => {
          this.fx.removeStream(stream);
          src.root.rotation = 0;
          src.root.zIndex = 0;
          src.busy = dst.busy = false;
          src.setContent(after.src);
          dst.setContent(after.dst);
          src.place(src.homeX, src.homeY);
          this.running--;
          resolve();
        },
      });

      const approach = { t: 0 };
      tl.to(approach, {
        t: 1,
        duration: 0.34,
        ease: 'power2.inOut',
        onUpdate: () => {
          const th = thStart * approach.t;
          const tgt = lipAt(th);
          src.root.rotation = dir * th;
          src.root.position.set(startX + (tgt.x - startX) * approach.t, startY + (tgt.y - startY) * approach.t);
        },
      });

      const tilt = { th: thStart };
      tl.to(tilt, {
        th: thEnd,
        duration: pourDur,
        ease: 'sine.inOut',
        onStart: () => {
          this.fx.addStream(stream);
          gsap.to(stream, { width: 1, duration: 0.1 });
        },
        onUpdate: () => {
          const tgt = lipAt(tilt.th);
          src.root.rotation = dir * tilt.th;
          src.root.position.set(tgt.x, tgt.y);
          // The tube holds what fits below its lip at this angle; the rest has flowed out.
          const held = Math.min(L, Math.max(L - n, capacityAt(poly, w, tilt.th) / unitArea));
          src.amount = held;
          dst.amount = Ld + (L - held);
          dst.energy = Math.max(dst.energy, 0.75);
          const lip = src.toLayer({ x: lipX, y: 0 });
          stream.x = lip.x;
          stream.y0 = lip.y;
          stream.y1 = dst.homeY + surfaceFor(poly, 0, 1, Math.max(dst.amount, 0.02) * unitArea);
        },
        onComplete: () => {
          src.amount = L - n;
          dst.amount = Ld + n;
          dst.splash(0.5);
        },
      });
      tl.to(stream, { width: 0, duration: 0.1 }, '>-0.1');

      const back = { t: 1 };
      const homeX = src.homeX + lipX;
      const homeY = src.homeY;
      // Start the return from where the pour phase ends, computed up front: GSAP may run
      // onUpdate before onStart, so the start point must not depend on callback order.
      const from = lipAt(thEnd);
      tl.to(back, {
        t: 0,
        duration: 0.32,
        ease: 'power2.inOut',
        onStart: () => this.fx.removeStream(stream),
        onUpdate: () => {
          const fromX = from.x;
          const fromY = from.y;
          src.root.rotation = dir * thEnd * back.t;
          src.root.position.set(homeX + (fromX - homeX) * back.t, homeY + (fromY - homeY) * back.t);
        },
      });
    });
  }

  completeTube(i: number): void {
    const v = this.views[i];
    v.setDone(true);
    this.fx.burst(v.homeX + this.m.w / 2, v.homeY - this.m.rimH, v.topColor(), 34);
  }

  celebrate(): void {
    this.views.forEach((v, i) => {
      if (v.colors.length === 0) return;
      gsap.delayedCall(i * 0.06, () => {
        this.fx.burst(v.homeX + this.m.w / 2, v.homeY + this.m.h * 0.4, v.topColor(), 40, 1.5);
        gsap.fromTo(v.root.scale, { x: 1, y: 1 }, { x: 1.08, y: 1.08, duration: 0.18, yoyo: true, repeat: 1, ease: 'sine.inOut' });
      });
    });
  }
}
