'use strict';
// One signed Windows host per room. The private signing key never leaves the host PC.
// In-memory state only. Browser frames use separate, encrypted, directional channels.
const { createPublicKey, randomBytes, verify } = require('node:crypto');
const hostKey = createPublicKey({
  key: Buffer.from('MCowBQYDK2VwAyEAN1aJVe1yHAk0Lo66ZkRDME7D5RTHABxjF/z2e/kW/zU=', 'base64'),
  format: 'der',
  type: 'spki',
});
const route = '/being-benjamin/unreal/v1';
const maxPayload = 352 * 1024;
const random = (n = 32) => randomBytes(n).toString('base64url');
const valid = (s, n) => typeof s === 'string' && s.length === n && /^[A-Za-z0-9_-]+$/.test(s);
const local = /^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/;
const send = (peer, data) => {
  if (peer && !peer.ended && peer.ws.readyState === 1) peer.ws.send(JSON.stringify(data));
};
function createHub({ guestOrigin = 'https://bnapsen.com' } = {}) {
  const rooms = new Map(),
    peers = new Set();
  function drop(p, why) {
    if (!p || p.ended) return;
    p.ended = true;
    peers.delete(p);
    const r = p.room;
    if (r && r.host === p) {
      rooms.delete(r.id);
      drop(r.guest, why === 'end' ? 'ended' : 'reconnect');
    } else if (r && r.guest === p) {
      r.guest = null;
      send(r.host, { t: 'left', id: p.id });
    }
    p.room = null;
    if (p.ws.readyState === 1) p.ws.close(4000, why);
  }
  function register(p, m) {
    if (!valid(m.room, 43)) return drop(p, 'invalid');
    if (m.t === 'host' && p.local && valid(m.signature, 86)) {
      const data = Buffer.from('BNAPSEN-Together-v1/' + m.room + '/' + p.nonce);
      if (!verify(null, data, hostKey, Buffer.from(m.signature, 'base64url'))) return drop(p, 'invalid');
      // Only a fresh signature can take over a stale host socket after a connection loss.
      if (rooms.has(m.room)) drop(rooms.get(m.room).host, 'reconnect');
      if (rooms.size >= 2) return drop(p, 'busy');
      const room = { id: m.room, host: p, guest: null };
      p.room = room;
      rooms.set(m.room, room);
      return send(p, { t: 'open' });
    }
    if (m.t !== 'join' || !p.visitor || !valid(m.client, 32) || typeof m.name !== 'string')
      return drop(p, 'invalid');
    const room = rooms.get(m.room);
    if (!room) return drop(p, 'missing');
    const name = m.name
      .normalize('NFKC')
      .replace(/[^\p{L}\p{N} ._-]/gu, '')
      .trim()
      .slice(0, 20);
    if (!name) return drop(p, 'name');
    if (room.guest) {
      if (room.guest.client !== m.client) return drop(p, 'full');
      drop(room.guest, 'replaced');
    }
    p.id = random(24);
    p.client = m.client;
    p.room = room;
    room.guest = p;
    p.joined = Date.now();
    send(p, { t: 'waiting', id: p.id });
    send(room.host, { t: 'knock', id: p.id, name, client: m.client });
  }
  function receive(p, data, binary) {
    if (p.ended) return;
    const now = Date.now();
    if (now - p.window >= 2000) {
      p.window = now;
      p.bytes = p.count = 0;
    }
    p.bytes += data.length;
    const r = p.room,
      host = r && r.host === p;
    if (++p.count > 240 || p.bytes > (host ? 1600000 : 34000)) return drop(p, 'limit');
    if (binary) {
      if (!r || data.length < 21 || data.length > (host ? maxPayload : 128)) return drop(p, 'invalid');
      // A couple of in-flight video frames can follow a guest's departure.
      if (!r.guest?.active) return host ? undefined : drop(p, 'pending');
      const other = host ? r.guest : r.host;
      if (other.ws.readyState !== 1) return;
      if (other.ws.bufferedAmount > (host ? 152000 : 8192)) {
        if (host && now - (r.lastDrop || 0) > 350) {
          send(p, { t: 'sync' });
          r.lastDrop = now;
        }
        return;
      }
      other.ws.send(data, { binary: true, compress: false });
      return;
    }
    if (data.length > 600) return drop(p, 'invalid');
    let m;
    try {
      m = JSON.parse(data.toString());
    } catch {
      return drop(p, 'invalid');
    }
    if (!m || typeof m.t !== 'string') return drop(p, 'invalid');
    if (!r) return register(p, m);
    if (m.t === 'ping' && Number.isSafeInteger(m.n)) return send(p, { t: 'pong', n: m.n });
    if (m.t === 'end') return drop(p, 'end');
    if (!host) return drop(p, 'invalid');
    const g = r.guest;
    if (!g || m.id !== g.id) return;
    if (m.t === 'accept' && !g.active) {
      g.active = true;
      send(p, { t: 'paired', id: g.id });
      send(g, { t: 'paired', id: g.id });
    } else if (m.t === 'remove') drop(g, g.active ? 'removed' : 'declined');
  }
  const timer = setInterval(() => {
    const now = Date.now();
    for (const p of peers) {
      if (!p.room && now - p.start > 10000) drop(p, 'timeout');
      else if (p.joined && !p.active && now - p.joined > 75000) drop(p, 'unanswered');
      else if (now - p.pong > 42000) {
        drop(p, 'reconnect');
        p.ws.terminate();
      } else if (p.ws.readyState === 1) p.ws.ping();
    }
  }, 13000);
  timer.unref();
  function attach(ws, origin) {
    ws.on('error', () => ws.terminate());
    if (peers.size >= 64 || (!local.test(origin) && origin !== guestOrigin)) return ws.close(4000, 'invalid');
    const now = Date.now();
    const p = {
      ws,
      visitor: origin === guestOrigin,
      local: local.test(origin),
      nonce: random(),
      start: now,
      window: now,
      bytes: 0,
      count: 0,
      pong: now,
    };
    peers.add(p);
    ws.on('pong', () => {
      p.pong = Date.now();
    });
    ws.on('message', (data, binary) => receive(p, data, binary));
    ws.once('close', () => drop(p, 'reconnect'));
    send(p, { t: 'hello', challenge: p.nonce });
  }
  function shutdown() {
    clearInterval(timer);
    for (const p of [...peers]) drop(p, 'reconnect');
  }
  return { attach, shutdown };
}
module.exports = { route, maxPayload, createHub };
