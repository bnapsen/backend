'use strict';
// One room, two independently simulated cars. No save files or account data live here.
const { randomBytes, randomInt } = require('node:crypto');
const sim = require('./drive-sim.js');
const area = sim.world(require('./drive-streets.json'));
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LIMIT = 40,
  RESERVE = 45000;
const round = (x) => Math.round(x * 1000) / 1000;
function packet(p) {
  if (!p) return null;
  const c = p.car;
  return {
    name: p.name,
    paint: p.paint,
    connected: !!p.ws,
    ready: p.ready,
    ack: p.ack,
    x: round(c.x),
    z: round(c.z),
    a: round(c.a),
    v: round(c.v),
    slip: round(c.slip),
    steer: round(c.steer),
    charge: round(c.charge),
    keys: c.keys,
    metres: round(c.metres),
    gate: c.gate,
    finish: round(c.finish),
    hit: round(c.hit),
    boost: c.boost,
    rev: c.rev,
  };
}
function send(ws, object) {
  if (ws?.readyState === 1 && ws.bufferedAmount < 60000) ws.send(JSON.stringify(object));
}
function close(ws, reason) {
  send(ws, { type: 'reject', reason });
  if (ws.readyState === 1) ws.close(4000, reason);
}
function createHub() {
  const rooms = new Map();
  let timer = null,
    previous = 0,
    remaining = 0,
    frame = 0;
  function code() {
    let c;
    do {
      c = Array.from({ length: 7 }, () => ABC[randomInt(ABC.length)]).join('');
    } while (rooms.has(c));
    return c;
  }
  function snapshot(room) {
    const state = {
      type: 'state',
      frame,
      mode: room.mode,
      race: room.race,
      elapsed: round(room.elapsed),
      cars: room.players.map(packet),
    };
    for (const p of room.players) if (p) send(p.ws, state);
  }
  function finishTour(room) {
    room.mode = 'drive';
    room.elapsed = 0;
    for (const p of room.players)
      if (p) {
        p.ready = false;
        p.car.finish = 0;
        p.car.gate = 0;
      }
  }
  function drop(room, slot) {
    room.players[slot] = null;
    if (!room.players.some((p) => p)) rooms.delete(room.code);
    else {
      if (room.mode !== 'drive') finishTour(room);
      for (const p of room.players) if (p) p.ready = false;
      snapshot(room);
    }
  }
  function join(ws, msg) {
    let room, p, slot;
    if (msg.act === 'host') {
      if (rooms.size >= LIMIT) return close(ws, 'busy');
      room = { code: code(), players: [null, null], mode: 'drive', race: 0, elapsed: 0, ended: 0 };
      rooms.set(room.code, room);
      slot = 0;
    } else {
      if (typeof msg.room !== 'string' || !/^[A-Z2-9]{7}$/.test(msg.room)) return close(ws, 'code');
      room = rooms.get(msg.room);
      if (!room) return close(ws, 'missing');
      if (msg.act === 'resume') {
        slot = room.players.findIndex((player) => player && player.token === msg.token);
        if (slot < 0) return close(ws, 'expired');
        p = room.players[slot];
        if (p.ws) return close(ws, 'active');
      } else {
        slot = room.players.indexOf(null);
        if (slot < 0) return close(ws, room.players.every((e) => e.ws) ? 'full' : 'reserved');
        if (!room.players.some((e) => e?.ws)) return close(ws, 'missing');
      }
    }
    if (!p) {
      const other = room.players[1 - slot];
      let paint = Number.isInteger(msg.paint) && sim.palette[msg.paint] ? msg.paint : slot;
      if (paint === other?.paint) paint = (paint + 1) % sim.palette.length;
      const vehicle = other ? sim.beside(area, other.car, slot) : sim.car(area, slot, msg.pose);
      p = {
        token: randomBytes(20).toString('hex'),
        name: sim.safeName(msg.name, slot),
        paint,
        car: vehicle,
        ready: false,
      };
      room.players[slot] = p;
    }
    p.ws = ws;
    p.until = 0;
    p.ack = 0;
    p.keys = 0;
    p.commandAt = 0;
    p.seen = performance.now();
    send(ws, { type: 'welcome', room: room.code, slot, token: p.token });
    snapshot(room);
    if (!timer) {
      previous = performance.now();
      timer = setInterval(tick, 1000 / 60);
      timer.unref();
    }
    return { room, slot, p };
  }
  function tour(room, p) {
    if (room.mode === 'results') {
      finishTour(room);
      return;
    }
    if (room.mode !== 'drive') return;
    const active = room.players.filter((a) => a?.ws);
    if (active.length < 2) {
      send(p.ws, { type: 'notice', reason: 'partner' });
      return;
    }
    p.ready = !p.ready;
    if (!active.every((a) => a.ready)) return;
    room.race++;
    room.mode = 'race';
    room.elapsed = -3;
    room.ended = 0;
    room.players.forEach((a, i) => {
      const c = sim.car(area, i);
      c.rev = a.car.rev + 1;
      c.metres = a.car.metres;
      a.car = c;
      a.ready = false;
      a.keys = 0;
    });
  }
  function tick() {
    const now = performance.now();
    remaining += Math.min(0.15, (now - previous) / 1000);
    previous = now;
    while (remaining >= sim.DT) {
      remaining -= sim.DT;
      frame++;
      for (const room of rooms.values()) {
        const race = room.mode === 'race';
        if (room.mode !== 'drive') room.elapsed += sim.DT;
        for (let slot = 0; slot < 2; slot++) {
          const p = room.players[slot];
          if (!p) continue;
          if (!p.ws && p.until <= now) {
            drop(room, slot);
            continue;
          }
          if (now - p.seen > 450) p.keys = 0;
          if (room.elapsed < 0) continue;
          const input = p.ws && !p.car.finish ? p.keys : 0;
          sim.step(area, p.car, input);
          if (race && !p.car.finish) {
            sim.progress(area, p.car, room.elapsed);
            if (p.car.finish && !room.ended) room.ended = room.elapsed;
          }
        }
        if (room.elapsed >= 0 && !room.players.some((p) => p?.car.finish))
          sim.collide(area, room.players[0]?.car, room.players[1]?.car);
        if (
          room.mode === 'race' &&
          ((room.ended && (room.players.every((p) => p?.car.finish) || room.elapsed - room.ended > 35)) ||
            room.elapsed > 600)
        ) {
          room.mode = 'results';
          room.ended = room.elapsed;
        }
        if (room.mode === 'results' && room.elapsed - room.ended > 14) finishTour(room);
        if (frame % 3 === 0) snapshot(room);
      }
    }
    if (!rooms.size && timer) {
      clearInterval(timer);
      timer = null;
      remaining = 0;
    }
  }
  function attach(ws, allowed) {
    ws.on('error', () => {});
    if (!allowed) return close(ws, 'origin');
    let session = null,
      messages = 0,
      start = performance.now(),
      deliberate = false;
    const timeout = setTimeout(() => close(ws, 'timeout'), 10000);
    timeout.unref();
    ws.on('close', () => {
      clearTimeout(timeout);
      if (!session) return;
      const { room, slot, p } = session;
      if (p.ws !== ws) return;
      p.ws = null;
      p.keys = 0;
      p.ready = false;
      p.until = performance.now() + RESERVE;
      if (deliberate) drop(room, slot);
      else snapshot(room);
    });
    ws.on('message', (buffer, binary) => {
      const now = performance.now();
      if (now - start > 1000) {
        start = now;
        messages = 0;
      }
      if (binary || buffer.length > 1024 || ++messages > 90) return close(ws, 'invalid');
      let msg;
      try {
        msg = JSON.parse(String(buffer));
      } catch {
        return close(ws, 'invalid');
      }
      if (!msg || typeof msg.act !== 'string') return close(ws, 'invalid');
      if (!session) {
        if (!['host', 'join', 'resume'].includes(msg.act)) return close(ws, 'invalid');
        session = join(ws, msg);
        clearTimeout(timeout);
        return;
      }
      const { p, room, slot } = session;
      if (p.ws !== ws) return;
      if (msg.act === 'input') {
        if (
          Number.isSafeInteger(msg.seq) &&
          msg.seq > p.ack &&
          Number.isInteger(msg.keys) &&
          msg.keys >= 0 &&
          msg.keys <= 63
        ) {
          p.keys = msg.keys;
          p.ack = msg.seq;
          p.seen = now;
        }
      } else if (msg.act === 'ping') {
        if (Number.isSafeInteger(msg.time)) send(ws, { type: 'pong', time: msg.time });
      } else if (msg.act === 'leave') {
        deliberate = true;
        ws.close(1000);
      } else if (now > p.commandAt) {
        p.commandAt = now + 450;
        if (msg.act === 'reset' && !p.car.finish && room.elapsed >= 0) {
          sim.reset(area, p.car, slot, room.mode === 'race', room.players[1 - slot]?.car);
          p.keys = 0;
        } else if (msg.act === 'race') tour(room, p);
        else if (msg.act === 'cancel' && room.mode === 'race') finishTour(room);
        snapshot(room);
      }
    });
  }
  return {
    attach,
    shutdown() {
      if (timer) clearInterval(timer);
      timer = null;
      rooms.clear();
    },
  };
}
module.exports = { createHub };
