/** WebSocket message shapes shared by client and server (`/api/ws`). */
import type { DiffKey, Move } from '../core/types.ts';

export interface RoomPlayerView {
  id: string;
  name: string;
  connected: boolean;
  /** Completed tubes. */
  done: number;
  moves: number;
  finishedMs: number | null;
  place: number | null;
}

export interface RoomView {
  code: string;
  hostId: string;
  diff: DiffKey;
  level: number;
  state: 'lobby' | 'countdown' | 'playing' | 'paused' | 'ended';
  /** Identifies the current match; a new id means a new puzzle. */
  matchId: string | null;
  /** Server clock (ms since epoch) at which elapsed time is 0. Shifted forward on resume so pauses don't count. */
  startAt: number | null;
  /** Server clock at which input unlocks (match start, or the end of a resume countdown). */
  goAt: number | null;
  /** Elapsed time to show while the clock is stopped (countdown, paused, ended); null while running. */
  frozenMs: number | null;
  /** Tubes to complete in this match. */
  total: number;
  players: RoomPlayerView[];
}

export type ClientMsg =
  | { t: 'ping'; c: number }
  | { t: 'create'; playerId: string; name: string; diff: DiffKey }
  | { t: 'join'; playerId: string; name: string; code: string }
  | { t: 'leave' }
  | { t: 'setDiff'; diff: DiffKey }
  | { t: 'start' }
  | { t: 'pause' }
  | { t: 'resume' }
  | { t: 'end' }
  | { t: 'progress'; done: number; moves: number }
  | { t: 'finish'; moves: Move[] };

export type ServerMsg =
  | { t: 'pong'; c: number; s: number }
  | { t: 'room'; room: RoomView }
  | { t: 'left' }
  | { t: 'error'; msg: string };
