import { isTubeDone } from './rules.ts';
import { solve } from './solver.ts';
import { DIFFS, PALETTE_SIZE, type DiffKey, type State } from './types.ts';

export interface Level {
  diff: DiffKey;
  level: number;
  cap: number;
  tubes: State;
}

/** FNV-1a 32-bit string hash. */
export function hashString(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Small, fast seeded PRNG returning floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(arr: T[], rnd: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const cache = new Map<string, Level>();

/**
 * Builds level `level` of a difficulty. The result depends only on (diff, level), so every
 * player and the server get the same puzzle, which keeps leaderboard times comparable.
 */
export function generateLevel(diff: DiffKey, level: number): Level {
  const key = `${diff}:${level}`;
  const hit = cache.get(key);
  if (hit) return { ...hit, tubes: hit.tubes.map((t) => t.slice()) };

  const cfg = DIFFS[diff];
  const base = hashString(`cyber-liquid:${key}`);
  for (let attempt = 0; attempt < 1000; attempt++) {
    const rnd = mulberry32((base + Math.imul(attempt, 0x9e3779b1)) >>> 0);
    const palette = shuffle(Array.from({ length: PALETTE_SIZE }, (_, i) => i), rnd).slice(0, cfg.colors);
    const pool: number[] = [];
    for (const c of palette) for (let i = 0; i < cfg.cap; i++) pool.push(c);
    shuffle(pool, rnd);

    const tubes: State = [];
    for (let t = 0; t < cfg.colors; t++) tubes.push(pool.slice(t * cfg.cap, (t + 1) * cfg.cap));
    for (let e = 0; e < cfg.empty; e++) tubes.push([]);

    if (tubes.some((t) => isTubeDone(t, cfg.cap))) continue;
    if (!solve(tubes, cfg.cap)) continue;

    const lvl: Level = { diff, level, cap: cfg.cap, tubes };
    cache.set(key, lvl);
    return { ...lvl, tubes: tubes.map((t) => t.slice()) };
  }
  throw new Error(`Could not generate a solvable level for ${key}`);
}
