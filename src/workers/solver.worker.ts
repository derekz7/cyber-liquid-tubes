import { solve } from '../core/solver.ts';
import type { Move, State } from '../core/types.ts';

interface Req {
  id: number;
  state: State;
  cap: number;
}

self.onmessage = (e: MessageEvent<Req>) => {
  const { id, state, cap } = e.data;
  const path: Move[] | null = solve(state, cap, 400000);
  self.postMessage({ id, move: path && path.length > 0 ? path[0] : null, solvable: !!path });
};
