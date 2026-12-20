import { riverEdges, islands } from './scene.mjs';
const S = globalThis.BenjaminDrive;
const path = (ctx, arr) => {
  ctx.beginPath();
  for (let i = 0; i < arr.length; i += 2) ctx.lineTo(arr[i], arr[i + 1]);
};
const roads = ['#405453', '#c6d0bf'];
function pixel(ctx, p, shade, rad, a) {
  ctx.save();
  ctx.translate(p.x, p.z);
  ctx.beginPath();
  ctx.arc(0, 0, rad * 1.38, 0, Math.PI * 2);
  ctx.fillStyle = '#092832b8';
  ctx.fill();
  ctx.rotate(a);
  path(ctx, [rad * 1.25, 0, -rad * 0.9, -rad * 0.82, -rad * 0.48, 0, -rad * 0.9, rad * 0.82]);
  ctx.closePath();
  ctx.fillStyle = shade;
  ctx.fill();
  ctx.restore();
}
// Detailed top-down driving view for devices without hardware graphics.
function overheadCar(ctx, p, zoom, shade) {
  ctx.save();
  ctx.translate(p.x, p.z);
  ctx.rotate(p.a);
  const k = Math.min(1.54, Math.max(1, 18 / (4.8 * zoom)));
  ctx.scale(k, k);
  ctx.fillStyle = '#0007';
  ctx.fillRect(-2.41, -0.86, 5, 2.03);
  ctx.fillStyle = '#111820';
  for (const side of [-1, 1])
    for (const ax of [-1.52, 1.4]) ctx.fillRect(ax - 0.38, side * 0.94 - 0.13, 0.76, 0.26);
  if (p.boost) {
    ctx.fillStyle = '#55eeff';
    for (const z of [-0.58, 0.58]) {
      path(ctx, [-2.15, z - 0.16, -4.65, z, -2.15, z + 0.16]);
      ctx.fill();
    }
  }
  ctx.fillStyle = ['#fffbee', '#fa6b38', '#37d9f5', '#b2ef47', '#c39bff', '#717e88'][p.paint] || shade;
  ctx.strokeStyle = '#14232a';
  ctx.lineWidth = 0.12;
  ctx.beginPath();
  ctx.roundRect(-2.32, -0.92, 4.7, 1.84, 0.42);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#203541';
  path(ctx, [0.41, -0.7, 1.14, -0.76, 1.14, 0.76, 0.41, 0.7]);
  ctx.fill();
  path(ctx, [-1.13, -0.65, -1.71, -0.72, -1.71, 0.72, -1.13, 0.65]);
  ctx.fill();
  for (const z of [-0.68, 0.68]) {
    ctx.fillStyle = '#faffde';
    ctx.fillRect(2.18, z - 0.12, 0.18, 0.28);
    ctx.fillStyle = '#ff4022';
    ctx.fillRect(-2.34, z - 0.14, 0.2, 0.35);
    ctx.fillStyle = '#273238';
    ctx.fillRect(-0.94, z - 0.08, 1.26, 0.15);
  }
  ctx.fillStyle = shade;
  path(ctx, [3.8, 0, 2.85, -0.53, 2.85, 0.53]);
  ctx.fill();
  ctx.restore();
}
function overheadRoads(ctx, map, hero, radius) {
  const local = map.segments.filter(
    (s) => Math.abs(s.x - hero.x) < radius + s.length && Math.abs(s.z - hero.z) < radius + s.length
  );
  ctx.save();
  ctx.lineCap = 'round';
  for (const [width, tone] of [
    [2.7, '#9ea79c'],
    [0, '#25333a'],
  ]) {
    ctx.strokeStyle = tone;
    for (const s of local) {
      ctx.lineWidth = 2 * s.radius + width;
      path(ctx, [s.x, s.z, s.x + s.dx * s.length, s.z + s.dz * s.length]);
      ctx.stroke();
    }
  }
  ctx.setLineDash([3.4, 3.2]);
  ctx.lineWidth = 0.32;
  ctx.strokeStyle = '#d5af6b';
  for (const s of local) {
    path(ctx, [s.x, s.z, s.x + s.dx * s.length, s.z + s.dz * s.length]);
    ctx.stroke();
  }
  ctx.restore();
}
function setup(map, buildings) {
  const [x0, z0, x1, z1] = map.bounds,
    scale = 0.56;
  const base = document.createElement('canvas');
  base.width = (x1 - x0) * scale;
  base.height = (z1 - z0) * scale;
  const pen = base.getContext('2d');
  pen.scale(scale, scale);
  pen.translate(-x0, -z0);
  pen.fillStyle = '#173138';
  pen.fillRect(x0, z0, x1 - x0, z1 - z0);
  pen.fillStyle = '#215649';
  pen.fillRect(-380, -377, 707, 416);
  pen.fillStyle = '#226b88';
  path(pen, riverEdges().flat());
  pen.fill();
  for (const [x, z, w, h] of islands) {
    pen.fillStyle = '#26544b';
    pen.beginPath();
    pen.ellipse(x, z, w, h, 0, 0, Math.PI * 2);
    pen.fill();
  }
  pen.fillStyle = '#344647';
  for (const [, r] of buildings) {
    path(pen, r);
    pen.fill();
  }
  pen.lineJoin = pen.lineCap = 'round';
  for (let i = 0; i < 2; i++) {
    pen.strokeStyle = roads[i];
    for (const s of map.segments) {
      if (i === 1 && s.radius < 8) continue;
      pen.lineWidth = i ? 4.4 : s.radius * 1.85;
      path(pen, [s.x, s.z, s.x + s.dx * s.length, s.z + s.dz * s.length]);
      pen.stroke();
    }
  }
  return { base, scale, x0, z0, x1, z1 };
}
export function navigation(map, buildings) {
  const { base, x0, x1, z0, z1 } = setup(map, buildings);
  const atlas = document.getElementById('radar'),
    at = atlas.getContext('2d');
  const labels = [
    [-690, -466, 'Courthouse'],
    [18, 0, 'Riverfront Park'],
    [134, 457, 'Downtown'],
    [-1414, 585, 'Browne’s Addition'],
    [947, -550, 'University District'],
    [175, -885, 'Spokane Arena'],
  ];
  function draw(ctx, current, peer, gate, big, topDown = false) {
    const c = ctx.canvas;
    const w = c.clientWidth,
      h = c.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    const hero = current || { x: -360, z: -10, a: 0 };
    const zoom = big
      ? Math.min((w - 27) / (x1 - x0), (h - 28) / (z1 - z0))
      : topDown
        ? current
          ? Math.max(w / 171, h / 207)
          : w / 1300
        : w / 580;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#10292e';
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w / 2, h * (topDown && current ? 0.68 : 0.5));
    ctx.scale(zoom, zoom);
    if (topDown && current) ctx.rotate(-hero.a - Math.PI * 0.5);
    ctx.translate(big ? -(x1 + x0) * 0.5 : -hero.x, big ? -(z1 + z0) * 0.5 : -hero.z);
    ctx.drawImage(base, x0, z0, x1 - x0, z1 - z0);
    if (topDown && current) overheadRoads(ctx, map, current, (Math.hypot(w, h) / zoom) * 0.79);
    const race = gate != null;
    if (big || race) {
      path(ctx, map.course);
      ctx.lineWidth = (race ? 3 : 1.5) / zoom;
      ctx.strokeStyle = race ? '#ffd46c' : '#fed573ad';
      ctx.stroke();
    }
    if (big) {
      ctx.font = 'bold ' + Math.min(14, w / 34) / zoom + 'px Manrope, sans-serif';
      ctx.lineWidth = 3 / zoom;
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#0f2023';
      ctx.fillStyle = 'white';
      for (const [x, z, name] of labels) {
        ctx.strokeText(name, x, z);
        ctx.fillText(name, x, z);
      }
      ctx.fillStyle = '#ffcd62';
      ctx.fillText('⚑  Start', -605, 64);
    }
    if (race && map.gates[gate]) {
      const next = map.gates[gate];
      ctx.lineWidth = 2.6 / zoom;
      ctx.beginPath();
      ctx.arc(next.x, next.z, 7 / zoom, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffc653';
      ctx.stroke();
    }
    if (topDown && peer) overheadCar(ctx, peer, zoom, '#ff8154');
    else if (peer) {
      const m = {
        x: S.clamp(peer.x, hero.x - (w * 0.43) / zoom, hero.x + (w * 0.43) / zoom),
        z: S.clamp(peer.z, hero.z - (h * 0.42) / zoom, hero.z + (h * 0.42) / zoom),
      };
      pixel(ctx, big ? peer : m, '#ff8154', Math.max(1.5, 7 / zoom), peer.a);
    }
    if (topDown && current) overheadCar(ctx, current, zoom, '#65f1e0');
    else if (current) pixel(ctx, current, '#65f1e0', Math.max(1.6, 8 / zoom), current.a);
    ctx.restore();
    if (!topDown) {
      ctx.font = 'bold 11px Manrope, sans-serif';
      ctx.fillStyle = '#e8f8fa';
      ctx.fillText('N ↑', 10, 18);
      if (big) {
        ctx.textAlign = 'center';
        ctx.fillStyle = '#b7d6d4';
        ctx.fillText('GOLD   River loop     •     MINT   You     •     ORANGE   Friend', w / 2, h - 29, w - 48);
        ctx.textAlign = 'left';
      }
    }
  }
  return {
    radar: (p, q, g, b) => draw(at, p, q, g, b),
    overhead: (ctx, p, q, g) => draw(ctx, p, q, g, false, true),
  };
}
