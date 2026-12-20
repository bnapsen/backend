// Shared, fixed-step car simulation. Metres, +X east, +Z south. Headings increase clockwise.
((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BenjaminDrive = factory();
})(globalThis, () => {
  'use strict';
  const DT = 1 / 60,
    CELL = 48,
    TAU = 2 * Math.PI;
  const UP = 1,
    DOWN = 2,
    LEFT = 4,
    RIGHT = 8,
    BOOST = 16,
    SLIDE = 32;
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const angle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const cell = (x, z) => Math.floor(x / CELL) * 10000 + Math.floor(z / CELL);
  const d2 = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
  const toward = (a, b, step) => a + clamp(b - a, -step, step);
  const defaultGrid = [-453.4, 121.5, -1.5753];
  const START = 'Monroe St Bridge';
  const palette = ['Pearl', 'Sunset', 'Glacier', 'Lime', 'Violet', 'Graphite'];

  function world(data) {
    const index = new Map(),
      segments = [];
    for (const [name, radius, bridge, points] of data.roads) {
      for (let i = 2; i < points.length; i += 2) {
        const x = points[i - 2],
          z = points[i - 1],
          dx = points[i] - x,
          dz = points[i + 1] - z;
        const length = Math.hypot(dx, dz);
        if (length < 0.08) continue;
        const s = { x, z, dx: dx / length, dz: dz / length, length, radius, bridge, name };
        segments.push(s);
        const pad = radius + 9;
        for (
          let j = Math.floor((x + Math.min(0, dx) - pad) / CELL);
          j <= Math.floor((x + Math.max(0, dx) + pad) / CELL);
          j++
        ) {
          for (
            let k = Math.floor((z + Math.min(0, dz) - pad) / CELL);
            k <= Math.floor((z + Math.max(0, dz) + pad) / CELL);
            k++
          ) {
            const id = j * 10000 + k;
            if (!index.has(id)) index.set(id, []);
            index.get(id).push(s);
          }
        }
      }
    }
    const route = [],
      turns = [];
    let total = 0;
    for (let i = 0; i < data.course.length - 2; i += 2) {
      const x = data.course[i],
        z = data.course[i + 1],
        dx = data.course[i + 2] - x,
        dz = data.course[i + 3] - z;
      const len = Math.hypot(dx, dz);
      route.push({ x, z, len, a: Math.atan2(dz, dx), at: total });
      total += len;
    }
    for (let i = 0; i < route.length; i++) {
      const s = route[i],
        delta = angle(s.a - route[(i + route.length - 1) % route.length].a);
      if (Math.abs(delta) > 0.82) turns.push({ ...s, dir: Math.sign(delta) });
    }
    function at(dist) {
      dist = clamp(dist, 0, total);
      let seg = route[0];
      for (const r of route) if (r.at <= dist) seg = r;
      return {
        x: seg.x + Math.cos(seg.a) * (dist - seg.at),
        z: seg.z + Math.sin(seg.a) * (dist - seg.at),
        a: seg.a,
        at: dist,
      };
    }
    const gates = [];
    for (let p = 68; p < total - 25; p += 69) gates.push(at(p));
    for (const t of turns)
      if (t.at > 25 && t.at < total - 25) {
        const k = gates.findIndex((g) => Math.abs(g.at - t.at) < 26);
        if (k !== -1) gates.splice(k, 1);
        gates.push(at(t.at));
      }
    gates.sort((a, b) => a.at - b.at);
    gates.push(at(total));
    return {
      index,
      segments,
      bounds: data.bounds,
      crossings: data.crossings,
      course: data.course,
      total,
      turns,
      gates,
      at,
    };
  }

  function road(map, x, z) {
    let best = null,
      min = Infinity;
    for (const s of map.index.get(cell(x, z)) || []) {
      const t = clamp((x - s.x) * s.dx + (z - s.z) * s.dz, 0, s.length);
      const px = s.x + s.dx * t,
        pz = s.z + s.dz * t,
        dx = x - px,
        dz = z - pz;
      const distance = Math.hypot(dx, dz);
      const gap = distance - s.radius;
      if (gap < min) {
        best = { s, px, pz, distance, gap, nx: dx / (distance || 1), nz: dz / (distance || 1) };
        min = gap;
      }
    }
    return best;
  }

  function car(map, slot = 0, start = null) {
    let [x, z, a] = defaultGrid;
    x += slot === 0 ? 2.2 : -2.2;
    if (Array.isArray(start) && start.length === 3 && start.every(Number.isFinite)) {
      const hit = road(map, start[0], start[1]);
      if (hit && hit.gap <= -1.1) [x, z, a] = start;
    }
    return {
      x,
      z,
      a: angle(a),
      v: 0,
      slip: 0,
      steer: 0,
      charge: 100,
      keys: 0,
      metres: 0,
      gate: 0,
      finish: 0,
      hit: 0,
      rev: 0,
      boost: 0,
    };
  }
  function beside(map, other, slot) {
    for (const [u, w] of [
      [0, -4.2],
      [0, 4.2],
      [-6, 0],
      [6, 0],
      [-12, 0],
      [12, 0],
    ]) {
      const x = other.x + Math.cos(other.a) * u - Math.sin(other.a) * w;
      const z = other.z + Math.sin(other.a) * u + Math.cos(other.a) * w;
      if (road(map, x, z)?.gap < -1.5) return car(map, slot, [x, z, other.a]);
    }
    return car(map, slot);
  }
  function reset(map, c, slot, racing, partner = null) {
    let pose = null;
    if (racing && c.gate) {
      const g = map.at(map.gates[c.gate - 1].at + 1);
      pose = [g.x, g.z, g.a];
    }
    const fresh = !racing && partner ? beside(map, partner, slot) : car(map, slot, pose);
    Object.assign(c, fresh, {
      rev: c.rev + 1,
      metres: c.metres,
      gate: c.gate,
      finish: c.finish,
      charge: c.charge,
    });
  }
  function wall(map, c, priorX, priorZ) {
    const h = road(map, c.x, c.z);
    if (!h) {
      c.x = priorX;
      c.z = priorZ;
      c.v *= 0.45;
      c.slip = 0;
      return;
    }
    const penetration = h.gap + 1.2;
    if (penetration <= 0) return;
    c.x -= penetration * h.nx;
    c.z -= penetration * h.nz;
    const cos = Math.cos(c.a),
      sin = Math.sin(c.a);
    const f = cos * h.nx + sin * h.nz,
      r = cos * h.nz - sin * h.nx;
    const impact = c.v * f + c.slip * r;
    if (impact > 0) {
      c.v -= impact * f * 1.12;
      c.slip -= impact * r * 1.09;
      if (impact > 5) c.hit = 0.38;
      if (Math.abs(f) < 0.96 && Math.abs(c.v) > 2) {
        c.a = angle(c.a - angle(Math.asin(clamp(f, -1, 1))) * Math.sign(r) * 0.19);
      }
    }
  }
  function step(map, c, keys, dt = DT) {
    const up = !!(keys & UP),
      down = !!(keys & DOWN),
      drift = !!(keys & SLIDE);
    const boost = !!(keys & BOOST) && !down && c.charge > 0 && c.v >= -1;
    c.boost = boost ? 1 : 0;
    c.keys = keys;
    c.hit = Math.max(0, c.hit - dt);
    c.charge = clamp(c.charge + dt * (boost ? -26 : keys & BOOST ? 0 : 13), 0, 100);
    const oldX = c.x,
      oldZ = c.z;
    if (down && up) c.v = toward(c.v, 0, 33 * dt);
    else if (down) c.v = toward(c.v, -16, (c.v > 0 ? 39 : 10) * dt);
    else if (boost) c.v = toward(c.v, 111.76, (c.v < 45 ? 42 : 31) * dt);
    else if (up) c.v = toward(c.v, 64, (c.v < 0 ? 29 : c.v > 64 ? 11 : 16 - c.v * 0.108) * dt);
    else c.v = toward(c.v, 0, (4 + Math.abs(c.v) * 0.095) * dt);
    const wish = Number(!!(keys & RIGHT)) - Number(!!(keys & LEFT));
    c.steer = toward(c.steer, wish, dt * (wish ? 6.4 : 8.5));
    const speed = Math.abs(c.v);
    const yaw =
      c.steer *
      Math.sign(c.v) *
      Math.min(speed * 0.25, (drift ? 3.17 : 2.06) / (1 + speed * (drift ? 0.012 : 0.022))) *
      dt;
    const slip = c.slip;
    c.slip = (c.slip - c.v * yaw) * Math.exp(-(drift ? 1.7 : 12) * dt);
    c.v += slip * yaw * (drift ? 0.55 : 0.26);
    if (drift) c.v = toward(c.v, 0, dt * (5 + speed * 0.22));
    c.a = angle(c.a + yaw);
    const co = Math.cos(c.a),
      si = Math.sin(c.a);
    c.x += (co * c.v - si * c.slip) * dt;
    c.z += (si * c.v + co * c.slip) * dt;
    wall(map, c, oldX, oldZ);
    c.metres += Math.hypot(c.x - oldX, c.z - oldZ);
  }
  function collide(map, a, b) {
    if (!a || !b || d2(a, b) > 32) return;
    let best = 100,
      dx = 0,
      dz = 0;
    for (const i of [-1.25, 0, 1.25])
      for (const j of [-1.25, 0, 1.25]) {
        const x = a.x - b.x + Math.cos(a.a) * i - Math.cos(b.a) * j;
        const z = a.z - b.z + Math.sin(a.a) * i - Math.sin(b.a) * j;
        const d = x * x + z * z;
        if (d < best) {
          best = d;
          dx = x;
          dz = z;
        }
      }
    if (best >= 4.41) return;
    const d = Math.sqrt(best);
    dx = d < 0.0001 ? 1 : dx / d;
    dz = d < 0.0001 ? 0 : dz / d;
    const ca = Math.cos(a.a),
      sa = Math.sin(a.a),
      cb = Math.cos(b.a),
      sb = Math.sin(b.a);
    const closing =
      (b.v * cb - b.slip * sb - a.v * ca + a.slip * sa) * dx +
      (b.v * sb + b.slip * cb - a.v * sa - a.slip * ca) * dz;
    const impulse = clamp(closing * 0.66, 0, 65);
    for (const [c, s] of [
      [a, 1],
      [b, -1],
    ]) {
      const x = c.x,
        z = c.z;
      c.x += s * dx * (2.1 - d) * 0.51;
      c.z += s * dz * (2.1 - d) * 0.51;
      c.v = clamp(c.v + s * impulse * (Math.cos(c.a) * dx + Math.sin(c.a) * dz), -35, 112);
      c.slip = clamp(c.slip + s * impulse * (Math.cos(c.a) * dz - Math.sin(c.a) * dx), -32, 32);
      if (impulse > 3) c.hit = 0.38;
      wall(map, c, x, z);
    }
  }
  function progress(map, c, seconds) {
    const target = map.gates[c.gate];
    if (!target || c.finish || d2(c, target) > 13 * 13) return;
    // Cross the actual gate line. At intersections allow a driver to clip the inside corner.
    const dx = c.x - target.x,
      dz = c.z - target.z;
    const across = dx * Math.cos(target.a) + dz * Math.sin(target.a);
    const turn = map.turns.some((t) => Math.abs(t.at - target.at) < 0.01);
    if ((across >= -1.5 && across <= 7) || (turn && d2(c, target) < 10.5 * 10.5)) {
      c.gate++;
      if (c.gate === map.gates.length) c.finish = Math.max(0.001, seconds);
    }
  }
  function safeName(name, slot) {
    return (
      (typeof name === 'string' ? name : '')
        .normalize('NFKC')
        .replace(/[^\p{L}\p{N} ._'-]/gu, '')
        .trim()
        .slice(0, 16) || 'Driver ' + (slot + 1)
    );
  }
  return {
    DT,
    TAU,
    START,
    UP,
    DOWN,
    LEFT,
    RIGHT,
    BOOST,
    SLIDE,
    clamp,
    angle,
    d2,
    world,
    road,
    car,
    beside,
    reset,
    step,
    collide,
    progress,
    safeName,
    palette,
  };
});
