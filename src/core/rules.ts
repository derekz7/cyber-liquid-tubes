import type { Move, State, Tube } from './types.ts';

export function cloneState(s: State): State {
  return s.map((t) => t.slice());
}

/** Color and length of the contiguous same-color run at the top of a tube. */
export function topRun(t: Tube): { color: number; count: number } {
  if (t.length === 0) return { color: -1, count: 0 };
  const color = t[t.length - 1];
  let count = 0;
  for (let i = t.length - 1; i >= 0 && t[i] === color; i--) count++;
  return { color, count };
}

export function isTubeDone(t: Tube, cap: number): boolean {
  return t.length === cap && t.every((c) => c === t[0]);
}

export function isSolved(s: State, cap: number): boolean {
  return s.every((t) => t.length === 0 || isTubeDone(t, cap));
}

export function canPour(s: State, a: number, b: number, cap: number): boolean {
  if (a === b) return false;
  const src = s[a];
  const dst = s[b];
  if (!src || !dst || src.length === 0 || dst.length >= cap) return false;
  if (isTubeDone(src, cap)) return false;
  return dst.length === 0 || dst[dst.length - 1] === src[src.length - 1];
}

/** How many units a pour from a to b would move (0 when illegal). */
export function pourAmount(s: State, a: number, b: number, cap: number): number {
  if (!canPour(s, a, b, cap)) return 0;
  return Math.min(topRun(s[a]).count, cap - s[b].length);
}

/** Applies the pour in place and returns the number of units moved. */
export function applyPour(s: State, a: number, b: number, cap: number): number {
  const n = pourAmount(s, a, b, cap);
  for (let i = 0; i < n; i++) s[b].push(s[a].pop()!);
  return n;
}

/** Reverts a pour of n units previously made from a to b. */
export function undoPour(s: State, a: number, b: number, n: number): void {
  for (let i = 0; i < n; i++) s[a].push(s[b].pop()!);
}

/** Replays moves from the initial state; true only if every move is legal and the end state is solved. */
export function replay(initial: State, moves: Move[], cap: number): boolean {
  const s = cloneState(initial);
  for (const m of moves) {
    if (!Array.isArray(m) || m.length !== 2) return false;
    const [a, b] = m;
    if (!Number.isInteger(a) || !Number.isInteger(b)) return false;
    if (applyPour(s, a, b, cap) === 0) return false;
  }
  return isSolved(s, cap);
}
