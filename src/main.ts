import './style.css';
import { sfx } from './audio/sfx.ts';
import { generateLevel } from './core/generator.ts';
import { applyPour, cloneState, isSolved, isTubeDone, pourAmount, undoPour } from './core/rules.ts';
import { DIFFS, isDiffKey, type DiffKey, type Move, type State } from './core/types.ts';
import { api, type FinishResult, type LeaderRow } from './net/api.ts';
import type { RoomView } from './net/protocol.ts';
import { RoomClient } from './net/room.ts';
import { cssColor, PALETTE } from './render/palette.ts';
import { Scene } from './render/Scene.ts';
import SolverWorker from './workers/solver.worker.ts?worker';

// ---------------------------------------------------------------- DOM helpers
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const el = {
  board: $('board'),
  playerName: $('playerName'),
  btnPlayer: $<HTMLButtonElement>('btnPlayer'),
  diffs: $('diffs'),
  level: $('level'),
  diffName: $('diffName'),
  pb: $('pb'),
  chips: $('chips'),
  btnPrev: $<HTMLButtonElement>('btnPrev'),
  btnNext: $<HTMLButtonElement>('btnNext'),
  timer: $('timer'),
  moves: $('moves'),
  progress: $('progress'),
  leader: $('leader'),
  leaderSub: $('leaderSub'),
  leaderList: $<HTMLOListElement>('leaderList'),
  leaderFoot: $('leaderFoot'),
  btnLeader: $<HTMLButtonElement>('btnLeader'),
  btnLeaderClose: $<HTMLButtonElement>('btnLeaderClose'),
  btnUndo: $<HTMLButtonElement>('btnUndo'),
  btnRestart: $<HTMLButtonElement>('btnRestart'),
  btnHint: $<HTMLButtonElement>('btnHint'),
  btnSound: $<HTMLButtonElement>('btnSound'),
  toast: $('toast'),
  nameModal: $('nameModal'),
  nameForm: $<HTMLFormElement>('nameForm'),
  nameInput: $<HTMLInputElement>('nameInput'),
  nameErr: $('nameErr'),
  winModal: $('winModal'),
  winTime: $('winTime'),
  winMoves: $('winMoves'),
  winRank: $('winRank'),
  winNote: $('winNote'),
  btnReplay: $<HTMLButtonElement>('btnReplay'),
  btnNextLevel: $<HTMLButtonElement>('btnNextLevel'),
  // multiplayer
  btnRoom: $<HTMLButtonElement>('btnRoom'),
  roomModal: $('roomModal'),
  btnCreateRoom: $<HTMLButtonElement>('btnCreateRoom'),
  joinForm: $<HTMLFormElement>('joinForm'),
  codeInput: $<HTMLInputElement>('codeInput'),
  roomErr: $('roomErr'),
  btnRoomCancel: $<HTMLButtonElement>('btnRoomCancel'),
  roomBox: $('roomBox'),
  roomCode: $<HTMLButtonElement>('roomCode'),
  roomStatus: $('roomStatus'),
  roomPlayers: $<HTMLOListElement>('roomPlayers'),
  btnRoundOpen: $<HTMLButtonElement>('btnRoundOpen'),
  roundModal: $('roundModal'),
  roundPill: $('roundPill'),
  roundSub: $('roundSub'),
  podium: $('podium'),
  roundList: $<HTMLOListElement>('roundList'),
  btnRoundClose: $<HTMLButtonElement>('btnRoundClose'),
  btnRoundNext: $<HTMLButtonElement>('btnRoundNext'),
  gate: $('gate'),
  gateTitle: $('gateTitle'),
  gateSub: $('gateSub'),
  btnGate: $<HTMLButtonElement>('btnGate'),
  hostActions: $('hostActions'),
  btnPause: $<HTMLButtonElement>('btnPause'),
  btnEnd: $<HTMLButtonElement>('btnEnd'),
  btnLeaveRoom: $<HTMLButtonElement>('btnLeaveRoom'),
  countdown: $('countdown'),
};

export function formatTime(ms: number): string {
  const t = Math.max(0, ms);
  const m = Math.floor(t / 60000);
  const s = Math.floor((t % 60000) / 1000);
  const d = Math.floor((t % 1000) / 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${d}`;
}

let toastTimer = 0;
function toast(msg: string): void {
  el.toast.textContent = msg;
  el.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.toast.classList.remove('show'), 2600);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

// ---------------------------------------------------------------- persistence
const store = {
  get playerId(): string {
    let id = localStorage.getItem('clt.playerId');
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem('clt.playerId', id);
    }
    return id;
  },
  get name(): string {
    return localStorage.getItem('clt.name') ?? '';
  },
  set name(v: string) {
    localStorage.setItem('clt.name', v);
  },
  get diff(): DiffKey {
    const d = localStorage.getItem('clt.diff');
    return isDiffKey(d) ? d : 'easy';
  },
  set diff(v: DiffKey) {
    localStorage.setItem('clt.diff', v);
  },
  unlocked(d: DiffKey): number {
    return Math.max(1, Number(localStorage.getItem(`clt.unlocked.${d}`)) || 1);
  },
  unlock(d: DiffKey, level: number): void {
    if (level > this.unlocked(d)) localStorage.setItem(`clt.unlocked.${d}`, String(level));
  },
};

// ---------------------------------------------------------------- game state
interface HistoryEntry {
  a: number;
  b: number;
  n: number;
}

const game = {
  mode: 'solo' as 'solo' | 'room',
  diff: store.diff,
  level: store.unlocked(store.diff),
  cap: 4,
  initial: [] as State,
  state: [] as State,
  moves: [] as Move[],
  history: [] as HistoryEntry[],
  selected: null as number | null,
  won: false,
  /** Input blocked: waiting in a room lobby or counting down. */
  locked: false,
  /** Solo level loaded but not started yet (start gate showing, clock at zero). */
  pending: false,
  startedAt: 0,
  endedAt: 0,
  run: null as Promise<string | null> | null,
  /** Room match currently on the board. */
  matchId: null as string | null,
  /** performance.now() time at which input unlocks in a room match. */
  goAt: 0,
  /** Elapsed time shown while a room match clock is stopped (countdown, paused, ended). */
  frozenMs: null as number | null,
  /** Bumped on every board (re)load so stale async results can be ignored. */
  token: 0,
};

const scene = new Scene();
const solver = new SolverWorker();
const room = new RoomClient();
let hintReq = 0;

// ---------------------------------------------------------------- level flow
/** Puts a fresh puzzle on the board; shared by solo levels and room matches. */
function loadBoard(diff: DiffKey, level: number): void {
  const lvl = generateLevel(diff, level);
  game.diff = diff;
  game.level = level;
  game.cap = lvl.cap;
  game.initial = lvl.tubes;
  game.state = cloneState(lvl.tubes);
  game.moves = [];
  game.history = [];
  game.selected = null;
  game.won = false;
  game.locked = false;
  game.pending = false;
  game.startedAt = performance.now();
  game.endedAt = 0;
  game.token++;
  hintReq++;
  scene.setState(game.state, game.cap);
  el.winModal.hidden = true;
  updateHud();
}

/**
 * Loads a solo level. Unless `autoStart`, the board waits behind the start gate (blurred, so the
 * puzzle can't be studied off the clock) until the player presses "Bắt đầu chơi".
 */
function loadLevel(diff: DiffKey, level: number, autoStart = false): void {
  game.mode = 'solo';
  game.matchId = null;
  store.diff = diff;
  loadBoard(diff, level);
  if (autoStart) startSolo();
  else {
    game.pending = true;
    game.locked = true;
    // Empty tubes until start: the puzzle must not be readable before the clock runs.
    scene.setState(
      game.state.map(() => []),
      game.cap,
    );
    updateHud();
  }
  void refreshLeaderboard();
}

function startSolo(): void {
  game.pending = false;
  game.locked = false;
  scene.setState(game.state, game.cap);
  game.startedAt = performance.now();
  startRun();
  updateHud();
}

function startRun(): void {
  const token = game.token;
  game.run = api
    .startRun(store.playerId, store.name, game.diff, game.level)
    .then((r) => (token === game.token ? r.runId : null))
    .catch(() => null);
}

function doneCount(): number {
  return game.state.filter((t) => isTubeDone(t, game.cap)).length;
}

function updateHud(): void {
  const inRoom = game.mode === 'room';
  el.level.textContent = String(game.level);
  el.moves.textContent = String(game.moves.length);
  el.progress.textContent = `${doneCount()}/${DIFFS[game.diff].colors}`;
  el.btnPrev.disabled = game.level <= 1;
  el.btnNext.disabled = game.level >= store.unlocked(game.diff);
  el.btnUndo.disabled = game.history.length === 0 || game.won || game.locked;
  el.btnRestart.disabled = game.won && inRoom;
  el.btnHint.disabled = game.won || inRoom || game.pending;
  el.btnHint.title = inRoom ? 'Không dùng gợi ý khi đấu phòng' : 'Gợi ý (H)';
  const roomDiff = room.room?.diff;
  const isHost = room.room?.hostId === store.playerId;
  const roomBusy = room.room?.state === 'countdown' || room.room?.state === 'playing';
  for (const b of el.diffs.querySelectorAll<HTMLButtonElement>('.diff')) {
    b.classList.toggle('active', b.dataset.diff === (room.room ? roomDiff : game.diff));
    b.disabled = !!room.room && (!isHost || roomBusy);
    b.title = room.room && !isHost ? 'Chỉ chủ phòng đổi được độ khó' : '';
  }
  renderGate();
  el.diffName.textContent = DIFFS[game.diff].label;
  renderChips();
  renderLeaderHead();
}

/**
 * Start gate over the board. Solo: shown until the player starts the level. Room: shown in the
 * lobby and after a match; only the host gets the start button, everyone else waits.
 */
function renderGate(): void {
  const r = room.room;
  let show = false;
  let title = '';
  let sub = '';
  let btn: string | null = null;
  let disabled = false;

  if (game.mode === 'solo') {
    show = game.pending;
    title = `${DIFFS[game.diff].label}, level ${game.level}`;
    sub = 'Màn chơi sẽ hiện ra và đồng hồ bắt đầu chạy khi bạn bấm nút.';
    btn = 'Bắt đầu chơi';
  } else if (r) {
    const isHost = r.hostId === store.playerId;
    const me = r.players.find((p) => p.id === store.playerId);
    const ready = r.players.filter((p) => p.connected).length;
    if (r.state === 'lobby' || r.state === 'ended') {
      show = true;
      title = r.state === 'ended' ? 'Ván đấu kết thúc' : `Phòng ${r.code}`;
      if (isHost) {
        btn = r.state === 'ended' ? 'Ván mới' : 'Bắt đầu';
        disabled = ready < 2;
        sub = ready < 2 ? 'Cần ít nhất 2 người. Gửi mã phòng cho bạn bè.' : `${ready} người đã vào phòng. Bấm khi mọi người sẵn sàng.`;
      } else {
        sub = r.state === 'ended' ? 'Chờ chủ phòng mở ván mới.' : 'Đang chờ chủ phòng bắt đầu.';
      }
    } else if (r.state === 'playing' && isHost && me?.place) {
      show = true;
      title = 'Bạn đã về đích';
      sub = 'Chờ mọi người về đích, hoặc mở ván mới ngay.';
      btn = 'Ván mới';
    }
  }

  el.gate.hidden = !show;
  el.gateTitle.textContent = title;
  el.gateSub.textContent = sub;
  el.btnGate.hidden = !btn;
  el.btnGate.textContent = btn ?? '';
  el.btnGate.disabled = disabled;
}

/** One chip per color in the level; filled once that color sits in a completed tube. */
function renderChips(): void {
  const colors = game.pending ? [] : [...new Set(game.state.flat())].sort((a, b) => a - b);
  const done = new Set(game.state.filter((t) => isTubeDone(t, game.cap)).map((t) => t[0]));
  el.chips.innerHTML = colors
    .map((c) => `<span class="chip${done.has(c) ? ' on' : ''}" style="--c:${cssColor(PALETTE[c])}"></span>`)
    .join('');
}

let lastCount = '';
function tickTimer(): void {
  const now = performance.now();
  const r = game.mode === 'room' && game.matchId !== null ? room.room : null;
  let shown = game.pending ? 0 : (game.won ? game.endedAt : now) - game.startedAt;
  if (r && !game.won && game.frozenMs !== null) shown = game.frozenMs;
  el.timer.textContent = formatTime(shown);

  // Overlay for room matches, driven by the shared server times.
  let label = '';
  if (r?.state === 'paused') label = 'Tạm dừng';
  else if (r && (r.state === 'countdown' || r.state === 'playing')) {
    const left = game.goAt - now;
    if (left > 0) label = String(Math.ceil(left / 1000));
    else if (left > -800) label = 'Bắt đầu!';
    if (left <= 0 && game.locked && !game.won) {
      game.locked = false;
      game.frozenMs = null;
      updateHud();
    }
  }
  if (label !== lastCount) {
    lastCount = label;
    el.countdown.hidden = !label;
    el.countdown.classList.toggle('go', label === 'Bắt đầu!');
    el.countdown.classList.toggle('pause', label === 'Tạm dừng');
    el.countdown.innerHTML = label ? `<span>${label}</span>` : '';
    if (label) sfx.select();
  }
  requestAnimationFrame(tickTimer);
}

// ---------------------------------------------------------------- input
function canSelect(i: number): boolean {
  const t = game.state[i];
  return t.length > 0 && !isTubeDone(t, game.cap);
}

function deselect(): void {
  if (game.selected !== null) scene.select(game.selected, false);
  game.selected = null;
}

function onTap(i: number): void {
  if (game.won || game.locked || !el.nameModal.hidden) return;
  const view = scene.views[i];
  if (!view || view.busy) return;
  scene.setHint(null);

  const sel = game.selected;
  if (sel === null) {
    if (canSelect(i)) {
      game.selected = i;
      scene.select(i, true);
      sfx.select();
    } else {
      view.shake();
      sfx.deny();
    }
    return;
  }
  if (sel === i) {
    deselect();
    return;
  }
  const n = pourAmount(game.state, sel, i, game.cap);
  if (n > 0) {
    game.selected = null;
    void doPour(sel, i);
    return;
  }
  // Not a legal target: switch selection if possible, otherwise reject.
  deselect();
  if (canSelect(i)) {
    game.selected = i;
    scene.select(i, true);
    sfx.select();
  } else {
    view.shake();
    sfx.deny();
  }
}

function sendProgress(): void {
  if (game.mode === 'room' && room.room?.state === 'playing') {
    room.send({ t: 'progress', done: doneCount(), moves: game.moves.length });
  }
}

async function doPour(a: number, b: number): Promise<void> {
  const token = game.token;
  const n = applyPour(game.state, a, b, game.cap);
  game.moves.push([a, b]);
  game.history.push({ a, b, n });
  updateHud();
  sfx.pour(0.28 + 0.16 * n);

  await scene.pour(a, b, n, { src: game.state[a].slice(), dst: game.state[b].slice() });
  if (token !== game.token) return;

  if (isTubeDone(game.state[b], game.cap)) {
    scene.completeTube(b);
    sfx.complete();
    sendProgress();
  }
  updateHud();
  if (!game.won && !scene.animating && isSolved(game.state, game.cap)) void win();
}

function undo(): void {
  if (game.won || game.locked || scene.animating || game.history.length === 0) return;
  const h = game.history.pop()!;
  undoPour(game.state, h.a, h.b, h.n);
  game.moves.pop();
  game.selected = null;
  hintReq++;
  scene.setState(game.state, game.cap);
  updateHud();
  sendProgress();
}

function restart(): void {
  if (scene.animating) return;
  if (game.mode === 'solo') return game.pending ? startSolo() : loadLevel(game.diff, game.level, true);
  if (game.locked || game.won) return;
  // In a match the clock keeps running; only the board resets.
  game.state = cloneState(game.initial);
  game.moves = [];
  game.history = [];
  game.selected = null;
  scene.setState(game.state, game.cap);
  updateHud();
  sendProgress();
}

function hint(): void {
  if (game.won || game.locked || game.mode === 'room' || scene.animating) return;
  deselect();
  const id = ++hintReq;
  solver.onmessage = (e: MessageEvent<{ id: number; move: Move | null; solvable: boolean }>) => {
    if (e.data.id !== hintReq || id !== hintReq) return;
    if (e.data.move) scene.setHint(e.data.move);
    else toast('Bế tắc rồi! Hãy hoàn tác vài bước.');
  };
  solver.postMessage({ id, state: game.state, cap: game.cap });
}

// ---------------------------------------------------------------- win
async function win(): Promise<void> {
  game.won = true;
  game.endedAt = performance.now();
  deselect();
  scene.celebrate();
  sfx.win();
  updateHud();

  if (game.mode === 'room') {
    // The server checks the solution, then assigns a place; renderRoom shows it.
    room.send({ t: 'finish', moves: game.moves });
    el.roomStatus.textContent = 'Đã về đích, đang chờ máy chủ xác nhận...';
    return;
  }

  const token = game.token;
  store.unlock(game.diff, game.level + 1);
  updateHud();
  el.winTime.textContent = formatTime(game.endedAt - game.startedAt);
  el.winMoves.textContent = String(game.moves.length);
  el.winRank.textContent = '...';
  el.winNote.textContent = 'Đang gửi kết quả lên máy chủ...';
  setTimeout(() => {
    if (token === game.token) el.winModal.hidden = false;
  }, 900);

  let result: FinishResult | null = null;
  try {
    const runId = await game.run;
    if (runId) result = await api.finishRun(runId, game.moves);
  } catch (err) {
    console.warn('finish failed', err);
  }
  if (token !== game.token) return;
  if (result) {
    el.winTime.textContent = formatTime(result.timeMs);
    el.winRank.textContent = `#${result.rank}`;
    el.winNote.textContent = result.personalBest
      ? `Kỷ lục cá nhân mới! (${result.players} người chơi level này)`
      : `Kỷ lục của bạn: ${formatTime(result.bestMs)}`;
    el.pb.textContent = formatTime(result.bestMs);
  } else {
    el.winRank.textContent = '—';
    el.winNote.textContent = 'Không gửi được kết quả (mất kết nối máy chủ).';
  }
  void refreshLeaderboard();
}

// ---------------------------------------------------------------- leaderboard
function renderLeaderHead(): void {
  if (game.mode === 'room') {
    el.leaderSub.textContent = 'Ván đang chơi trong phòng';
    el.leaderFoot.textContent = 'Cập nhật ngay khi có người về đích.';
  } else {
    el.leaderSub.textContent = `${DIFFS[game.diff].label}, level ${game.level}`;
    el.leaderFoot.textContent = 'Thời gian tốt nhất của mỗi người chơi. Cập nhật mỗi 15 giây.';
  }
}

function listMessage(msg: string): void {
  el.leaderList.innerHTML = `<li class="msg"><span class="empty">${msg}</span></li>`;
}

let leaderTimer = 0;
async function refreshLeaderboard(): Promise<void> {
  clearTimeout(leaderTimer);
  leaderTimer = window.setTimeout(() => void refreshLeaderboard(), 15000);
  renderLeaderHead();
  if (game.mode === 'room') return renderRoundSide();

  const { diff, level } = game;
  let rows: LeaderRow[] | null = null;
  try {
    rows = (await api.leaderboard(diff, level, store.playerId)).rows;
  } catch {
    rows = null;
  }
  if (diff !== game.diff || level !== game.level || game.mode !== 'solo') return;
  const mine = rows?.find((r) => r.me);
  if (mine) el.pb.textContent = formatTime(mine.timeMs);
  else if (rows) el.pb.textContent = '—';
  if (!rows) return listMessage('Không kết nối được máy chủ');
  if (rows.length === 0) return listMessage('Chưa có ai hoàn thành.<br/>Hãy là người đầu tiên!');
  el.leaderList.innerHTML = rows
    .map(
      (r, i) => `<li class="${r.me ? 'me' : ''}">
        <span class="rk">${i + 1}</span>
        <span class="nm">${escapeHtml(r.name)}</span>
        <span class="tm">${formatTime(r.timeMs)}<span class="mv">${r.moves} nước</span></span>
      </li>`,
    )
    .join('');
}

// ---------------------------------------------------------------- rooms
function requireName(): boolean {
  if (store.name) return true;
  askName(false);
  return false;
}

function openRoomModal(): void {
  if (!requireName()) return;
  el.roomErr.textContent = '';
  el.codeInput.value = '';
  el.roomModal.hidden = false;
}

const STATUS: Record<RoomView['state'], string> = {
  lobby: 'Đang chờ người chơi. Gửi mã phòng cho bạn bè để họ vào.',
  countdown: 'Chuẩn bị...',
  playing: 'Đang đấu. Ai gom xong mọi màu trước sẽ thắng.',
  paused: 'Chủ phòng đã tạm dừng. Đồng hồ của mọi người đang dừng.',
  ended: 'Ván đấu kết thúc. Người mới có thể vào bằng mã phòng.',
};

let prevPlace: number | null = null;

function renderRoom(r: RoomView | null): void {
  document.body.classList.toggle('in-room', !!r);
  el.roomBox.hidden = !r;
  el.btnRoom.hidden = !!r;
  if (!r) return;

  const isHost = r.hostId === store.playerId;
  const me = r.players.find((p) => p.id === store.playerId);
  el.roomCode.textContent = r.code;

  let status = STATUS[r.state];
  if (r.state === 'lobby' && isHost) status = r.players.length < 2 ? 'Gửi mã cho bạn bè. Cần ít nhất 2 người để bắt đầu.' : 'Đủ người rồi, bấm Bắt đầu khi sẵn sàng.';
  if (r.state === 'lobby' && !isHost) status = 'Đang chờ chủ phòng bắt đầu.';
  if (r.state === 'ended' && !r.players.some((p) => p.place !== null)) {
    status = 'Chủ phòng đã kết thúc ván. Người mới có thể vào bằng mã phòng.';
  }
  if (me?.place) status = me.place === 1 ? 'Bạn về nhất ván này!' : `Bạn về hạng ${me.place}.`;
  el.roomStatus.textContent = `${DIFFS[r.diff].label}. ${status}`;

  const sorted = [...r.players].sort(
    (a, b) => (a.place ?? 99) - (b.place ?? 99) || b.done - a.done || a.moves - b.moves,
  );
  el.roomPlayers.innerHTML = sorted
    .map((p) => {
      const pct = Math.round((p.done / r.total) * 100);
      const st =
        p.place !== null
          ? `<span class="st win">#${p.place} ${formatTime(p.finishedMs ?? 0)}</span>`
          : r.matchId && r.state !== 'lobby'
            ? `<span class="st">${p.done}/${r.total}</span>`
            : `<span class="st">${p.connected ? '' : 'mất kết nối'}</span>`;
      const tag = p.id === r.hostId ? ' <small>chủ phòng</small>' : '';
      return `<li class="${p.id === store.playerId ? 'me' : ''} ${p.connected ? '' : 'off'}">
        <span class="nm">${escapeHtml(p.name)}${tag}</span>${st}
        <span class="bar"><i style="width:${pct}%"></i></span>
      </li>`;
    })
    .join('');

  // Host match controls: pause/resume and end, while a match is under way.
  const live = r.state === 'countdown' || r.state === 'playing' || r.state === 'paused';
  el.hostActions.hidden = !isHost || !live;
  el.btnPause.textContent = r.state === 'paused' ? 'Tiếp tục' : 'Tạm dừng';
  el.btnPause.disabled = r.state === 'countdown';
  if (!live) resetEndConfirm();

  // A new match puts its puzzle on the board; later updates only re-sync its clock.
  if (live && r.matchId && r.matchId !== game.matchId) startMatch(r);
  else if (r.matchId && r.matchId === game.matchId) syncMatch(r);

  if (me?.place && me.place !== prevPlace) {
    // Freeze the clock on the server-confirmed time, then reveal the round standings.
    game.endedAt = game.startedAt + (me.finishedMs ?? 0);
    toast(me.place === 1 ? 'Bạn về nhất ván này!' : `Bạn về hạng ${me.place}`);
    setTimeout(() => openRound(), 1100);
  }
  // Players still racing when the match ends get the final standings too.
  if (r.state === 'ended' && prevState !== 'ended' && r.matchId && !me?.place) openRound();
  prevPlace = me?.place ?? null;
  prevState = r.state;

  el.btnRoundOpen.hidden = !canViewRound(r);
  if (!el.roundModal.hidden) renderRound(r);
  renderRoundSide();
  updateHud();
}

// ---------------------------------------------------------------- round standings
let prevState: RoomView['state'] | null = null;

/** Finishers may see the standings at once; everyone else once the match is over. */
function canViewRound(r: RoomView): boolean {
  if (!r.matchId || r.matchId !== game.matchId) return false;
  const me = r.players.find((p) => p.id === store.playerId);
  return me?.place != null || r.state === 'ended';
}

function standings(r: RoomView) {
  const finished = r.players.filter((p) => p.place !== null).sort((a, b) => a.place! - b.place!);
  const racing = r.players.filter((p) => p.place === null).sort((a, b) => b.done - a.done || a.moves - b.moves);
  return { finished, racing };
}

function avatar(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  const initial = [...name.trim()][0]?.toUpperCase() ?? '?';
  return `<span class="avatar" style="--a:${cssColor(PALETTE[h % PALETTE.length])}">${escapeHtml(initial)}</span>`;
}

function renderRound(r: RoomView): void {
  const { finished, racing } = standings(r);
  const over = r.state === 'ended';
  el.roundPill.textContent = over ? 'Ván đã kết thúc' : 'Đang cập nhật';
  el.roundPill.classList.toggle('live', !over);
  el.roundSub.textContent = `Phòng ${r.code}, ${DIFFS[r.diff].label}. ${finished.length}/${r.players.length} người đã về đích.`;

  // Podium order on screen: 2nd, 1st, 3rd.
  el.podium.innerHTML = [1, 0, 2]
    .map((i) => {
      const p = finished[i];
      if (!p) return `<div class="pod pod-${i + 1} empty"><span class="medal">${i + 1}</span><span class="pn">Chờ người về đích</span></div>`;
      return `<div class="pod pod-${i + 1}${p.id === store.playerId ? ' me' : ''}">
        <span class="medal">${i + 1}</span>${avatar(p.name)}
        <span class="pn">${escapeHtml(p.name)}</span>
        <span class="pt">${formatTime(p.finishedMs ?? 0)}</span>
        <span class="pm">${p.moves} nước</span>
      </div>`;
    })
    .join('');

  const rows = [
    ...finished.slice(3).map(
      (p) => `<li class="${p.id === store.playerId ? 'me' : ''}">
        <span class="rk">#${p.place}</span>${avatar(p.name)}<span class="nm">${escapeHtml(p.name)}</span>
        <span class="tm">${formatTime(p.finishedMs ?? 0)}<small>${p.moves} nước</small></span>
      </li>`,
    ),
    ...racing.map(
      (p) => `<li class="racing${p.id === store.playerId ? ' me' : ''}">
        <span class="rk">–</span>${avatar(p.name)}<span class="nm">${escapeHtml(p.name)}</span>
        <span class="tm">${over ? 'Chưa về đích' : 'Đang chơi'}<small>${p.done}/${r.total} ống</small></span>
      </li>`,
    ),
  ];
  el.roundList.innerHTML = rows.join('');
  el.roundList.hidden = rows.length === 0;

  const isHost = r.hostId === store.playerId;
  el.btnRoundNext.hidden = !isHost || !(over || r.state === 'playing');
  el.btnRoundNext.disabled = r.players.filter((p) => p.connected).length < 2;
}

function openRound(): void {
  const r = room.room;
  if (!r || !canViewRound(r)) return;
  renderRound(r);
  el.roundModal.hidden = false;
}

/** Compact standings in the right panel while in a room. */
function renderRoundSide(): void {
  const r = room.room;
  if (game.mode !== 'room' || !r) return;
  if (!r.matchId || r.matchId !== game.matchId) return listMessage('Bảng xếp hạng ván sẽ hiện khi ván bắt đầu.');
  if (!canViewRound(r)) return listMessage('Về đích để xem bảng xếp hạng của ván này.');
  const { finished, racing } = standings(r);
  el.leaderList.innerHTML = [
    ...finished.map(
      (p) => `<li class="${p.id === store.playerId ? 'me' : ''}">
        <span class="rk">${p.place}</span><span class="nm">${escapeHtml(p.name)}</span>
        <span class="tm">${formatTime(p.finishedMs ?? 0)}<span class="mv">${p.moves} nước</span></span>
      </li>`,
    ),
    ...racing.map(
      (p) => `<li class="racing">
        <span class="rk">–</span><span class="nm">${escapeHtml(p.name)}</span>
        <span class="tm">${p.done}/${r.total}<span class="mv">${r.state === 'ended' ? 'chưa về đích' : 'đang chơi'}</span></span>
      </li>`,
    ),
  ].join('');
}

function startMatch(r: RoomView): void {
  game.mode = 'room';
  game.matchId = r.matchId;
  prevPlace = null;
  el.roundModal.hidden = true;
  loadBoard(r.diff, r.level);
  syncMatch(r);
  updateHud();
  void refreshLeaderboard();
}

/** Maps the server's match times onto this device's performance clock and applies lock/pause. */
function syncMatch(r: RoomView): void {
  const serverNow = room.serverNow();
  const toPerf = (t: number) => performance.now() + (t - serverNow);
  if (r.startAt !== null) game.startedAt = toPerf(r.startAt);
  if (r.goAt !== null) game.goAt = toPerf(r.goAt);
  const running = r.state === 'playing' && serverNow >= (r.goAt ?? 0);
  game.frozenMs = running ? null : r.frozenMs;
  if (r.state === 'ended' && r.frozenMs === null && r.startAt !== null) game.frozenMs = serverNow - r.startAt;
  // Countdown unlocks on its own in tickTimer once goAt passes.
  game.locked = !running;
  if (game.locked) deselect();
}

let endConfirmTimer = 0;
function resetEndConfirm(): void {
  clearTimeout(endConfirmTimer);
  el.btnEnd.classList.remove('confirm');
  el.btnEnd.textContent = 'Kết thúc ván';
}

function enterRoomLobby(): void {
  game.mode = 'room';
  game.matchId = null;
  // Show a calm, locked board while waiting in the lobby.
  game.locked = true;
  game.won = false;
  game.startedAt = game.endedAt = performance.now();
  game.won = true; // freezes the clock display at 00:00.0
  updateHud();
  void refreshLeaderboard();
}

room.onRoom = (r) => {
  if (r && game.mode === 'solo') {
    el.roomModal.hidden = true;
    enterRoomLobby();
  }
  renderRoom(r);
  if (!r && game.mode === 'room') {
    loadLevel(store.diff, store.unlocked(store.diff));
    toast('Đã rời phòng');
  }
};
room.onError = (msg) => {
  if (!el.roomModal.hidden) el.roomErr.textContent = msg;
  else toast(msg);
};

el.btnRoom.addEventListener('click', openRoomModal);
el.btnRoomCancel.addEventListener('click', () => (el.roomModal.hidden = true));
el.btnCreateRoom.addEventListener('click', () => {
  room.create(store.playerId, store.name, game.diff).catch((e: Error) => (el.roomErr.textContent = e.message));
});
el.joinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const code = el.codeInput.value.replace(/\D/g, '');
  if (code.length !== 6) {
    el.roomErr.textContent = 'Mã phòng gồm đúng 6 chữ số.';
    return;
  }
  room.join(store.playerId, store.name, code).catch((err: Error) => (el.roomErr.textContent = err.message));
});
el.codeInput.addEventListener('input', () => (el.codeInput.value = el.codeInput.value.replace(/\D/g, '').slice(0, 6)));
el.btnGate.addEventListener('click', () => {
  if (game.mode === 'solo') startSolo();
  else if (room.room?.hostId === store.playerId) room.send({ t: 'start' });
});
el.btnPause.addEventListener('click', () => room.send({ t: room.room?.state === 'paused' ? 'resume' : 'pause' }));
el.btnEnd.addEventListener('click', () => {
  // Two-step: the first press arms the button for a few seconds.
  if (!el.btnEnd.classList.contains('confirm')) {
    el.btnEnd.classList.add('confirm');
    el.btnEnd.textContent = 'Bấm lần nữa để kết thúc';
    endConfirmTimer = window.setTimeout(resetEndConfirm, 3000);
    return;
  }
  resetEndConfirm();
  room.send({ t: 'end' });
});
el.btnLeaveRoom.addEventListener('click', () => {
  el.roundModal.hidden = true;
  room.leave();
});
el.btnRoundOpen.addEventListener('click', openRound);
el.btnRoundClose.addEventListener('click', () => (el.roundModal.hidden = true));
el.btnRoundNext.addEventListener('click', () => {
  if (room.room?.hostId === store.playerId) room.send({ t: 'start' });
});
el.roomCode.addEventListener('click', () => {
  void navigator.clipboard?.writeText(el.roomCode.textContent ?? '').then(() => toast('Đã sao chép mã phòng'));
});

// ---------------------------------------------------------------- name
function askName(first: boolean): void {
  el.nameInput.value = store.name;
  el.nameErr.textContent = '';
  el.nameModal.hidden = false;
  el.nameForm.dataset.first = first ? '1' : '';
  setTimeout(() => el.nameInput.focus(), 50);
}

el.nameForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = el.nameInput.value.replace(/\s+/g, ' ').trim();
  if (name.length < 2) {
    el.nameErr.textContent = 'Tên cần ít nhất 2 ký tự.';
    return;
  }
  const renamed = store.name !== name;
  store.name = name;
  el.playerName.textContent = name;
  el.nameModal.hidden = true;
  if (game.mode === 'room') {
    if (renamed) toast('Tên mới sẽ dùng từ phòng sau.');
    return;
  }
  // A run is tied to the name it started with, so a rename restarts the level.
  if (el.nameForm.dataset.first || renamed) {
    if (scene.animating) setTimeout(() => loadLevel(game.diff, game.level), 1500);
    else loadLevel(game.diff, game.level);
    if (!el.nameForm.dataset.first) toast('Đã đổi tên, level bắt đầu lại.');
  }
});

// ---------------------------------------------------------------- wiring
el.btnPlayer.addEventListener('click', () => askName(false));
el.diffs.addEventListener('click', (e) => {
  const d = (e.target as HTMLElement).closest<HTMLButtonElement>('.diff')?.dataset.diff;
  if (!isDiffKey(d)) return;
  if (room.room) {
    if (room.room.hostId === store.playerId) room.send({ t: 'setDiff', diff: d });
    return;
  }
  if (scene.animating || (d === game.diff && !game.won)) return;
  loadLevel(d, store.unlocked(d));
});
el.btnPrev.addEventListener('click', () => {
  if (!scene.animating && game.level > 1) loadLevel(game.diff, game.level - 1);
});
el.btnNext.addEventListener('click', () => {
  if (!scene.animating && game.level < store.unlocked(game.diff)) loadLevel(game.diff, game.level + 1);
});
el.btnUndo.addEventListener('click', undo);
el.btnRestart.addEventListener('click', restart);
el.btnHint.addEventListener('click', hint);
el.btnReplay.addEventListener('click', () => loadLevel(game.diff, game.level, true));
el.btnNextLevel.addEventListener('click', () => loadLevel(game.diff, game.level + 1));
el.btnLeader.addEventListener('click', () => el.leader.classList.add('open'));
el.btnLeaderClose.addEventListener('click', () => el.leader.classList.remove('open'));

function syncSound(): void {
  el.btnSound.classList.toggle('off', sfx.muted);
}
el.btnSound.addEventListener('click', () => {
  sfx.toggle();
  syncSound();
});

window.addEventListener('keydown', (e) => {
  if (!el.nameModal.hidden || !el.roomModal.hidden || e.target instanceof HTMLInputElement) return;
  const k = e.key.toLowerCase();
  if (k === 'z') undo();
  else if (k === 'r') restart();
  else if (k === 'h') hint();
  else if (k === 'm') el.btnSound.click();
  else if (k === 'escape') deselect();
});

// ---------------------------------------------------------------- boot
async function boot(): Promise<void> {
  await scene.init(el.board);
  scene.onTap = onTap;
  if (new URLSearchParams(location.search).has('debug')) {
    // Test hook: lets automated checks read state and tube positions.
    const { solve } = await import('./core/solver.ts');
    Object.assign(window, { __clt: { game, scene, solve, room } });
  }
  syncSound();
  tickTimer();
  if (store.name) {
    el.playerName.textContent = store.name;
    loadLevel(game.diff, game.level);
  } else {
    // Show a board behind the name dialog, but start the clock only once a name is entered.
    const lvl = generateLevel(game.diff, game.level);
    game.state = lvl.tubes;
    game.cap = lvl.cap;
    game.won = true; // freezes the timer display at 00:00.0
    game.startedAt = game.endedAt = performance.now();
    // Empty tubes behind the name dialog so the puzzle isn't visible before the clock starts.
    scene.setState(
      lvl.tubes.map(() => []),
      lvl.cap,
    );
    updateHud();
    askName(true);
  }
}

void boot();
