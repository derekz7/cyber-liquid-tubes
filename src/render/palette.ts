/** Neon liquid colors, indexed by the color ids used in the game state. */
export const PALETTE: number[] = [
  0xff2d55, // red
  0xff8a1f, // orange
  0xffe23d, // yellow
  0x8dff2e, // lime
  0x00c97f, // green
  0x22e4ff, // cyan
  0x3d6bff, // blue
  0xa142ff, // purple
  0xff4fd8, // pink
  0xeef3ff, // white
];

export const NEON_CYAN = 0x2ee6ff;
export const NEON_MAGENTA = 0xff3df2;

export function cssColor(c: number): string {
  return `#${c.toString(16).padStart(6, '0')}`;
}
