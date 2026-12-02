/**
 * Liquid geometry in a tube's local frame (x right, y down, mouth at y = 0).
 * When the tube is rotated by θ, world "down" in local space is g = (sin θ, cos θ),
 * so depth d(p) = p · g and a liquid surface is the line d = c.
 */
export interface Pt {
  x: number;
  y: number;
}

/** Interior outline: straight walls with a semicircular bottom (convex). */
export function tubeInterior(w: number, h: number, segments = 14): Pt[] {
  const r = w / 2;
  const pts: Pt[] = [{ x: 0, y: 0 }];
  for (let i = 0; i <= segments; i++) {
    const a = Math.PI - (Math.PI * i) / segments; // left -> bottom -> right
    pts.push({ x: r + Math.cos(a) * r, y: h - r + Math.sin(a) * r });
  }
  pts.push({ x: w, y: 0 });
  return pts;
}

export function polygonArea(poly: Pt[]): number {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    a += (poly[j].x + poly[i].x) * (poly[j].y - poly[i].y);
  }
  return Math.abs(a) / 2;
}

/** Sutherland–Hodgman clip against the half plane sign·(p·g − c) ≥ 0. */
export function clipHalfPlane(poly: Pt[], gx: number, gy: number, c: number, sign: 1 | -1): Pt[] {
  const out: Pt[] = [];
  const n = poly.length;
  if (n === 0) return out;
  const f = (p: Pt) => sign * (p.x * gx + p.y * gy - c);
  for (let i = 0; i < n; i++) {
    const cur = poly[i];
    const prev = poly[(i + n - 1) % n];
    const fc = f(cur);
    const fp = f(prev);
    if (fc >= 0) {
      if (fp < 0) out.push(lerpPt(prev, cur, fp / (fp - fc)));
      out.push(cur);
    } else if (fp >= 0) {
      out.push(lerpPt(prev, cur, fp / (fp - fc)));
    }
  }
  return out;
}

function lerpPt(a: Pt, b: Pt, t: number): Pt {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function depthRange(poly: Pt[], gx: number, gy: number): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of poly) {
    const d = p.x * gx + p.y * gy;
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  }
  return [lo, hi];
}

/** Depth c of the surface that leaves exactly `area` of liquid below it (deepest side). */
export function surfaceFor(poly: Pt[], gx: number, gy: number, area: number): number {
  let [lo, hi] = depthRange(poly, gx, gy);
  if (area <= 0) return hi;
  for (let i = 0; i < 28; i++) {
    const mid = (lo + hi) / 2;
    const a = polygonArea(clipHalfPlane(poly, gx, gy, mid, 1));
    if (a > area) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Most liquid the tube can hold at rotation θ before it spills over the lower lip. */
export function capacityAt(poly: Pt[], w: number, theta: number): number {
  const gx = Math.sin(theta);
  const gy = Math.cos(theta);
  const lip = Math.max(0, w * gx); // depth of the lower of the two mouth corners (0,0) and (w,0)
  return polygonArea(clipHalfPlane(poly, gx, gy, lip, 1));
}

/** Tilt magnitude (radians, 0..π/2) at which the tube holds exactly `area` up to its lip. */
export function tiltForArea(poly: Pt[], w: number, area: number): number {
  if (area >= capacityAt(poly, w, 0)) return 0;
  let lo = 0;
  let hi = Math.PI / 2;
  for (let i = 0; i < 26; i++) {
    const mid = (lo + hi) / 2;
    if (capacityAt(poly, w, mid) > area) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
