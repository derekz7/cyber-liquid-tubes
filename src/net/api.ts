import type { DiffKey, Move } from '../core/types.ts';

export interface StartResult {
  runId: string;
}

export interface FinishResult {
  timeMs: number;
  moves: number;
  rank: number;
  bestMs: number;
  personalBest: boolean;
  players: number;
}

export interface LeaderRow {
  name: string;
  timeMs: number;
  moves: number;
  me: boolean;
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const msg = await res.json().then((j: { error?: string }) => j.error).catch(() => null);
    throw new Error(msg ?? `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export const api = {

  startRun: (playerId: string, name: string, diff: DiffKey, level: number) =>
    call<StartResult>('/api/runs', { playerId, name, diff, level }),

  finishRun: (runId: string, moves: Move[]) => call<FinishResult>(`/api/runs/${encodeURIComponent(runId)}/finish`, { moves }),

  leaderboard: (diff: DiffKey, level: number, playerId: string) =>
    call<{ rows: LeaderRow[] }>(
      `/api/leaderboard?diff=${diff}&level=${level}&playerId=${encodeURIComponent(playerId)}`,
    ),
};
