import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { createRoomHub } from './rooms.ts';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.ts';
import { generateLevel } from '../src/core/generator.ts';
import { replay } from '../src/core/rules.ts';
import { isDiffKey, type Move } from '../src/core/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.DATA_DIR ?? path.join(root, 'data');
mkdirSync(dataDir, { recursive: true });
const db = openDb(path.join(dataDir, 'game.db'));

const MAX_LEVEL = 100000;
const MAX_MOVES = 3000;
/** Fastest believable time per move; anything quicker is rejected as scripted. */
const MIN_MS_PER_MOVE = 120;
const RUN_TTL_MS = 24 * 60 * 60 * 1000;

export function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // Strip control characters and collapse whitespace.
  const name = raw.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 16) return null;
  return name;
}

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' }, bodyLimit: 128 * 1024 });

app.post('/api/runs', async (req, reply) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const name = cleanName(body.name);
  const { playerId, diff, level } = body;
  if (!name) return reply.code(400).send({ error: 'Tên không hợp lệ (2–16 ký tự)' });
  if (typeof playerId !== 'string' || !/^[0-9a-f-]{36}$/i.test(playerId)) return reply.code(400).send({ error: 'playerId' });
  if (!isDiffKey(diff) || !Number.isInteger(level) || (level as number) < 1 || (level as number) > MAX_LEVEL) {
    return reply.code(400).send({ error: 'Level không hợp lệ' });
  }
  const runId = randomUUID();
  db.startRun(runId, playerId, name, diff, level as number, Date.now());
  return { runId };
});

app.post<{ Params: { id: string } }>('/api/runs/:id/finish', async (req, reply) => {
  const now = Date.now();
  const run = db.getRun(req.params.id);
  if (!run) return reply.code(404).send({ error: 'Không tìm thấy lượt chơi' });
  if (run.status !== 'pending') return reply.code(409).send({ error: 'Lượt chơi đã kết thúc' });

  const moves = ((req.body ?? {}) as { moves?: unknown }).moves;
  if (!Array.isArray(moves) || moves.length === 0 || moves.length > MAX_MOVES) {
    return reply.code(400).send({ error: 'Danh sách nước đi không hợp lệ' });
  }
  if (!isDiffKey(run.diff)) return reply.code(500).send({ error: 'run' });

  const lvl = generateLevel(run.diff, run.level);
  if (!replay(lvl.tubes, moves as Move[], lvl.cap)) {
    db.markRun(run.id, 'rejected', null, moves.length, now);
    return reply.code(422).send({ error: 'Lời giải không hợp lệ' });
  }
  const timeMs = now - run.started_at;
  if (timeMs < moves.length * MIN_MS_PER_MOVE) {
    db.markRun(run.id, 'rejected', timeMs, moves.length, now);
    return reply.code(422).send({ error: 'Thời gian không hợp lệ' });
  }

  const prevBest = db.bestFor(run.player_id, run.diff, run.level);
  db.markRun(run.id, 'done', timeMs, moves.length, now);
  const bestMs = Math.min(timeMs, prevBest ?? Infinity);
  return {
    timeMs,
    moves: moves.length,
    bestMs,
    personalBest: prevBest === null || timeMs < prevBest,
    rank: db.rankOf(run.diff, run.level, bestMs),
    players: db.playerCount(run.diff, run.level),
  };
});

app.get('/api/leaderboard', async (req, reply) => {
  const q = req.query as Record<string, string | undefined>;
  const level = Number(q.level);
  if (!isDiffKey(q.diff) || !Number.isInteger(level) || level < 1) return reply.code(400).send({ error: 'query' });
  const limit = Math.min(50, Math.max(1, Number(q.limit) || 20));
  const rows = db.leaderboard(q.diff, level, limit).map((r) => ({
    name: r.name,
    timeMs: r.time_ms,
    moves: r.moves,
    me: !!q.playerId && r.player_id === q.playerId,
  }));
  return { rows };
});

const hub = createRoomHub(db, cleanName);
await app.register(fastifyWebsocket, { options: { maxPayload: 256 * 1024 } });
app.get('/api/ws', { websocket: true }, (socket) => hub.handle(socket));

app.get('/api/health', async () => ({ ok: true, rooms: hub.roomCount() }));

const dist = path.join(root, 'dist');
if (existsSync(dist)) {
  await app.register(fastifyStatic, {
    root: dist,
    cacheControl: false,
    setHeaders(res, filePath) {
      // Hashed build assets never change; the HTML entry must always be revalidated,
      // otherwise browsers keep running an old build after a deploy.
      const hashed = /[\\/]assets[\\/]/.test(filePath);
      res.header('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });
}

setInterval(() => db.purgeStale(Date.now() - RUN_TTL_MS), 60 * 60 * 1000).unref();

const port = Number(process.env.PORT) || 3000;
await app.listen({ port, host: process.env.HOST ?? '0.0.0.0' });
