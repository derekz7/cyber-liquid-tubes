import { randomInt, randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import { generateLevel } from '../src/core/generator.ts';
import { replay } from '../src/core/rules.ts';
import { DIFFS, isDiffKey, type DiffKey, type Move } from '../src/core/types.ts';
import type { RoomPlayerView, RoomView, ServerMsg } from '../src/net/protocol.ts';

/** What the hub needs from storage. */
export interface MatchStore {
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
  }): void;
}

interface Player {
  id: string;
  name: string;
  ws: WebSocket | null;
  done: number;
  moves: number;
  finishedMs: number | null;
  place: number | null;
}

interface Room {
  code: string;
  hostId: string;
  diff: DiffKey;
  level: number;
  state: RoomView['state'];
  startAt: number | null;
  goAt: number | null;
  frozenMs: number | null;
  matchId: string | null;
  finished: number;
  players: Map<string, Player>;
  timers: NodeJS.Timeout[];
}

const MAX_PLAYERS = 8;
const COUNTDOWN_MS = 3500;
const RESUME_MS = 3000;
const MIN_MS_PER_MOVE = 120;
/** A room whose players have all dropped is kept this long so they can reconnect. */
const EMPTY_ROOM_TTL_MS = 60_000;

interface Conn {
  ws: WebSocket;
  playerId: string | null;
  code: string | null;
}

export function createRoomHub(store: MatchStore, cleanName: (raw: unknown) => string | null) {
  const rooms = new Map<string, Room>();

  const send = (ws: WebSocket | null, msg: ServerMsg) => {
    if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };

  const view = (room: Room): RoomView => ({
    code: room.code,
    hostId: room.hostId,
    diff: room.diff,
    level: room.level,
    state: room.state,
    matchId: room.matchId,
    startAt: room.startAt,
    goAt: room.goAt,
    frozenMs: room.frozenMs,
    total: DIFFS[room.diff].colors,
    players: [...room.players.values()].map(
      (p): RoomPlayerView => ({
        id: p.id,
        name: p.name,
        connected: !!p.ws,
        done: p.done,
        moves: p.moves,
        finishedMs: p.finishedMs,
        place: p.place,
      }),
    ),
  });

  const broadcast = (room: Room) => {
    const msg: ServerMsg = { t: 'room', room: view(room) };
    for (const p of room.players.values()) send(p.ws, msg);
  };

  const newCode = (): string => {
    for (;;) {
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      if (!rooms.has(code)) return code;
    }
  };

  const clearTimers = (room: Room) => {
    room.timers.forEach(clearTimeout);
    room.timers = [];
  };

  const connected = (room: Room) => [...room.players.values()].filter((p) => p.ws);

  /** Hands the host role on if needed and drops the room once nobody is left. */
  const tidy = (room: Room) => {
    if (room.players.size === 0) {
      clearTimers(room);
      rooms.delete(room.code);
      return;
    }
    const host = room.players.get(room.hostId);
    if (!host || !host.ws) {
      const next = connected(room)[0];
      if (next) room.hostId = next.id;
    }
    if (connected(room).length === 0) {
      room.timers.push(
        setTimeout(() => {
          if (connected(room).length === 0) {
            clearTimers(room);
            rooms.delete(room.code);
          }
        }, EMPTY_ROOM_TTL_MS),
      );
    }
    maybeEnd(room);
    broadcast(room);
  };

  const hostRoom = (conn: Conn): Room | undefined => {
    const room = conn.code ? rooms.get(conn.code) : undefined;
    return room && room.hostId === conn.playerId ? room : undefined;
  };

  const dropDisconnected = (room: Room) => {
    for (const [id, p] of room.players) if (!p.ws) room.players.delete(id);
  };

  /** Switches a counting-down room to playing once the countdown ends. */
  const goLiveAt = (room: Room, delayMs: number) => {
    room.timers.push(
      setTimeout(() => {
        if (room.state !== 'countdown') return;
        room.state = 'playing';
        room.frozenMs = null;
        broadcast(room);
      }, delayMs),
    );
  };

  /** A match ends once every connected player has finished. */
  const maybeEnd = (room: Room) => {
    if (room.state !== 'playing') return;
    const live = connected(room);
    if (live.length > 0 && live.every((p) => p.finishedMs !== null)) {
      room.state = 'ended';
      room.frozenMs = null;
    }
  };

  const leave = (conn: Conn) => {
    const room = conn.code ? rooms.get(conn.code) : undefined;
    if (room && conn.playerId) {
      room.players.delete(conn.playerId);
      tidy(room);
    }
    conn.code = null;
  };

  const handlers: Record<string, (conn: Conn, msg: Record<string, unknown>) => void> = {
    ping(conn, msg) {
      send(conn.ws, { t: 'pong', c: Number(msg.c) || 0, s: Date.now() });
    },

    create(conn, msg) {
      const name = cleanName(msg.name);
      const diff = isDiffKey(msg.diff) ? msg.diff : 'easy';
      if (!name || typeof msg.playerId !== 'string') return send(conn.ws, { t: 'error', msg: 'Tên không hợp lệ' });
      leave(conn);
      const code = newCode();
      const room: Room = {
        code,
        hostId: msg.playerId,
        diff,
        level: 0,
        state: 'lobby',
        startAt: null,
        goAt: null,
        frozenMs: null,
        matchId: null,
        finished: 0,
        players: new Map(),
        timers: [],
      };
      room.players.set(msg.playerId, { id: msg.playerId, name, ws: conn.ws, done: 0, moves: 0, finishedMs: null, place: null });
      rooms.set(code, room);
      conn.playerId = msg.playerId;
      conn.code = code;
      broadcast(room);
    },

    join(conn, msg) {
      const name = cleanName(msg.name);
      const code = typeof msg.code === 'string' ? msg.code.trim() : '';
      const room = rooms.get(code);
      if (!name || typeof msg.playerId !== 'string') return send(conn.ws, { t: 'error', msg: 'Tên không hợp lệ' });
      if (!room) return send(conn.ws, { t: 'error', msg: `Không có phòng ${code || 'này'}. Kiểm tra lại mã.` });
      const existing = room.players.get(msg.playerId);
      if (existing) {
        // Reconnect: keep progress, swap the socket.
        if (existing.ws && existing.ws !== conn.ws) existing.ws.close(4000, 'replaced');
        existing.ws = conn.ws;
        existing.name = name;
      } else {
        if (room.state !== 'lobby' && room.state !== 'ended') return send(conn.ws, { t: 'error', msg: 'Phòng đang chơi, chờ ván sau nhé.' });
        if (room.players.size >= MAX_PLAYERS) return send(conn.ws, { t: 'error', msg: 'Phòng đã đủ 8 người.' });
        room.players.set(msg.playerId, { id: msg.playerId, name, ws: conn.ws, done: 0, moves: 0, finishedMs: null, place: null });
      }
      if (conn.code && conn.code !== code) leave(conn);
      conn.playerId = msg.playerId;
      conn.code = code;
      tidy(room);
    },

    leave(conn) {
      leave(conn);
      send(conn.ws, { t: 'left' });
    },

    setDiff(conn, msg) {
      const room = conn.code ? rooms.get(conn.code) : undefined;
      if (!room || room.hostId !== conn.playerId || !isDiffKey(msg.diff)) return;
      if (room.state === 'countdown' || room.state === 'playing') return;
      room.diff = msg.diff;
      broadcast(room);
    },

    start(conn) {
      const room = conn.code ? rooms.get(conn.code) : undefined;
      if (!room || room.hostId !== conn.playerId) return;
      if (room.state === 'countdown') return;
      const hasWinner = [...room.players.values()].some((p) => p.place === 1);
      if (room.state === 'playing' && !hasWinner) return;
      if (connected(room).length < 2) return send(conn.ws, { t: 'error', msg: 'Cần ít nhất 2 người để bắt đầu.' });

      clearTimers(room);
      // Room levels use a separate, random seed range so nobody can practise them in solo mode.
      room.level = 100_000 + randomInt(0, 900_000);
      generateLevel(room.diff, room.level); // warm the cache before the clock starts
      room.matchId = randomUUID();
      room.finished = 0;
      room.state = 'countdown';
      room.startAt = room.goAt = Date.now() + COUNTDOWN_MS;
      room.frozenMs = 0;
      dropDisconnected(room);
      for (const p of room.players.values()) Object.assign(p, { done: 0, moves: 0, finishedMs: null, place: null });
      goLiveAt(room, COUNTDOWN_MS);
      broadcast(room);
    },

    pause(conn) {
      const room = hostRoom(conn);
      if (!room || room.state !== 'playing' || room.startAt === null) return;
      clearTimers(room);
      room.frozenMs = Date.now() - room.startAt;
      room.state = 'paused';
      broadcast(room);
    },

    resume(conn) {
      const room = hostRoom(conn);
      if (!room || room.state !== 'paused' || room.frozenMs === null) return;
      // Shift the start so the paused span is not counted, after a short countdown.
      room.goAt = Date.now() + RESUME_MS;
      room.startAt = room.goAt - room.frozenMs;
      room.state = 'countdown';
      goLiveAt(room, RESUME_MS);
      broadcast(room);
    },

    end(conn) {
      const room = hostRoom(conn);
      if (!room || !['countdown', 'playing', 'paused'].includes(room.state)) return;
      clearTimers(room);
      if (room.state === 'playing' && room.startAt !== null) room.frozenMs = Date.now() - room.startAt;
      room.state = 'ended';
      // Seats of players who dropped out are freed so new players can join.
      dropDisconnected(room);
      tidy(room);
    },

    progress(conn, msg) {
      const room = conn.code ? rooms.get(conn.code) : undefined;
      const p = room && conn.playerId ? room.players.get(conn.playerId) : undefined;
      if (!room || !p || room.state !== 'playing' || p.finishedMs !== null) return;
      p.done = Math.max(0, Math.min(DIFFS[room.diff].colors, Number(msg.done) || 0));
      p.moves = Math.max(0, Number(msg.moves) || 0);
      broadcast(room);
    },

    finish(conn, msg) {
      const room = conn.code ? rooms.get(conn.code) : undefined;
      const p = room && conn.playerId ? room.players.get(conn.playerId) : undefined;
      if (!room || !p || room.startAt === null || p.finishedMs !== null) return;
      // A last pour can land just after the host pauses; the stopped clock is then the fair time.
      const stopped = room.state === 'paused' || (room.state === 'countdown' && (room.frozenMs ?? 0) > 0);
      if (room.state !== 'playing' && !stopped) return;
      const moves = msg.moves;
      const timeMs = stopped ? room.frozenMs! : Date.now() - room.startAt;
      const lvl = generateLevel(room.diff, room.level);
      if (!Array.isArray(moves) || moves.length > 3000 || !replay(lvl.tubes, moves as Move[], lvl.cap)) {
        return send(conn.ws, { t: 'error', msg: 'Máy chủ không xác nhận được lời giải.' });
      }
      if (timeMs < moves.length * MIN_MS_PER_MOVE) return send(conn.ws, { t: 'error', msg: 'Thời gian không hợp lệ.' });

      p.finishedMs = timeMs;
      p.moves = moves.length;
      p.done = DIFFS[room.diff].colors;
      p.place = ++room.finished;
      store.recordResult({
        matchId: room.matchId!,
        code: room.code,
        diff: room.diff,
        level: room.level,
        playerId: p.id,
        name: p.name,
        place: p.place,
        timeMs,
        players: room.players.size,
      });
      maybeEnd(room);
      broadcast(room);
    },
  };

  return {
    handle(ws: WebSocket): void {
      const conn: Conn = { ws, playerId: null, code: null };
      ws.on('message', (raw) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(raw));
        } catch {
          return;
        }
        const fn = typeof msg.t === 'string' ? handlers[msg.t] : undefined;
        if (fn) fn(conn, msg);
      });
      ws.on('close', () => {
        const room = conn.code ? rooms.get(conn.code) : undefined;
        const p = room && conn.playerId ? room.players.get(conn.playerId) : undefined;
        if (!room || !p || p.ws !== ws) return;
        // In the lobby a dropped player simply leaves; mid-match they keep their seat to reconnect.
        if (room.state === 'lobby' || room.state === 'ended') room.players.delete(p.id);
        else p.ws = null;
        tidy(room);
      });
    },
    roomCount: () => rooms.size,
  };
}
