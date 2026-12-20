// Shared by the BNAPSEN guest page and the private loopback launcher.
// The invitation stays in the URL fragment or in memory. Only its hash routes the room.
const encode = (value) => new TextEncoder().encode(value);
const b64 = (bytes) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
export const newCode = () => Array.from(random(16), (n) => alphabet[n & 31]).join('');
export const formatCode = (code) => code.match(/.{1,4}/g)?.join('-') || '';
export function parseCode(text) {
  const code = text.trim().split('#').pop().replace(/[\s-]/g, '').toUpperCase();
  return code.length === 16 && [...code].every((c) => alphabet.includes(c)) ? code : '';
}
export const route = '/being-benjamin/unreal/v1';
export const service = 'wss://nova-arcade-backend-1000121513328.us-central1.run.app';
const sendJSON = (socket, m) => {
  if (socket?.readyState === 1) socket.send(JSON.stringify(m));
};
async function mediaChannel(code, id, host, ws, deliver) {
  // New pair id on every connection. Separate keys and monotonic counters for each direction.
  const base = await crypto.subtle.importKey('raw', encode(code), 'HKDF', false, ['deriveKey']);
  const derive = (label) =>
    crypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: encode(id),
        info: encode('bnapsen.together.v1/' + label),
      },
      base,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  const [toGuest, toHost] = await Promise.all([derive('video'), derive('actions')]);
  const tx = host ? toGuest : toHost,
    rx = host ? toHost : toGuest;
  let output = 0,
    input = 0,
    live = true,
    pending = 0,
    backlog = 0,
    out = Promise.resolve(),
    incoming = Promise.resolve();
  function cipher(sequence) {
    const iv = new Uint8Array(12);
    new DataView(iv.buffer).setUint32(8, sequence);
    return { name: 'AES-GCM', iv };
  }
  return {
    close() {
      live = false;
    },
    send(bytes) {
      if (
        !live ||
        pending >= 4 ||
        ws.readyState !== 1 ||
        ws.bufferedAmount > (host ? 175000 : 5000) ||
        bytes.length > (host ? 355000 : 108)
      )
        return false;
      const n = ++output;
      if (n >= 0xffffffff) {
        ws.close(4001);
        return false;
      }
      pending++;
      out = out
        .then(async () => {
          if (!live) return;
          const sealed = await crypto.subtle.encrypt(cipher(n), tx, bytes);
          const packet = new Uint8Array(4 + sealed.byteLength);
          new DataView(packet.buffer).setUint32(0, n);
          packet.set(new Uint8Array(sealed), 4);
          if (live && ws.readyState === 1) ws.send(packet);
        })
        .catch(() => {
          if (live) ws.close(4001);
        })
        .finally(() => pending--);
      return true;
    },
    read(packet) {
      if (!live || packet.byteLength < 21 || packet.byteLength > (host ? 128 : 360448)) return;
      const n = new DataView(packet).getUint32(0);
      if (n <= input) return;
      if (++backlog > 36) {
        ws.close(4001);
        return;
      }
      input = n;
      incoming = incoming
        .then(async () => {
          if (!live) return;
          const raw = await crypto.subtle.decrypt(cipher(n), rx, new Uint8Array(packet, 4));
          if (live) deliver(new Uint8Array(raw));
        })
        .catch(() => {
          if (live) ws.close(4002);
        })
        .finally(() => backlog--);
    },
  };
}
export class Room {
  constructor({ host = false, endpoint = service, code, name = '', prove, event, receive }) {
    Object.assign(this, { host, endpoint, code, name, prove, event, receive });
    this.client = b64(random(24));
    this.started = performance.now();
    this.ended = false;
    this.tries = 0;
    this.open();
  }
  async open() {
    if (this.ended) return;
    this.room ||= b64(
      new Uint8Array(await crypto.subtle.digest('SHA-256', encode('BNAPSEN/v1/' + this.code)))
    );
    if (this.ended) return;
    const ws = (this.ws = new WebSocket(this.endpoint + route));
    ws.binaryType = 'arraybuffer';
    ws.onmessage = async (e) => {
      if (this.ended || ws !== this.ws) return;
      if (typeof e.data !== 'string') {
        this.media?.read(e.data);
        return;
      }
      try {
        const m = JSON.parse(e.data);
        if (m.t === 'hello') {
          if (this.host) {
            const signature = await this.prove(this.room, m.challenge);
            if (ws === this.ws && !this.ended) sendJSON(ws, { t: 'host', room: this.room, signature });
          } else sendJSON(ws, { t: 'join', room: this.room, name: this.name, client: this.client });
        } else if (m.t === 'paired') {
          if (m.id !== this.id) return;
          this.clearMedia();
          const channel = await mediaChannel(this.code, m.id, this.host, ws, this.receive);
          if (ws !== this.ws || this.ended || m.id !== this.id) {
            channel.close();
            return;
          }
          this.media = channel;
          this.tries = 0;
          this.started = 0;
          this.event('paired', m);
        } else if (m.t === 'pong') {
          this.event('ping', { ms: Math.max(0, Math.round(performance.now() - m.n)) });
        } else {
          if (m.t === 'knock' || m.t === 'waiting') this.id = m.id;
          if (m.t === 'left' && m.id === this.id) {
            this.clearMedia();
            this.id = null;
          }
          if (m.t === 'open' || m.t === 'waiting') {
            this.tries = 0;
            clearInterval(this.ping);
            this.ping = setInterval(
              () => sendJSON(ws, { t: 'ping', n: Math.round(performance.now()) }),
              3200
            );
          }
          this.event(m.t, m);
        }
      } catch {
        if (ws === this.ws) ws.close(4001);
      }
    };
    ws.onclose = (e) => {
      if (this.ended || ws !== this.ws) return;
      this.clearMedia();
      clearInterval(this.ping);
      this.id = null;
      this.started ||= performance.now();
      const why = e.reason || 'network';
      if (
        [
          'declined',
          'ended',
          'removed',
          'invalid',
          'unanswered',
          'name',
          'full',
          'replaced',
          'limit',
        ].includes(why) ||
        (!this.host && performance.now() - this.started > 35000)
      ) {
        this.close();
        this.event('closed', { why });
        return;
      }
      this.event('retry', { why });
      this.timer = setTimeout(
        () => this.open(),
        Math.min(3200, 580 + this.tries++ * 340) + Math.random() * 220
      );
    };
  }
  clearMedia() {
    this.media?.close();
    this.media = null;
  }
  send(bytes) {
    return this.media?.send(bytes) || false;
  }
  accept() {
    if (this.host && this.id) sendJSON(this.ws, { t: 'accept', id: this.id });
  }
  remove() {
    this.clearMedia();
    if (this.host && this.id) sendJSON(this.ws, { t: 'remove', id: this.id });
  }
  close() {
    this.ended = true;
    this.clearMedia();
    clearInterval(this.ping);
    clearTimeout(this.timer);
    if (this.ws) {
      sendJSON(this.ws, { t: 'end' });
      this.ws.close(1000);
    }
  }
}
