import { DatabaseSync } from 'node:sqlite';

export interface RunRow {
  id: string;
  player_id: string;
  name: string;
  diff: string;
  level: number;
  started_at: number;
  status: 'pending' | 'done' | 'rejected';
}

export interface LeaderDbRow {
  player_id: string;
  name: string;
  time_ms: number;
  moves: number;
}

export function openDb(file: string) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS runs (
      id          TEXT PRIMARY KEY,
      player_id   TEXT NOT NULL,
      name        TEXT NOT NULL,
      diff        TEXT NOT NULL,
      level       INTEGER NOT NULL,
      started_at  INTEGER NOT NULL,
      finished_at INTEGER,
      time_ms     INTEGER,
      moves       INTEGER,
      status      TEXT NOT NULL DEFAULT 'pending'
    );
    CREATE INDEX IF NOT EXISTS runs_board ON runs (diff, level, status, time_ms);
    CREATE INDEX IF NOT EXISTS runs_player ON runs (player_id, diff, level, status);
    CREATE TABLE IF NOT EXISTS match_results (
      match_id   TEXT NOT NULL,
      code       TEXT NOT NULL,
      diff       TEXT NOT NULL,
      level      INTEGER NOT NULL,
      player_id  TEXT NOT NULL,
      name       TEXT NOT NULL,
      place      INTEGER NOT NULL,
      time_ms    INTEGER NOT NULL,
      players    INTEGER NOT NULL,
      at         INTEGER NOT NULL,
      PRIMARY KEY (match_id, player_id)
    );
    CREATE INDEX IF NOT EXISTS match_winners ON match_results (place, player_id);
  `);

  const qResult = db.prepare(
    'INSERT OR IGNORE INTO match_results (match_id, code, diff, level, player_id, name, place, time_ms, players, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );

  const qStart = db.prepare(
    'INSERT INTO runs (id, player_id, name, diff, level, started_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const qGet = db.prepare('SELECT id, player_id, name, diff, level, started_at, status FROM runs WHERE id = ?');
  const qMark = db.prepare('UPDATE runs SET status = ?, time_ms = ?, moves = ?, finished_at = ? WHERE id = ?');
  const qBest = db.prepare(
    "SELECT MIN(time_ms) AS best FROM runs WHERE player_id = ? AND diff = ? AND level = ? AND status = 'done'",
  );
  // One row per player: their best run (ties broken by who got there first).
  const bestPerPlayer = `
    SELECT player_id, name, time_ms, moves, finished_at FROM (
      SELECT player_id, name, time_ms, moves, finished_at,
             ROW_NUMBER() OVER (PARTITION BY player_id ORDER BY time_ms, finished_at) AS rn
      FROM runs WHERE diff = ? AND level = ? AND status = 'done'
    ) WHERE rn = 1`;
  const qBoard = db.prepare(`${bestPerPlayer} ORDER BY time_ms, finished_at LIMIT ?`);
  const qRank = db.prepare(`SELECT COUNT(*) AS c FROM (${bestPerPlayer}) WHERE time_ms < ?`);
  const qPlayers = db.prepare(
    "SELECT COUNT(DISTINCT player_id) AS c FROM runs WHERE diff = ? AND level = ? AND status = 'done'",
  );
  const qPurge = db.prepare("DELETE FROM runs WHERE status != 'done' AND started_at < ?");

  return {
    startRun(id: string, playerId: string, name: string, diff: string, level: number, at: number): void {
      qStart.run(id, playerId, name, diff, level, at);
    },
    getRun(id: string): RunRow | undefined {
      return qGet.get(id) as RunRow | undefined;
    },
    markRun(id: string, status: RunRow['status'], timeMs: number | null, moves: number, at: number): void {
      qMark.run(status, timeMs, moves, at, id);
    },
    bestFor(playerId: string, diff: string, level: number): number | null {
      const r = qBest.get(playerId, diff, level) as { best: number | null } | undefined;
      return r?.best ?? null;
    },
    leaderboard(diff: string, level: number, limit: number): LeaderDbRow[] {
      return qBoard.all(diff, level, limit) as unknown as LeaderDbRow[];
    },
    rankOf(diff: string, level: number, timeMs: number): number {
      const r = qRank.get(diff, level, timeMs) as { c: number };
      return r.c + 1;
    },
    playerCount(diff: string, level: number): number {
      return (qPlayers.get(diff, level) as { c: number }).c;
    },
    purgeStale(before: number): void {
      qPurge.run(before);
    },
    recordResult(r: {
      matchId: string;
      code: string;
      diff: string;
      level: number;
      playerId: string;
      name: string;
      place: number;
      timeMs: number;
      players: number;
    }): void {
      qResult.run(r.matchId, r.code, r.diff, r.level, r.playerId, r.name, r.place, r.timeMs, r.players, Date.now());
    },
  };
}
