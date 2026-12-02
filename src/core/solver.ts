import { applyPour, cloneState, isSolved, isTubeDone, pourAmount, topRun, undoPour } from './rules.ts';
import type { Move, State } from './types.ts';

function keyOf(s: State): string {
  return s.map((t) => t.join(',')).sort().join('|');
}

/** Legal, non-pointless moves ordered so that the most promising come first. */
function candidateMoves(s: State, cap: number): Move[] {
  const scored: { m: Move; score: number }[] = [];
  for (let a = 0; a < s.length; a++) {
    const src = s[a];
    if (src.length === 0 || isTubeDone(src, cap)) continue;
    const run = topRun(src);
    const uniform = run.count === src.length;
    let triedEmpty = false;
    for (let b = 0; b < s.length; b++) {
      const n = pourAmount(s, a, b, cap);
      if (n === 0) continue;
      const dst = s[b];
      if (dst.length === 0) {
        // Moving a single-color tube into an empty one changes nothing; all empties are equivalent.
        if (uniform || triedEmpty) continue;
        triedEmpty = true;
        scored.push({ m: [a, b], score: 0 });
        continue;
      }
      let score = 2;
      if (n === run.count) score += 2; // the whole run moves, uncovering a new color
      if (dst.length + n === cap && topRun(dst).count === dst.length) score += 3; // completes a tube
      if (uniform) score += 1;
      scored.push({ m: [a, b], score });
    }
  }
  scored.sort((x, y) => y.score - x.score);
  return scored.map((x) => x.m);
}

/**
 * Depth-first search for any solution. Deterministic, so the same input always gives the same answer.
 * Returns null when no solution exists or when the node budget runs out.
 */
export function solve(start: State, cap: number, maxNodes = 80000): Move[] | null {
  const s = cloneState(start);
  const seen = new Set<string>();
  const path: Move[] = [];
  let nodes = 0;

  const dfs = (): boolean | null => {
    if (isSolved(s, cap)) return true;
    if (++nodes > maxNodes) return null;
    const k = keyOf(s);
    if (seen.has(k)) return false;
    seen.add(k);
    for (const [a, b] of candidateMoves(s, cap)) {
      const n = applyPour(s, a, b, cap);
      path.push([a, b]);
      const r = dfs();
      if (r) return true;
      path.pop();
      undoPour(s, a, b, n);
      if (r === null) return null;
    }
    return false;
  };

  return dfs() ? path : null;
}
