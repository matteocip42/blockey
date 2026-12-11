// Jeu en ligne entre amis : connexion directe navigateur à navigateur (PeerJS / WebRTC).
// L'hôte fait foi : il valide chaque coup et renvoie l'état complet à tout le monde.
const PEERJS = 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';
const PREFIX = 'blockey-v1-';
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

let loading;
function loadPeer() {
  if (window.Peer) return Promise.resolve(window.Peer);
  loading ??= new Promise((ok, ko) => {
    const s = document.createElement('script');
    s.src = PEERJS;
    s.onload = () => ok(window.Peer);
    s.onerror = () => { loading = null; ko(new Error('Impossible de charger le module en ligne. Vérifie ta connexion.')); };
    document.head.appendChild(s);
  });
  return loading;
}

const newCode = () => Array.from({ length: 5 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');

function friendly(err) {
  const t = err?.type;
  if (t === 'peer-unavailable') return 'Partie introuvable : vérifie le code ou demande un nouveau lien.';
  if (t === 'network' || t === 'server-error' || t === 'socket-error') return 'Connexion au service en ligne impossible. Réessaie dans un instant.';
  if (t === 'browser-incompatible') return 'Ce navigateur ne permet pas le jeu en ligne.';
  return err?.message || 'Erreur de connexion';
}

class Emitter {
  #h = {};
  on(ev, fn) { (this.#h[ev] ??= []).push(fn); return this; }
  emit(ev, ...a) { (this.#h[ev] || []).forEach((fn) => fn(...a)); }
}

export class Host extends Emitter {
  constructor(name) {
    super();
    this.seats = [{ name, conn: null }]; // la place 0 est l'hôte
    this.capacity = 2;
    this.locked = false;
  }

  async open(tries = 3) {
    const Peer = await loadPeer();
    return new Promise((ok, ko) => {
      const code = newCode();
      const peer = new Peer(PREFIX + code);
      peer.on('open', () => { this.peer = peer; this.code = code; ok(code); });
      peer.on('connection', (conn) => this.#accept(conn));
      peer.on('error', (err) => {
        if (err.type === 'unavailable-id' && tries > 1) { peer.destroy(); this.open(tries - 1).then(ok, ko); return; }
        if (!this.peer) ko(new Error(friendly(err))); else this.emit('error', friendly(err));
      });
      peer.on('disconnected', () => { if (!peer.destroyed) peer.reconnect(); });
    });
  }

  #accept(conn) {
    conn.on('data', (msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'join') {
        const name = String(msg.name || 'Invité').slice(0, 16);
        const free = this.#freeSeat();
        if (this.locked || free < 0) { conn.send({ t: 'full' }); setTimeout(() => conn.close(), 300); return; }
        this.seats[free] = { name, conn };
        conn.seat = free;
        this.emit('lobby');
      } else if (msg.t === 'action' && conn.seat != null) {
        this.emit('action', conn.seat, msg.action);
      } else if (msg.t === 'rematch' && conn.seat != null) {
        this.emit('rematch', conn.seat);
      } else if (msg.t === 'emote' && conn.seat != null) {
        this.emit('emote', conn.seat, String(msg.e || '').slice(0, 4));
      }
    });
    conn.on('close', () => {
      if (conn.seat == null || this.seats[conn.seat]?.conn !== conn) return;
      const name = this.seats[conn.seat].name;
      this.seats[conn.seat] = null;
      this.emit('leave', conn.seat, name);
      this.emit('lobby');
    });
  }

  #freeSeat() {
    for (let i = 1; i < this.capacity; i++) if (!this.seats[i]) return i;
    return -1;
  }

  setCapacity(n) {
    this.capacity = n;
    // Ceux qui n'ont plus de place sont prévenus et déconnectés.
    for (let i = n; i < this.seats.length; i++) {
      const s = this.seats[i];
      if (s?.conn) { s.conn.send({ t: 'full' }); setTimeout(() => s.conn.close(), 300); }
    }
    this.seats.length = Math.min(this.seats.length, n);
    this.emit('lobby');
  }

  get names() { return Array.from({ length: this.capacity }, (_, i) => this.seats[i]?.name ?? null); }
  get full() { return this.names.every(Boolean); }

  send(seat, msg) { this.seats[seat]?.conn?.open && this.seats[seat].conn.send(msg); }
  broadcast(msgFor) {
    this.seats.forEach((s, i) => { if (s?.conn?.open) s.conn.send(typeof msgFor === 'function' ? msgFor(i) : msgFor); });
  }

  close() { this.peer?.destroy(); }
}

export class Guest extends Emitter {
  constructor(name) { super(); this.name = name; }

  async join(code) {
    const Peer = await loadPeer();
    return new Promise((ok, ko) => {
      const peer = new Peer();
      this.peer = peer;
      let settled = false;
      const fail = (msg) => { if (!settled) { settled = true; ko(new Error(msg)); } else this.emit('error', msg); };
      peer.on('error', (err) => fail(friendly(err)));
      peer.on('open', () => {
        const conn = peer.connect(PREFIX + code.toUpperCase(), { reliable: true });
        this.conn = conn;
        const timer = setTimeout(() => fail('La partie ne répond pas. Vérifie le code.'), 15000);
        conn.on('open', () => { clearTimeout(timer); conn.send({ t: 'join', name: this.name }); settled = true; ok(); });
        conn.on('data', (msg) => {
          if (msg?.t === 'full') { this.full = true; this.emit('full'); }
          else if (msg?.t) this.emit(msg.t, msg);
        });
        conn.on('close', () => { if (!this.closing && !this.full) this.emit('closed'); });
      });
    });
  }

  send(msg) { if (this.conn?.open) this.conn.send(msg); }
  close() { this.closing = true; this.peer?.destroy(); }
}
