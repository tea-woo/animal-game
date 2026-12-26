// DINO TAMER — 가족·친구 실시간 멀티플레이 (별도 서버 없이 공개 MQTT(WSS) 브로커로 방 코드 하나에 모인다)
//  · GitHub Pages 같은 정적 호스팅에서도 iPhone Safari(LTE/5G/Wi-Fi, NAT 무관)끼리 붙도록
//    WebSocket 위의 MQTT 3.1.1 을 직접 구현했다 (외부 라이브러리 0, 순수 JS).
//  · 방 코드(영문/숫자 4자리) = 토픽 이름. 토픽 접두사 teawoo-dino-tamer/v1/rooms/<ROOM>/<보낸사람id>
//  · 메시지는 JSON: hi / state / emoji / egg_placed / egg_hatched / workbench_placed / bye
//  · 연결 상태 기계는 "시도(attempt) 토큰 + 시도별 폴백 타이머"로 관리한다.
//    재연결로 소켓이 교체되더라도 새 시도가 자기 폴백 타이머를 새로 걸고, 늦게 도착한 옛 소켓의
//    close 이벤트는 현재 시도가 아니므로 무시된다 → 폴백(예비 브로커 전환)이 사라지지 않는다.
//  · 브로커가 끊기거나 실패해도 예외를 밖으로 던지지 않는다 → 게임은 솔로 플레이 그대로 계속.

export const APP_VERSION = '20261226f';

/* ── 브로커 후보 (앞에서부터 시도, 실패하면 다음으로) ────────────── */
export const BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  // 443 포트 예비 브로커 — 8084/8884 포트가 막힌 망(회사·학교 Wi-Fi 등)에서도 붙는다. TBMQ 공개 데모(사용자 이름 demo, 비번 없음)
  'wss://demo.tbmq.io/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
];
// 브로커별 접속 자격 (없으면 익명)
export const BROKER_AUTH = {
  'wss://demo.tbmq.io/mqtt': { username: 'demo' },
  'wss://public.cloud.shiftr.io/mqtt': { username: 'public', password: 'public' },
};

export const TOPIC_ROOT = 'teawoo-dino-tamer/v1/rooms/';
export const PEER_COLORS = ['#ff8b5e', '#5fc8ff', '#b7e86b', '#ffd166', '#ff7ac8', '#b58cff', '#5fe0c0', '#ff6b6b'];
export const NAME_MAX = 12;

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 헷갈리는 0/O, 1/I 제외
const enc = new TextEncoder();
const dec = new TextDecoder();

/* ── 방 코드 · 닉네임 · 초대 링크 ─────────────────────────────── */
export function makeRoomCode(len = 4) {
  let s = '';
  const rnd = (max) => {
    try {
      if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
        const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % max;
      }
    } catch (e) { /* noop */ }
    return Math.floor(Math.random() * max);
  };
  for (let i = 0; i < len; i++) s += CODE_CHARS[rnd(CODE_CHARS.length)];
  return s;
}
/** 입력값에서 방 코드 문자만 남긴다 (대문자 영문/숫자, 최대 4자리) */
export function sanitizeRoom(v) {
  return String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
}
export function isValidRoom(v) { return /^[A-Z0-9]{4}$/.test(String(v || '')); }
export function sanitizeName(v, fallback = '탐험가') {
  const s = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  const cut = [...s].slice(0, NAME_MAX).join('');
  return cut || fallback;
}
export function roomFromUrl(href) {
  try {
    const h = href || (typeof location !== 'undefined' ? location.href : '');
    if (!h) return null;
    const raw = new URL(h, 'http://localhost/').searchParams.get('room');
    const r = sanitizeRoom(raw);
    return isValidRoom(r) ? r : null;
  } catch (e) { return null; }
}
/** 초대 링크 — ?v=20261226f&room=XXXX */
export function inviteLink(code, opts = {}) {
  const version = opts.version || APP_VERSION;
  const base = opts.href || (typeof location !== 'undefined' ? location.href : 'http://localhost/');
  const u = new URL(base);
  u.search = `?v=${encodeURIComponent(version)}&room=${encodeURIComponent(sanitizeRoom(code))}`;
  u.hash = '';
  return u.toString();
}
export function colorForId(id) {
  let h = 0;
  const s = String(id || '');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return PEER_COLORS[h % PEER_COLORS.length];
}
function validColor(c) { return typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c) ? c : null; }
function randomId(len = 6) {
  let s = '';
  for (let i = 0; i < len; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)].toLowerCase();
  return s;
}

/* ── MQTT 3.1.1 패킷 인코딩 ─────────────────────────────────── */
function mqttLen(n) {
  const out = [];
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) b |= 0x80;
    out.push(b);
  } while (n > 0);
  return out;
}
function mqttStr(s) {
  const b = enc.encode(String(s));
  return [b.length >> 8, b.length & 0xff, ...b];
}

/* ── 최소 MQTT 3.1.1 over WebSocket 클라이언트 ───────────────── */
export class MqttSocket {
  constructor(url, opts = {}) {
    this.url = url;
    this.clientId = opts.clientId || `dt_${randomId(8)}`;
    this.username = opts.username || null;
    this.password = opts.password || null;
    this.keepAliveSec = opts.keepAliveSec || 45;
    this.WebSocketImpl = opts.WebSocketImpl || null;
    this.onConnect = opts.onConnect || (() => {});
    this.onMessage = opts.onMessage || (() => {});
    this.onClose = opts.onClose || (() => {});
    this.onError = opts.onError || (() => {});
    this.buf = new Uint8Array(0);
    this.ws = null;
    this.closed = false;
    this.isOpen = false;
    this.subs = new Set();
    this.pingTimer = 0;
    this._open();
  }

  _open() {
    const WS = this.WebSocketImpl || (typeof WebSocket !== 'undefined' ? WebSocket : null);
    if (typeof WS !== 'function') {
      // WebSocket 자체가 없는 환경 — 비동기로 실패를 알린다 (생성자 도중 콜백 금지)
      setTimeout(() => { if (!this.closed) this.onClose(); }, 0);
      return;
    }
    let ws;
    try {
      ws = new WS(this.url, 'mqtt');
    } catch (e) {
      try { this.onError(e); } catch (e2) { /* noop */ }
      setTimeout(() => { if (!this.closed) this.onClose(); }, 0);
      return;
    }
    try { ws.binaryType = 'arraybuffer'; } catch (e) { /* noop */ }
    this.ws = ws;
    ws.onopen = () => { if (this.ws === ws && !this.closed) this._sendConnect(); };
    ws.onmessage = (ev) => { if (this.ws === ws) this._onData(ev); };
    ws.onerror = (e) => { try { this.onError(e); } catch (e2) { /* noop */ } };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      clearInterval(this.pingTimer); this.pingTimer = 0;
      this.ws = null; this.isOpen = false;
      if (!this.closed) this.onClose();
    };
  }

  _send(bytes) {
    if (this.ws && this.ws.readyState === 1) {
      try { this.ws.send(new Uint8Array(bytes)); return true; } catch (e) { return false; }
    }
    return false;
  }

  _sendConnect() {
    let flags = 0x02; // clean session
    if (this.username) flags |= 0x80;
    if (this.password) flags |= 0x40;
    const body = [
      ...mqttStr('MQTT'), 4, flags, (this.keepAliveSec >> 8) & 0xff, this.keepAliveSec & 0xff,
      ...mqttStr(this.clientId),
    ];
    if (this.username) body.push(...mqttStr(this.username));
    if (this.password) body.push(...mqttStr(this.password));
    this._send([0x10, ...mqttLen(body.length), ...body]);
  }

  _onData(ev) {
    let chunk;
    try { chunk = ev && ev.data instanceof Uint8Array ? ev.data : new Uint8Array(ev.data); } catch (e) { return; }
    const merged = new Uint8Array(this.buf.length + chunk.length);
    merged.set(this.buf, 0);
    merged.set(chunk, this.buf.length);
    this.buf = merged;

    for (;;) {
      if (this.buf.length < 2) break;
      let mult = 1, len = 0, i = 1, done = false;
      for (; i < this.buf.length; i++) {
        const b = this.buf[i];
        len += (b & 127) * mult;
        mult *= 128;
        if ((b & 128) === 0) { done = true; i++; break; }
        if (i > 5) break;
      }
      if (!done) break;
      if (this.buf.length < i + len) break;
      const b0 = this.buf[0];
      const body = this.buf.slice(i, i + len);
      this.buf = this.buf.slice(i + len);
      this._handle(b0 >> 4, body, b0);
    }
  }

  _handle(type, body, b0) {
    if (type === 2) {                               // CONNACK
      if (body.length < 2) return;
      if (body[1] !== 0) { this._abort(); return; } // 비인가(5) 등 → 이 브로커 실패 처리
      clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => this._send([0xc0, 0]), 20000); // PINGREQ
      this.isOpen = true;
      for (const t of this.subs) this._subscribe(t);
      try { this.onConnect(); } catch (e) { /* noop */ }
    } else if (type === 3) {                        // PUBLISH
      if (body.length < 2) return;
      const tlen = (body[0] << 8) | body[1];
      if (body.length < 2 + tlen) return;
      const topic = dec.decode(body.slice(2, 2 + tlen));
      const qos = (b0 >> 1) & 3;
      let off = 2 + tlen;
      if (qos > 0) off += 2;                        // packet identifier (구독 QoS 0이라 보통 없음)
      const payload = dec.decode(body.slice(off));
      try { this.onMessage(topic, payload); } catch (e) { /* noop */ }
    }
    // PINGRESP(13)·SUBACK(9) 등은 무시
  }

  _abort() {
    this.closed = true;
    clearInterval(this.pingTimer); this.pingTimer = 0;
    const ws = this.ws; this.ws = null; this.isOpen = false;
    try { if (ws) ws.close(); } catch (e) { /* noop */ }
    try { this.onClose(); } catch (e) { /* noop */ }
  }

  _subscribe(topic) {
    const body = [0x00, 0x01, ...mqttStr(topic), 0]; // packet id 1, QoS 0
    this._send([0x82, ...mqttLen(body.length), ...body]);
  }

  subscribe(topic) {
    this.subs.add(topic);
    if (this.isOpen) this._subscribe(topic);
  }

  publish(topic, text) {
    if (!this.isOpen) return false;
    const body = [...mqttStr(topic), ...enc.encode(String(text))];
    return this._send([0x30, ...mqttLen(body.length), ...body]);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.pingTimer); this.pingTimer = 0;
    const ws = this.ws; this.ws = null; this.isOpen = false;
    try { if (ws && ws.readyState === 1) ws.send(new Uint8Array([0xe0, 0])); } catch (e) { /* noop */ }
    try { if (ws) ws.close(); } catch (e) { /* noop */ }
  }
}

/* ── 방 세션 (DINO TAMER) ─────────────────────────────────────── */
export class Net {
  constructor(hooks = {}, opts = {}) {
    this.hooks = hooks;
    this.id = opts.id || randomId(6);
    this.WebSocketImpl = opts.WebSocketImpl || null; // 테스트용 주입 (기본: 브라우저 WebSocket)
    this.connectTimeoutMs = opts.connectTimeoutMs || 6000; // 브로커 한 곳당 기다리는 시간 → 넘기면 다음 브로커로 폴백
    this.peerTimeoutMs = opts.peerTimeoutMs || 10000;      // 10초 동안 소식 없으면 떠난 것으로 정리
    this.stateIntervalMs = opts.stateIntervalMs || 90;     // 상태 전송 ~11Hz
    this.helloIntervalMs = opts.helloIntervalMs || 1500;
    this.pruneIntervalMs = opts.pruneIntervalMs || 1000;
    this.brokers = Array.isArray(opts.brokers) && opts.brokers.length ? opts.brokers : null; // 테스트용 브로커 목록
    this.room = null;
    this.name = '';
    this.color = colorForId(this.id);
    this.host = false;
    this.status = 'solo'; // solo | connecting | online | offline
    this.connected = false;
    this.running = false;
    this.sock = null;
    this.attempt = 0;
    this.brokerIdx = 0;
    this.goodIdx = -1;
    this.failCount = 0;
    this.currentUrl = '';
    this.fallbackTimer = 0;
    this.reconnectTimer = 0;
    this.reconnT = 0;
    this.sendTimer = 0;
    this.helloTimer = 0;
    this.pruneTimer = 0;
    this.peers = new Map();
    this.wantState = null; // () => state object | null
    this.joinedAt = 0;
    this.lastRecv = 0;
    this.lastSent = 0;
    this.stats = { attempts: 0, connects: 0, fallbacks: 0, closes: 0, sent: 0, recv: 0, pruned: 0 };
  }

  get brokerCount() { return this.brokers ? this.brokers.length : BROKERS.length; }
  _urlOf(i) {
    const list = this.brokers || BROKERS;
    return list[((i % list.length) + list.length) % list.length];
  }
  get topic() { return TOPIC_ROOT + this.room; }
  get peerCount() { return this.peers.size + 1; }
  get statusText() {
    if (!this.room) return '솔로 플레이 중';
    if (this.status === 'online') return `방 ${this.room} · ${this.peerCount}명 접속`;
    if (this.status === 'offline') return `방 ${this.room} · 연결 끊김 — 재연결 중…`;
    return `방 ${this.room} · 연결 중…`;
  }

  /* ── 방 만들기 / 들어가기 / 나가기 ─────────────────────────── */
  createRoom({ room, name } = {}) { return this._enter(room || makeRoomCode(), name, true); }
  joinRoom({ room, name } = {}) { return this._enter(room, name, false); }

  _enter(room, name, host) {
    const code = sanitizeRoom(room);
    if (!isValidRoom(code)) return null;
    if (this.running) this._shutdown(false);
    if (name !== undefined) this.name = sanitizeName(name, this.name || '탐험가');
    this.room = code;
    this.host = !!host;
    this.joinedAt = Date.now();
    this.peers.clear();
    this.reconnT = 0; this.failCount = 0; this.goodIdx = -1; this.brokerIdx = 0;
    this.running = true;
    this._startTimers();
    this._emitPeers();
    this._openBroker(0);
    return this.room;
  }

  leave() {
    if (!this.room && !this.running) { this._setStatus('solo', ''); return; }
    this._shutdown(true);
    this.room = null; this.host = false;
    this._setStatus('solo', '');
    this._emitPeers();
  }

  _shutdown(sendBye) {
    if (sendBye && this.connected) {
      try { this._publish({ t: 'bye', id: this.id, name: this.name }); } catch (e) { /* noop */ }
    }
    this.running = false;
    this._clearFallback(); this._clearReconnect();
    this._stopTimers();
    this.attempt++;                 // 진행 중이던 모든 시도의 콜백 무효화 (늦게 오는 close 포함)
    const s = this.sock; this.sock = null;
    if (s) { try { s.close(); } catch (e) { /* noop */ } }
    this.connected = false;
    this.peers.clear();
    this.reconnT = 0; this.failCount = 0; this.goodIdx = -1; this.brokerIdx = 0;
  }

  _startTimers() {
    this._stopTimers();
    this.sendTimer = setInterval(() => {
      if (!this.connected || !this.room) return;
      let st = null;
      try { st = this.wantState ? this.wantState() : null; } catch (e) { st = null; }
      if (st) this._publish({ t: 'state', id: this.id, name: this.name, ...st });
    }, this.stateIntervalMs);
    this.helloTimer = setInterval(() => { if (this.connected) this._sendHello(); }, this.helloIntervalMs);
    this.pruneTimer = setInterval(() => this._prune(), this.pruneIntervalMs);
  }
  _stopTimers() {
    clearInterval(this.sendTimer); clearInterval(this.helloTimer); clearInterval(this.pruneTimer);
    this.sendTimer = this.helloTimer = this.pruneTimer = 0;
  }
  _clearFallback() { if (this.fallbackTimer) { clearTimeout(this.fallbackTimer); this.fallbackTimer = 0; } }
  _clearReconnect() { if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = 0; } }

  /* ── 브로커 연결 시도 (시도마다 고유 토큰 + 자기 폴백 타이머) ── */
  _openBroker(i) {
    if (!this.running || !this.room) return;
    this._clearFallback();
    const n = this.brokerCount;
    this.brokerIdx = ((i % n) + n) % n;
    const url = this._urlOf(this.brokerIdx);
    this.currentUrl = url;
    const attempt = ++this.attempt;
    this.stats.attempts++;
    const prev = this.sock;
    this.sock = null;
    if (prev) { try { prev.close(); } catch (e) { /* noop */ } }
    this.connected = false;
    this._setStatus('connecting', url);

    const WS = this.WebSocketImpl || (typeof WebSocket !== 'undefined' ? WebSocket : null);
    if (typeof WS !== 'function') {
      this.failCount++;
      this.brokerIdx = this._nextBroker(this.brokerIdx);
      this._scheduleReconnect();
      return;
    }
    const auth = BROKER_AUTH[url] || {};
    const sock = new MqttSocket(url, {
      WebSocketImpl: WS,
      clientId: `dt_${this.room}_${this.id}_${attempt % 1000}`,
      username: auth.username || null,
      password: auth.password || null,
      onConnect: () => {
        if (attempt !== this.attempt || this.sock !== sock) return;
        this._clearFallback();            // 이 시도가 성공했으니 이 시도의 폴백만 해제
        this.connected = true;
        this.reconnT = 0; this.failCount = 0;
        this.goodIdx = this.brokerIdx;
        this.stats.connects++;
        this._setStatus('online', url);
        this.sock.subscribe(`${this.topic}/#`);
        this._sendHello();
        this._emitPeers();
      },
      onMessage: (topic, text) => { if (attempt === this.attempt && this.sock === sock) this._onMessage(topic, text); },
      onClose: () => {
        if (attempt !== this.attempt || this.sock !== sock) return; // 교체된 옛 소켓의 close 는 무시
        this._clearFallback();
        this.connected = false;
        this.stats.closes++;
        this.failCount++;
        this.brokerIdx = this._nextBroker(this.brokerIdx);
        this._setStatus('offline', url);
        this._scheduleReconnect();
      },
      onError: () => {},
    });
    this.sock = sock;
    // 폴백 타이머는 "이 시도(attempt)"에 묶여 있다.
    //  - 연결이 늦어 6초 안에 CONNACK 이 오지 않으면 다음 브로커로 넘어간다.
    //  - 재연결이 소켓을 교체하면 attempt 가 바뀌므로 옛 타이머는 아무 일도 하지 않고,
    //    새 소켓이 자기만의 폴백 타이머를 새로 건다 (교체 때문에 폴백이 사라지지 않음).
    this.fallbackTimer = setTimeout(() => {
      this.fallbackTimer = 0;
      if (attempt !== this.attempt || !this.running || this.connected) return;
      this.stats.fallbacks++;
      this.failCount++;
      this.brokerIdx = this._nextBroker(this.brokerIdx);
      this._openBroker(this.brokerIdx);
    }, this.connectTimeoutMs);
  }

  _nextBroker(failedIdx) {
    const n = this.brokerCount;
    if (n <= 1) return 0;
    // 한 번이라도 붙었던 브로커가 잠깐 끊긴 것이면 같은 브로커로 재시도(3회까지), 아니면 다음 후보
    if (this.goodIdx === failedIdx && this.failCount < 3) return failedIdx;
    return (failedIdx + 1) % n;
  }

  _scheduleReconnect() {
    if (!this.running || !this.room || this.reconnectTimer) return;
    const delay = Math.min(6000, 500 * Math.pow(1.7, this.reconnT++));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = 0;
      if (!this.running || !this.room) return;
      this._openBroker(this.brokerIdx);
    }, delay);
  }

  _setStatus(s) {
    this.status = s;
    this._emit('onStatus', s, this.currentUrl, this);
  }
  _emit(name, ...args) {
    const fn = this.hooks && this.hooks[name];
    if (typeof fn !== 'function') return;
    try { fn(...args); } catch (e) { if (typeof console !== 'undefined') console.warn('net hook ' + name, e); }
  }
  _emitPeers() { this._emit('onPeers', this.peersList()); }
  peersList() {
    const list = [{ id: this.id, name: this.name, color: this.color, host: this.host, me: true, online: true }];
    for (const p of this.peers.values()) list.push({ id: p.id, name: p.name, color: p.color, host: p.host, me: false, online: p.online !== false });
    return list;
  }

  /* ── 보내기 ─────────────────────────────────────────────────── */
  _publish(obj) {
    if (!this.sock || !this.connected || !this.room) return false;
    try {
      const ok = this.sock.publish(`${this.topic}/${this.id}`, JSON.stringify(obj));
      if (ok !== false) { this.stats.sent++; this.lastSent = Date.now(); }
      return ok !== false;
    } catch (e) { return false; }
  }
  _sendHello() {
    return this._publish({ t: 'hi', id: this.id, name: this.name, color: this.color, host: this.host, at: this.joinedAt });
  }
  setName(name) {
    this.name = sanitizeName(name, this.name || '탐험가');
    if (this.connected) this._sendHello();
    return this.name;
  }
  sendEvent(t, data = {}) {
    return this._publish({ t, id: this.id, name: this.name, ...data });
  }
  sendEmoji(emoji) { return this.sendEvent('emoji', { e: String(emoji || '').slice(0, 4) }); }
  sendEggPlaced(egg, x, z) { return this.sendEvent('egg_placed', { egg, x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10 }); }
  sendEggHatched(egg, x, z, hybrid) { return this.sendEvent('egg_hatched', { egg, hybrid, x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10 }); }
  // 20261226f: 같은 방 친구 화면에도 설치한 3D 제작대가 보이도록 설치 좌표를 알린다
  sendWorkbenchPlaced(x, z) { return this.sendEvent('workbench_placed', { x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10 }); }

  /* ── 받기 (브로커 없이 로컬 시뮬레이션에서도 그대로 동작) ──────── */
  _onMessage(topic, text) {
    if (!this.room) return;
    const base = this.topic + '/';
    if (typeof topic !== 'string' || !topic.startsWith(base)) return;
    const from = topic.slice(base.length);
    if (!from || from === this.id || from.includes('/')) return;
    let m;
    try { m = JSON.parse(text); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    const now = Date.now();
    this.lastRecv = now;
    this.stats.recv++;
    const t = m.t;
    if (t === 'hi' || t === 'state') {
      let p = this.peers.get(from);
      const isNew = !p;
      if (!p) {
        p = {
          id: from, name: sanitizeName(m.name, '탐험가'), color: validColor(m.color) || colorForId(from),
          host: !!m.host, at: Number(m.at) || now, lastSeen: now, online: true,
        };
        this.peers.set(from, p);
      } else {
        if (m.name) p.name = sanitizeName(m.name, p.name);
        if (validColor(m.color)) p.color = m.color;
        if (t === 'hi' && m.host) p.host = true;
      }
      p.lastSeen = now; p.online = true;
      if (isNew) {
        this._emit('onJoin', p);
        this._emitPeers();
        this._sendHello(); // 새로 온 친구에게 내 정보를 바로 알려 준다
      } else if (t === 'hi') this._emitPeers();
      if (t === 'state') this._emit('onState', from, m, now);
    } else if (t === 'bye') {
      const p = this.peers.get(from);
      if (!p) return;
      this.peers.delete(from);
      this._emitPeers();
      this._emit('onLeave', from, 'bye', p);
    } else if (t === 'emoji' || t === 'egg_placed' || t === 'egg_hatched' || t === 'workbench_placed') {
      const p = this.peers.get(from);
      if (p) { p.lastSeen = now; p.online = true; }
      this._emit('onEvent', from, m, p || null);
    }
  }

  /* ── 타임아웃 정리 (10초 소식 없으면 떠난 것으로) ──────────────── */
  _prune() {
    if (!this.room) return 0;
    const now = Date.now();
    let removed = 0;
    for (const [id, p] of [...this.peers]) {
      if (now - p.lastSeen > this.peerTimeoutMs) {
        this.peers.delete(id); removed++; this.stats.pruned++;
        this._emit('onLeave', id, 'timeout', p);
      }
    }
    if (removed) this._emitPeers();
    return removed;
  }
  pruneNow() { return this._prune(); }

  debugInfo() {
    return {
      id: this.id, room: this.room, status: this.status, connected: this.connected, broker: this.currentUrl,
      brokerIdx: this.brokerIdx, goodIdx: this.goodIdx, attempts: this.attempt,
      peerCount: this.peerCount, peers: [...this.peers.values()].map((p) => ({ id: p.id, name: p.name, color: p.color, lastSeen: p.lastSeen })),
      fallbackActive: !!this.fallbackTimer, reconnectActive: !!this.reconnectTimer, stats: { ...this.stats },
    };
  }
}
