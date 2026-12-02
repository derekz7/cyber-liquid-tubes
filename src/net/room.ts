import type { ClientMsg, RoomView, ServerMsg } from './protocol.ts';

/**
 * WebSocket client for multiplayer rooms. Keeps an estimate of the server clock
 * (offset from the lowest-latency ping) so every device counts down to the same instant.
 */
export class RoomClient {
  room: RoomView | null = null;
  onRoom: (room: RoomView | null) => void = () => {};
  onError: (msg: string) => void = () => {};

  private ws: WebSocket | null = null;
  private opening: Promise<void> | null = null;
  private offset = 0;
  private bestRtt = Infinity;
  private rejoin: { playerId: string; name: string; code: string } | null = null;
  private retry = 0;

  /** Current time on the server's clock, in ms since epoch. */
  serverNow(): number {
    return Date.now() + this.offset;
  }

  private open(): Promise<void> {
    if (this.ws?.readyState === WebSocket.OPEN) return Promise.resolve();
    if (this.opening) return this.opening;
    this.opening = new Promise((resolve, reject) => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}/api/ws`);
      this.ws = ws;
      ws.onopen = () => {
        this.opening = null;
        this.retry = 0;
        this.syncClock();
        resolve();
      };
      ws.onerror = () => {
        this.opening = null;
        reject(new Error('Không kết nối được máy chủ'));
      };
      ws.onmessage = (e) => this.receive(JSON.parse(String(e.data)) as ServerMsg);
      ws.onclose = () => {
        this.opening = null;
        if (this.ws !== ws) return;
        this.ws = null;
        if (this.rejoin) this.reconnect();
      };
    });
    return this.opening;
  }

  private reconnect(): void {
    const delay = Math.min(5000, 500 * 2 ** this.retry++);
    setTimeout(() => {
      if (!this.rejoin) return;
      this.open()
        .then(() => this.rejoin && this.send({ t: 'join', ...this.rejoin }))
        .catch(() => this.reconnect());
    }, delay);
  }

  /** Several pings; the one with the smallest round trip gives the best offset. */
  private syncClock(): void {
    this.bestRtt = Infinity;
    for (let i = 0; i < 6; i++) setTimeout(() => this.send({ t: 'ping', c: performance.now() }), i * 150);
  }

  private receive(msg: ServerMsg): void {
    switch (msg.t) {
      case 'pong': {
        const now = performance.now();
        const rtt = now - msg.c;
        if (rtt < this.bestRtt) {
          this.bestRtt = rtt;
          this.offset = msg.s + rtt / 2 - Date.now();
        }
        break;
      }
      case 'room':
        this.room = msg.room;
        if (this.rejoin) this.rejoin.code = msg.room.code;
        this.onRoom(msg.room);
        break;
      case 'left':
        this.room = null;
        this.onRoom(null);
        break;
      case 'error':
        if (!this.room) this.rejoin = null; // a failed create/join must not keep retrying
        this.onError(msg.msg);
        break;
    }
  }

  send(msg: ClientMsg): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  async create(playerId: string, name: string, diff: RoomView['diff']): Promise<void> {
    await this.open();
    this.rejoin = { playerId, name, code: '' };
    this.send({ t: 'create', playerId, name, diff });
  }

  async join(playerId: string, name: string, code: string): Promise<void> {
    await this.open();
    this.rejoin = { playerId, name, code };
    this.send({ t: 'join', playerId, name, code });
  }

  leave(): void {
    this.rejoin = null;
    this.send({ t: 'leave' });
    this.room = null;
    this.onRoom(null);
  }
}
