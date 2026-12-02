export type Tube = number[];
export type State = Tube[];
/** A pour from tube `[0]` into tube `[1]`. */
export type Move = [number, number];

export type DiffKey = 'easy' | 'medium' | 'hard';

export interface DiffConfig {
  key: DiffKey;
  label: string;
  colors: number;
  empty: number;
  cap: number;
}

/** Number of distinct liquid colors the palette offers. */
export const PALETTE_SIZE = 10;

export const DIFFS: Record<DiffKey, DiffConfig> = {
  easy: { key: 'easy', label: 'Dễ', colors: 4, empty: 2, cap: 4 },
  medium: { key: 'medium', label: 'Trung bình', colors: 7, empty: 2, cap: 4 },
  hard: { key: 'hard', label: 'Khó', colors: 10, empty: 2, cap: 4 },
};

export const DIFF_KEYS: DiffKey[] = ['easy', 'medium', 'hard'];

export function isDiffKey(x: unknown): x is DiffKey {
  return typeof x === 'string' && (DIFF_KEYS as string[]).includes(x);
}
