import { describe, expect, it } from 'vitest';
import { generateLevel } from './generator.ts';
import { applyPour, canPour, isSolved, replay } from './rules.ts';
import { solve } from './solver.ts';
import { DIFF_KEYS, DIFFS } from './types.ts';

describe('rules', () => {
  it('pours the whole top run when there is room', () => {
    const s = [[0, 1, 1], [1], []];
    expect(canPour(s, 0, 1, 4)).toBe(true);
    expect(applyPour(s, 0, 1, 4)).toBe(2);
    expect(s).toEqual([[0], [1, 1, 1], []]);
  });

  it('pours only what fits', () => {
    const s = [[1, 1, 1], [0, 0, 1], []];
    expect(applyPour(s, 0, 1, 4)).toBe(1);
    expect(s[0]).toEqual([1, 1]);
  });

  it('rejects mismatched colors, full targets and self pours', () => {
    const s = [[0, 1], [0, 0], [2, 2, 2, 2]];
    expect(canPour(s, 0, 1, 4)).toBe(false);
    expect(canPour(s, 1, 2, 4)).toBe(false);
    expect(canPour(s, 0, 0, 4)).toBe(false);
  });

  it('detects the solved state', () => {
    expect(isSolved([[1, 1, 1, 1], [], [0, 0, 0, 0]], 4)).toBe(true);
    expect(isSolved([[1, 1, 1], [1], [0, 0, 0, 0]], 4)).toBe(false);
  });
});

describe('generator', () => {
  for (const diff of DIFF_KEYS) {
    it(`builds deterministic, solvable ${diff} levels`, () => {
      const cfg = DIFFS[diff];
      for (let level = 1; level <= 5; level++) {
        const a = generateLevel(diff, level);
        const b = generateLevel(diff, level);
        expect(a.tubes).toEqual(b.tubes);
        expect(a.tubes.length).toBe(cfg.colors + cfg.empty);
        const sol = solve(a.tubes, a.cap);
        expect(sol).not.toBeNull();
        expect(replay(a.tubes, sol!, a.cap)).toBe(true);
      }
    });
  }

  it('gives different puzzles for different levels', () => {
    expect(generateLevel('medium', 1).tubes).not.toEqual(generateLevel('medium', 2).tubes);
  });
});

describe('replay', () => {
  it('rejects illegal or incomplete move lists', () => {
    const lvl = generateLevel('easy', 1);
    const sol = solve(lvl.tubes, lvl.cap)!;
    expect(replay(lvl.tubes, sol.slice(0, -1), lvl.cap)).toBe(false);
    expect(replay(lvl.tubes, [[0, 0]], lvl.cap)).toBe(false);
    expect(replay(lvl.tubes, [[99, 1]], lvl.cap)).toBe(false);
  });
});
