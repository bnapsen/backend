import * as T from './engine.mjs';
const S = globalThis.BenjaminDrive,
  PI = Math.PI,
  V = (...v) => new T.Vector3(...v);
const COLORS = ['#f2eee3', '#ed5226', '#2bd3e2', '#a4df35', '#b494ee', '#3e4855'];
const river = [
  [-2300, 630, 105],
  [-1760, 400, 119],
  [-1460, 410, 118],
  [-1200, 210, 99],
  [-1080, 135, 126],
  [-865, 62, 108],
  [-686, 22, 99],
  [-590, 11, 83],
  [-454, -14, 88],
  [-335, -121, 96],
  [-237, -123, 138],
  [-125, -173, 164],
  [15, -194, 139],
  [183, -172, 165],
  [323, -171, 121],
  [520, -178, 72],
  [720, -218, 68],
  [1100, -227, 87],
  [1470, -242, 108],
  [2070, -403, 91],
];
export function riverEdges() {
  return [...river.map(([x, z, w]) => [x, z - w]), ...river.map(([x, z, w]) => [x, z + w]).reverse()];
}
export const islands = [
  [-62, -175, 150, 61],
  [140, -175, 134, 58],
  [-211, -126, 55, 24],
];
const randGen =
  (seed = 1635) =>
  () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
function wet(x, z) {
  if (islands.some(([a, b, r, t]) => ((x - a) / r) ** 2 + ((z - b) / t) ** 2 < 1)) return false;
  for (let i = 1; i < river.length; i++) {
    const [x1, z1, r1] = river[i - 1],
      [x2, z2, r2] = river[i];
    if (x >= x1 && x <= x2) {
      const f = (x - x1) / (x2 - x1);
      return Math.abs(z - (z1 + (z2 - z1) * f)) < r1 + (r2 - r1) * f;
    }
  }
  return false;
}
function paint(w, h, fn, repeat = false) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  fn(canvas.getContext('2d'), w, h);
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  if (repeat) tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}
function streetTexture() {
  return paint(
    512,
    512,
    (ctx, w, h) => {
      const img = ctx.createImageData(w, h),
        random = randGen();
      for (let i = 0; i < img.data.length; i += 4) {
        const n = random() * 17 + random() * 14 + 90;
        img.data.set([n, n + 5, n + 9, 255], i);
      }
      ctx.putImageData(img, 0, 0);
      for (let i = 0; i < 26; i++) {
        let x = random() * w,
          y = random() * h;
        ctx.beginPath();
        ctx.moveTo(x, y);
        for (let j = 0; j < 6; j++) {
          x += random() * 32 - 13;
          y += random() * 12 - 5;
          ctx.lineTo(x, y);
        }
        ctx.lineWidth = random() * 1.4;
        ctx.strokeStyle = '#101e2e41';
        ctx.stroke();
      }
    },
    true
  );
}
function faceTexture() {
  return paint(
    256,
    256,
    (c, w, h) => {
      const rng = randGen(91);
      c.fillStyle = '#ffe9da';
      c.fillRect(0, 0, w, h);
      for (let y = 0; y < 256; y += 64) {
        c.fillStyle = '#695344';
        c.fillRect(0, y, w, 3);
        c.fillStyle = '#ffffff';
        c.fillRect(0, y + 3, w, 3);
        for (let x = 0; x < 256; x += 32) {
          c.fillStyle = '#907763';
          c.fillRect(x + 4, y + 10, 25, 46);
          c.fillStyle = '#fffdf2';
          c.fillRect(x + 4, y + 54, 25, 4);
          c.fillStyle = rng() < 0.17 ? '#ffd292' : rng() < 0.29 ? '#6b8898' : '#294858';
          c.fillRect(x + 6, y + 12, 21, 40);
          c.fillStyle = '#081c3060';
          c.fillRect(x + 6, y + 12, 21, 6);
          c.fillStyle = '#e7f6ff6b';
          c.fillRect(x + 6, y + 36, 21, 2);
          c.fillRect(x + 16, y + 13, 1, 39);
        }
      }
    },
    true
  );
}
function glow() {
  return paint(128, 128, (c, w, h) => {
    let grad = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (const [k, v] of [
      [0, 1],
      [0.12, 0.87],
      [0.34, 0.41],
      [0.72, 0.09],
      [1, 0],
    ])
      grad.addColorStop(k, 'rgba(255,255,255,' + v + ')');
    c.fillStyle = grad;
    c.fillRect(0, 0, w, h);
  });
}

// Batch by city block so distant streets and facades are culled together.
class Batch {
  constructor(parent, materials, size = 375) {
    this.parent = parent;
    this.materials = materials;
    this.size = size;
    this.bins = new Map();
  }
  get(m, x, z) {
    const id = m + '_' + Math.floor(x / this.size) + '_' + Math.floor(z / this.size);
    let b = this.bins.get(id);
    if (!b) {
      b = { m, p: [], c: [], i: [], uv: [] };
      this.bins.set(id, b);
    }
    return b;
  }
  quad(m, col, a, b, c, d, u = 1, v = 1) {
    const group = this.get(m, a[0], a[2]),
      j = group.p.length / 3;
    const { r, g, b: blue } = col;
    for (const p of [a, b, c, d]) {
      group.p.push(...p);
      group.c.push(r, g, blue);
    }
    group.i.push(j, j + 1, j + 2, j, j + 2, j + 3);
    group.uv.push(0, 0, u, 0, u, v, 0, v);
  }
  strip(m, col, x, z, a, length, width, y, offset = 0, u = 1, v = 1) {
    const co = Math.cos(a),
      si = Math.sin(a);
    const p = (l, r) => [x + co * l - si * (offset + r), y, z + si * l + co * (offset + r)];
    this.quad(m, col, p(0, -width / 2), p(length, -width / 2), p(length, width / 2), p(0, width / 2), u, v);
  }
  wall(m, col, x, z, ex, ez, base, top, u = 1, v = 1) {
    this.quad(m, col, [x, base, z], [ex, base, ez], [ex, top, ez], [x, top, z], u, v);
  }
  cap(m, col, poly, y) {
    const group = this.get(m, poly[0][0], poly[0][1]),
      j = group.p.length / 3;
    const tri = T.ShapeUtils.triangulateShape(
      poly.map(([x, z]) => new T.Vector2(x, z)),
      []
    );
    for (const [x, z] of poly) {
      group.p.push(x, y, z);
      group.c.push(col.r, col.g, col.b);
      group.uv.push(x * 0.05, z * 0.05);
    }
    for (const [i, k, t] of tri) group.i.push(i + j, k + j, t + j);
  }
  block(col, x, z, w, d, base, top) {
    const a = x - w / 2,
      b = x + w / 2,
      c = z - d / 2,
      e = z + d / 2;
    this.wall('flat', col, a, c, b, c, base, top);
    this.wall('flat', col, b, e, a, e, base, top);
    const shade = col.clone().multiplyScalar(0.7);
    this.wall('flat', shade, b, c, b, e, base, top);
    this.wall('flat', shade, a, e, a, c, base, top);
    this.strip('flat', col, a, z, 0, w, d, top);
  }
  cone(x, z, r, h, y, col, n = 6, trunk = 0) {
    const g = this.get('flat', x, z);
    for (let k = 0; k < n; k++) {
      const i = g.p.length / 3,
        a = (k * PI * 2) / n,
        b = ((k + 1) * PI * 2) / n;
      const co = Math.cos(a),
        si = Math.sin(a),
        cb = Math.cos(b),
        sb = Math.sin(b);
      const t = 0.82 + 0.3 * co - 0.14 * si;
      g.p.push(
        x + r * co,
        y,
        z + r * si,
        x + r * cb,
        y,
        z + r * sb,
        x + trunk * cb,
        y + h,
        z + trunk * sb,
        x + trunk * co,
        y + h,
        z + trunk * si
      );
      for (const f of [0.8, 0.8, 1.19, 1.19]) g.c.push(col.r * t * f, col.g * t * f, col.b * t * f);
      g.uv.push(0, 0, 1, 0, 1, 1, 0, 1);
      g.i.push(i, i + 1, i + 2, i, i + 2, i + 3);
    }
  }
  flush() {
    for (const b of this.bins.values()) {
      const geom = new T.BufferGeometry();
      geom.setAttribute('position', new T.Float32BufferAttribute(b.p, 3));
      geom.setAttribute('color', new T.Float32BufferAttribute(b.c, 3));
      geom.setAttribute('uv', new T.Float32BufferAttribute(b.uv, 2));
      geom.setIndex(b.i);
      geom.computeBoundingSphere();
      const mesh = new T.Mesh(geom, this.materials[b.m]);
      this.parent.add(mesh);
    }
    this.bins.clear();
  }
}
const color = (hex) => new T.Color(hex);
// The entire bend is a single draw call. Reflected bands move with the river.
function riverSurface() {
  return new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: { seconds: { value: 0 } },
    vertexShader: `varying vec3 spot;
      void main(){
        spot=position;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `varying vec3 spot;uniform float seconds;
    void main(){
      vec3 ray=normalize(cameraPosition-spot);
      vec2 uv=spot.xz;
      float t=seconds;
      float ripple=sin(.73*uv.x+1.43*uv.y+t*1.18)
        +sin(uv.y*1.25-uv.x*.27+t*2.1)+sin(uv.y*3.08+uv.x*.17+t*2.);
      float fog=smoothstep(70.,450.,distance(cameraPosition,spot));
      float gleam=pow(max(0.,dot(normalize(ray.xz),vec2(-.53,.848))),17.);
      vec3 water=mix(vec3(.022,.118,.173),vec3(.108,.31,.35),smoothstep(-2.,2.,ripple));
      vec3 sky=mix(vec3(.29,.425,.41),vec3(.81,.48,.28),gleam);
      water+=gleam*vec3(.95,.56,.22)*smoothstep(1.4,2.8,ripple);
      water=mix(water,sky,fog*.73+.1);
      gl_FragColor=vec4(water,1.);
      #include <colorspace_fragment>
    }`,
  });
}

function city(scene, world, buildings) {
  const rd = randGen(),
    flat = (map) => new T.MeshBasicMaterial({ side: T.DoubleSide, vertexColors: true, map: map || null });
  const waterMat = riverSurface();
  const b = new Batch(scene, {
    flat: flat(),
    water: waterMat,
    facade: flat(faceTexture()),
    asphalt: flat(streetTexture()),
  });
  const white = color('#efe3c1'),
    gold = color('#f6bf51'),
    asphalt = color('#777c84'),
    curb = color('#aea996');
  const teal = color('#437785'),
    turf = color('#708667'),
    grass = color('#8a995c');
  b.strip('flat', turf, -2600, 0, 0, 5100, 4050, -0.25);
  const water = riverEdges();
  b.cap('water', teal, water, -0.155);
  for (const [x, z, r, h] of islands) {
    b.cap(
      'flat',
      grass,
      Array.from({ length: 24 }, (_, i) => [x + r * Math.cos((i * PI) / 12), z + h * Math.sin((i * PI) / 12)]),
      -0.12
    );
  }
  for (let i = 0; i < 4000; i++) {
    const x = -2200 + rd() * 4400,
      z = -410 + rd() * 1050;
    if (wet(x, z))
      b.strip(
        'flat',
        color(rd() < 0.25 ? '#f9cb88' : '#7cb3b5'),
        x,
        z,
        rd() * 0.16 - 0.08,
        rd() * 6 + 1,
        0.12 + rd() * 0.32,
        -0.13
      );
  }
  const junctions = new Map();
  function junction(x, z) {
    let r = 0;
    for (const u of [Math.floor(x / 40) - 1, Math.floor(x / 40), Math.floor(x / 40) + 1])
      for (const v of [Math.floor(z / 40) - 1, Math.floor(z / 40), Math.floor(z / 40) + 1]) {
        for (const p of junctions.get(u * 10000 + v) || []) if ((p.x - x) ** 2 + (p.z - z) ** 2 < 14 ** 2) r++;
      }
    return !!r;
  }
  for (const [x, z] of world.crossings) {
    const id = Math.floor(x / 40) * 10000 + Math.floor(z / 40);
    if (!junctions.has(id)) junctions.set(id, []);
    junctions.get(id).push({ x, z });
  }
  const trunk = color('#604c3c'),
    metal = color('#46505a'),
    cream = color('#dac49e');
  const conifers = ['#284c46', '#2d5950', '#376a54', '#3d644d', '#224b40'].map(color);
  function tree(x, z, h) {
    const shade = conifers[Math.floor(rd() * conifers.length)];
    b.cone(x, z, 0.19, h * 0.32, 0, trunk, 4, 0.15);
    b.cone(x, z, h * 0.217, h * 0.53, h * 0.19, shade);
    b.cone(x, z, h * 0.162, h * 0.55, h * 0.39, shade.clone().multiplyScalar(1.18));
    b.cone(x, z, h * 0.124, h * 0.42, h * 0.64, shade.clone().multiplyScalar(1.35));
  }
  const needles = [];
  for (const s of world.segments) {
    const { x, z, dx, dz, length: l, radius: r, bridge } = s,
      a = Math.atan2(dz, dx);
    const step = (along, side) => [x + along * dx - side * dz, z + along * dz + side * dx];
    const line = (p, len, w, off, y, c) => b.strip('flat', c, x + p * dx, z + p * dz, a, len, w, y, off);
    line(-1.9, l + 3.8, r * 2 + 4.6, 0, -0.062, bridge ? cream : curb);
    const expand = Math.min(2.2, l * 0.17);
    b.strip(
      'asphalt',
      asphalt,
      x - dx * expand,
      z - dz * expand,
      a,
      l + 2 * expand,
      2 * r,
      0.001,
      0,
      (l + 2 * expand) / 8,
      (2 * r) / 8
    );
    const begin = junction(x, z) ? 12 : 0,
      end = junction(x + dx * l, z + dz * l) ? 12 : 0;
    if (l > begin + end) {
      for (const sign of [-1, 1]) {
        if (r >= 8) line(begin, l - begin - end, 0.105, sign * 0.145, 0.029, gold);
        line(begin, l - begin - end, 0.134, sign * (r - 0.57), 0.024, white);
        if (r >= 8.3)
          for (let d = begin + 1; d < l - end - 2; d += 9) line(d, 2.8, 0.14, sign * r * 0.51, 0.028, white);
      }
      if (r < 8) for (let d = begin + 0.25; d < l - end - 3; d += 8) line(d, 2.7, 0.13, 0, 0.028, gold);
      if (r >= 8 && l > 45 && !bridge)
        for (const near of [true, false]) {
          if (!(near ? begin : end)) continue;
          const p = near ? 12 : l - 14.4;
          for (let w = -r + 1; w < r - 1; w += 1.35) line(p, 2.4, 0.65, w, 0.03, white);
          line(near ? p + 3.35 : p - 0.95, 0.3, r - 1.1, ((near ? -1 : 1) * r) / 2, 0.03, white);
        }
    }
    if (bridge) {
      for (const sign of [-1, 1]) {
        const [u, v] = step(0, sign * (r + 1.2)),
          [e, f] = step(l, sign * (r + 1.2));
        b.wall('flat', cream, u, v, e, f, 0, 0.4);
        b.wall('flat', cream, u, v, e, f, 0.99, 1.16);
        for (let k = 0.25; k < l; k += 2.35) {
          const [j, t] = step(k, sign * (r + 1.2));
          b.block(cream, j, t, 0.29, 0.29, 0.35, 1.1);
        }
        for (let k = 8; k < l; k += 32) {
          const [j, t] = step(k, sign * (r + 1.25));
          b.block(cream, j, t, 1.05, 1.05, 0, 1.96);
          b.block(white, j, t, 1.32, 1.32, 1.93, 2.19);
          b.cone(j, t, 0.109, 4.22, 2.1, metal, 7, 0.066);
          b.cone(j, t, 0.32, 0.9, 6.3, gold, 8, 0.46);
          b.cone(j, t, 0.5, 0.4, 7.19, metal, 8);
        }
      }
    } else if (l > 24) {
      for (const sign of [-1, 1]) {
        for (let k = 13 + rd() * 10; k < l - 9; k += r < 8 ? 27 : 39) {
          const [u, v] = step(k, sign * (r + 1.22));
          if (junction(u, v) || S.road(world, u, v)?.gap < 0.7) continue;
          if (rd() < 0.42 && r > 7.7) {
            b.cone(u, v, 0.124, 7.6, 0, metal, 5, 0.07);
            const [j, t] = step(k, sign * (r - 0.43));
            b.wall('flat', metal, u, v, j, t, 7.47, 7.6);
            b.block(white, j, t, 0.8, 0.8, 7.28, 7.51);
          } else needles.push([u, v, 5 + rd() * 6]);
        }
      }
    }
  }
  for (const [x, z] of world.crossings) {
    const s = S.road(world, x, z)?.s;
    if (s)
      b.cap(
        'asphalt',
        asphalt,
        Array.from({ length: 14 }, (_, i) => [
          x + s.radius * Math.cos((i * PI) / 7),
          z + s.radius * Math.sin((i * PI) / 7),
        ]),
        0.012
      );
  }
  for (let i = 0; i < 1650; i++) {
    const x = -2080 + rd() * 4050,
      z = -1000 + rd() * 1690;
    if (wet(x, z) || S.road(world, x, z)?.gap < 2.3) continue;
    if (Math.abs(z + 200) < 190 || rd() < 0.27) needles.push([x, z, 5 + rd() * 12]);
  }
  // Break up both riverbanks with shaded basalt and clusters of shoreline trees.
  const banks = randGen(485),
    stones = ['#52606a', '#52605d', '#776f69', '#474953'].map(color);
  for (let i = 1; i < river.length; i++) {
    const [x0, z0, r0] = river[i - 1],
      [x1, z1, r1] = river[i];
    for (const side of [-1, 1])
      for (let x = x0; x < x1; x += 4 + banks() * 8) {
        const f = (x - x0) / (x1 - x0),
          edge = z0 + (z1 - z0) * f + side * (r0 + (r1 - r0) * f);
        if (S.road(world, x, edge)?.gap < 4.5) continue;
        const s = 1.4 + banks() * 3.7;
        b.cone(x, edge, s, s * (0.34 + banks() * 0.46), -0.48, stones[Math.floor(banks() * 4)], 6, s * 0.65);
        if (banks() < 0.53) {
          const tz = edge + side * (4 + banks() * 10);
          if (!(S.road(world, x, tz)?.gap < 4)) needles.push([x, tz, 6 + banks() * 15]);
        }
      }
  }
  for (const t of needles) tree(...t);
  const palette = [
    '#d4a484',
    '#cbc8c1',
    '#c4bdae',
    '#c87659',
    '#f7e3c2',
    '#bf8568',
    '#e0afa0',
    '#9fb6bd',
    '#99adb1',
    '#ddcfad',
  ].map(color);
  const roof = color('#646975'),
    frames = color('#ebd5af'),
    base = color('#665749');
  for (const [height, r] of buildings) {
    const poly = [];
    let cx = 0,
      cz = 0;
    for (let i = 0; i < r.length; i += 2) {
      cx += r[i];
      cz += r[i + 1];
      poly.push([r[i], r[i + 1]]);
    }
    cx /= poly.length;
    cz /= poly.length;
    if (wet(cx, cz) || S.road(world, cx, cz)?.gap < 0.9) continue;
    if (Math.abs(cx - 116) < 14 && Math.abs(cz + 93) < 14) continue;
    const h = Math.max(4, height);
    const tint = palette[Math.floor(rd() * palette.length)];
    // Slide overhanging corners away from the scaled, driveable street surface.
    for (const p of poly) {
      const w = S.road(world, ...p);
      if (w && w.gap < 1.6) {
        const dx = cx - p[0],
          dz = cz - p[1],
          d = Math.hypot(dx, dz);
        if (d > 0.25) {
          const f = Math.min(0.66, ((1.7 - w.gap) * 1.37) / d);
          p[0] += dx * f;
          p[1] += dz * f;
        }
      }
    }
    const n = poly.length,
      storeys = Math.max(1, Math.round((h - 1.4) / 3.4));
    for (let i = 0; i < n; i++) {
      const [x, z] = poly[i],
        [u, v] = poly[(i + 1) % n];
      const dx = u - x,
        dz = v - z,
        len = Math.hypot(dx, dz);
      if (len < 0.04) continue;
      const bright = (dz * -0.82 + dx * 0.56) / len;
      const tintSide = tint.clone().multiplyScalar(0.75 + 0.3 * bright);
      if (bright < 0) tintSide.lerp(color('#7f8ea3'), 0.22);
      b.wall('facade', tintSide, x, z, u, v, -0.31, h, Math.max(1, Math.round(len / 2.58)) / 8, storeys / 4);
      b.wall('flat', base, x, z, u, v, -0.32, 0.44);
      b.wall('flat', tintSide.clone().multiplyScalar(1.1), x, z, u, v, h, h + 0.42);
    }
    b.cap('flat', roof, poly, h + 0.01);
    if (h > 19 && rd() < 0.6) b.block(base, cx, cz, 4, 6, h, h + 2.4);
    if (h < 10 && rd() < 0.8) {
      const top = b.get('flat', cx, cz);
      for (let j = 0; j < n; j++) {
        const [x, z] = poly[j],
          [u, v] = poly[(j + 1) % n];
        const k = top.p.length / 3;
        top.p.push(x, h + 0.42, z, u, h + 0.42, v, cx, h + 2.8, cz);
        top.uv.push(0, 0, 1, 0, 0.5, 1);
        top.i.push(k, k + 1, k + 2);
        const col = roof.clone().multiplyScalar(0.8 + 0.26 * rd());
        for (let i = 0; i < 3; i++) top.c.push(col.r, col.g, col.b);
      }
    }
  }
  // Riverfront Park clock tower, pavilion cable net and courthouse silhouettes.
  const brick = color('#ba7045');
  b.block(brick, 116, -93, 10, 10, 0, 37);
  for (const h of [12, 23, 32, 37, 42]) b.block(frames, 116, -93, 11, 11, h, h + 0.72);
  b.block(brick, 116, -93, 9.7, 9.7, 37.5, 42);
  b.cone(116, -93, 8.15, 6, 42.6, metal, 4, 0.45);
  const clock = paint(128, 128, (c) => {
    c.translate(64, 64);
    c.fillStyle = '#ffefcd';
    c.beginPath();
    c.arc(0, 0, 62, 0, 2 * PI);
    c.fill();
    c.strokeStyle = '#293642';
    c.lineWidth = 5;
    c.stroke();
    c.fillStyle = c.strokeStyle;
    for (let i = 0; i < 12; i++) {
      c.fillRect(-1.8, -55, 3.6, 8);
      c.rotate(PI / 6);
    }
    c.beginPath();
    c.moveTo(0, -41);
    c.lineTo(0, 0);
    c.lineTo(28, 16);
    c.stroke();
  });
  const clockMat = new T.MeshBasicMaterial({ map: clock, transparent: true, alphaTest: 0.1 });
  for (let i = 0; i < 4; i++) {
    const a = (i * PI) / 2,
      f = new T.Mesh(new T.PlaneGeometry(6.3, 6.3), clockMat);
    f.position.set(116 + Math.sin(a) * 5.04, 33.9, -93 + Math.cos(a) * 5.04);
    f.rotation.y = a;
    scene.add(f);
  }
  b.cone(94, -219, 1.05, 49, 0, frames, 8, 0.38);
  for (let j = 0; j < 52; j++) {
    const a = (j / 52) * PI * 2,
      dx = Math.cos(a),
      dz = Math.sin(a);
    for (let k = 0; k < 10; k++) {
      const p = k / 10,
        q = (k + 1) / 10;
      const P = (f) => [94 + dx * 49 * f, 46 - 66 * f + 24 * f * f, -219 + dz * 48 * f];
      const u = P(p),
        v = P(q);
      b.quad('flat', j % 2 ? white : gold, u, v, [v[0], v[1] + 0.39, v[2]], [u[0], u[1] + 0.39, u[2]]);
    }
  }
  for (const dx of [-19, 19]) {
    b.block(brick, -628 + dx, -460, 12, 13, 0, 29);
    b.cone(-628 + dx, -460, 10, 11, 29, metal, 4, 0.25);
  }
  for (const [x, z, w, d, h] of [
    [-332, 357, 41, 32, 87],
    [-157, 319, 43, 47, 92],
    [256, 247, 34, 36, 61],
    [-275, 366, 23, 25, 109],
    [-371, 451, 25, 30, 65],
  ]) {
    const near = S.road(world, x, z);
    if (near && near.gap < Math.min(w, d) * 0.67) continue;
    for (let j = 0; j < 4; j++) {
      const a = (j * PI) / 2;
      b.wall(
        'facade',
        color(j % 2 ? '#8aa5b3' : '#b2c6cd'),
        x + (Math.cos(a) * w) / 2,
        z + (Math.sin(a) * d) / 2,
        x + (Math.cos(a + PI / 2) * w) / 2,
        z + (Math.sin(a + PI / 2) * d) / 2,
        0,
        h,
        3,
        h / 14
      );
    }
    b.block(metal, x, z, w * 0.39, d * 0.4, h, h + 3);
  }
  b.flush();
  return (time) => {
    waterMat.uniforms.seconds.value = time * 0.001;
  };
}

function sky(scene) {
  const sphere = new T.Mesh(
    new T.SphereGeometry(2400, 44, 24),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: {},
      vertexShader:
        'varying vec3 dir; void main(){dir=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader: `varying vec3 dir;
    float hash(vec2 p) {return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
    float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
      return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
    void main(){
      vec3 d=normalize(dir);
      float y=max(0.,d.y);
      vec3 sun=normalize(vec3(.53,.138,-.85));
      float t=max(0.,dot(d,sun));
      vec3 base=mix(vec3(1.,.54,.30),vec3(.17,.48,.72),smoothstep(.0,.38,y));
      base=mix(base,vec3(.018,.15,.33),smoothstep(.28,.96,y));
      base+=pow(t,18.)*vec3(.36,.17,.03)+pow(t,280.)*vec3(.68,.38,.12);
      vec2 uv=d.xz*vec2(1.6,4.5)/(.09+y);
      float n=noise(uv)*.54+noise(uv*2.3)*.25+noise(uv*4.9)*.14+noise(uv*10.2)*.07;
      base=mix(base,vec3(1.,.86,.69),smoothstep(.55,.72,n)*.54*smoothstep(.03,.29,y));
      base=mix(base,vec3(1.,.95,.66),smoothstep(.9982,.99855,t));
      gl_FragColor=vec4(base,1.);
      #include <colorspace_fragment>
    }`,
    })
  );
  sphere.renderOrder = -99;
  scene.add(sphere);
  const group = new T.Group();
  scene.add(group);
  const rnd = randGen(36);
  for (let j = 0; j < 3; j++) {
    const v = [],
      idx = [],
      color = ['#bba296', '#957f80', '#5d6b70'][j];
    for (let i = 0; i <= 360; i++) {
      const a = (i * PI) / 180,
        r = 2160 - j * 280,
        y =
          243 -
          j * 53 +
          Math.sin(a * 5 + j * 2.3) * 43 +
          Math.cos(a * 12 + j) * 32 +
          Math.sin(a * 3 - j * 1.2) * 44 +
          rnd() * 19;
      v.push(Math.cos(a) * r, -150, Math.sin(a) * r, Math.cos(a) * r, y, Math.sin(a) * r);
      if (i) {
        let h = i * 2;
        idx.push(h - 2, h - 1, h, h, h - 1, h + 1);
      }
    }
    const geom = new T.BufferGeometry();
    geom.setAttribute('position', new T.Float32BufferAttribute(v, 3));
    geom.setIndex(idx);
    group.add(new T.Mesh(geom, new T.MeshBasicMaterial({ color, fog: false, side: T.DoubleSide })));
  }
  return (p) => {
    sphere.position.copy(p);
    group.position.set(p.x, 0, p.z);
  };
}

function environment(renderer) {
  const env = new T.Scene();
  env.background = new T.Color('#a5c4de');
  const make = (x, y, z, w, h, d, c, power) => {
    const mesh = new T.Mesh(
      new T.BoxGeometry(w, h, d),
      new T.MeshBasicMaterial({ color: color(c).multiplyScalar(power) })
    );
    mesh.position.set(x, y, z);
    env.add(mesh);
  };
  make(0, -4, 0, 36, 0.1, 36, '#34363c', 0.56);
  make(-5, 4, 4, 0.1, 5, 10, '#ffe6b5', 2.8);
  make(8, 2, -2, 0.1, 1.5, 12, '#fff6d9', 3);
  make(0, 5, -5, 18, 0.9, 0.4, '#fffafb', 4);
  make(3, 1, 7, 16, 0.6, 0.2, '#ffe2ce', 1.5);
  make(0, 0.4, -9, 15, 2, 0.2, '#434f62', 0.4);
  make(-1, 0.6, 9, 15, 2, 0.2, '#433e3b', 0.36);
  const gen = new T.PMREMGenerator(renderer);
  const out = gen.fromScene(env, 0.03, 0.1, 60);
  gen.dispose();
  env.children.forEach((o) => {
    o.geometry.dispose();
    o.material.dispose();
  });
  return out.texture;
}
function vehicle(source, scene, aura) {
  const car = source.clone(true),
    root = new T.Group(),
    wheels = [],
    lamps = [],
    paints = [];
  const slots = new Map();
  car.traverse((n) => {
    if (/wheel$/i.test(n.name)) wheels.push(n);
    if (!n.isMesh) return;
    const old = n.material,
      slot = old.userData?.avengerSlot,
      body = old.userData?.avengerPart === 'Body';
    if (!slots.has(old)) {
      const mat = new T.MeshStandardMaterial({
        color: old.color,
        roughness: Math.max(old.roughness, 0.18),
        metalness: old.metalness,
        side: T.DoubleSide,
      });
      if (body && [0, 1].includes(slot)) {
        paints.push(mat);
        mat.metalness = 0.29;
        mat.roughness = 0.22;
      }
      if (body && [2, 3, 4].includes(slot)) {
        mat.color.set('#182b3c');
        mat.metalness = 0.37;
        mat.roughness = 0.17;
      }
      if (body && [12, 21, 34, 35, 45].includes(slot)) {
        mat.emissive.set('#f22611');
        mat.emissiveIntensity = 0.61;
        lamps.push(mat);
      }
      if (body && [17, 22, 28, 29, 30, 31, 32, 33].includes(slot)) {
        mat.emissive.set('#fff7d2');
        mat.emissiveIntensity = 1.22;
      }
      if (body && [26, 27].includes(slot)) {
        mat.transparent = true;
        mat.opacity = old.opacity;
        mat.depthWrite = false;
        mat.side = T.FrontSide;
      }
      if (body && [11, 20, 38, 39, 40].includes(slot)) {
        mat.emissive.set('#ff760f');
        mat.emissiveIntensity = 0.32;
      }
      if (body && slot === 14) mat.color.set('#20272f');
      slots.set(old, mat);
    }
    n.material = slots.get(old);
  });
  root.add(car);
  const shadow = new T.Mesh(
    new T.PlaneGeometry(7.7, 3.9),
    new T.MeshBasicMaterial({ map: aura, color: 0x05090b, transparent: true, opacity: 0.95, depthWrite: false })
  );
  shadow.rotation.x = -PI / 2;
  shadow.position.y = 0.05;
  root.add(shadow);
  const footprint = paint(256, 128, (c) => {
    c.fillStyle = '#fff';
    c.filter = 'blur(10px)';
    c.fillRect(24, 24, 208, 80);
  });
  const mid = new T.Mesh(
    new T.PlaneGeometry(5.7, 2.72),
    new T.MeshBasicMaterial({
      map: footprint,
      color: 0x06101a,
      transparent: true,
      opacity: 0.73,
      depthWrite: false,
    })
  );
  mid.rotation.x = -PI / 2;
  mid.position.y = 0.051;
  root.add(mid);
  const flares = [];
  for (const offset of [-0.69, 0.69]) {
    const glowLight = new T.Sprite(
      new T.SpriteMaterial({
        map: aura,
        color: 0xff2811,
        transparent: true,
        blending: T.AdditiveBlending,
        depthWrite: false,
      })
    );
    glowLight.position.set(-2.35, 0.835, offset);
    root.add(glowLight);
    flares.push(glowLight);
  }
  const jetMat = new T.MeshBasicMaterial({
    color: 0x61e3ff,
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
    blending: T.AdditiveBlending,
  });
  const jets = [-0.56, 0.56].map((z) => {
    const t = new T.Mesh(new T.ConeGeometry(0.14, 1, 9), jetMat);
    root.add(t);
    t.rotation.z = PI / 2;
    t.position.set(-2.44, 0.33, z);
    return t;
  });
  scene.add(root);
  let shade;
  function move(p, dt, time) {
    root.visible = !!p;
    if (!p) return;
    const hue = COLORS[p.paint] || COLORS[0];
    if (hue !== shade) {
      for (const mat of paints) mat.color.set(hue);
      shade = hue;
    }
    root.position.set(p.x, 0.01, p.z);
    root.rotation.y = -p.a;
    car.rotation.x = p.steer * Math.min(0.052, Math.abs(p.v) * 0.0017);
    car.rotation.z = p.hit * 0.048 + (p.boost ? 0.012 : 0);
    for (const wheel of wheels) {
      wheel.rotation.z -= (p.v * dt) / 0.33;
      wheel.rotation.y = wheel.name.toLowerCase().startsWith('front') ? -p.steer * 0.35 : 0;
      wheel.rotation.order = 'YXZ';
    }
    const brake = p.keys & S.DOWN && p.v > 0;
    for (const m of lamps) m.emissiveIntensity = brake ? 2.15 : 0.42;
    for (const f of flares) {
      f.scale.set(brake ? 1.52 : 0.85, brake ? 0.8 : 0.36, 1);
      f.material.opacity = brake ? 1 : 0.7;
    }
    for (const j of jets) {
      j.visible = !!p.boost;
      j.scale.y = 1.11 + 0.27 * Math.sin(time * 0.039);
      j.position.x = -2.34 - j.scale.y * 0.5;
    }
  }
  return move;
}

function signs(scene, world) {
  const make = (label) =>
    paint(1024, 160, (ctx, w, h) => {
      ctx.fillStyle = '#0a5b49';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#f6f6d5';
      ctx.lineWidth = 8;
      ctx.strokeRect(8, 8, w - 16, h - 16);
      ctx.font = 'bold 74px Arial';
      ctx.fillStyle = '#fff9ec';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, w / 2, h * 0.54, w - 58);
    });
  let placed = new Set();
  for (const t of world.turns) {
    const g = world.at(t.at - 21);
    const next = world.at(t.at + 17);
    const s = S.road(world, next.x, next.z)?.s;
    if (!s || placed.has(s.name)) continue;
    placed.add(s.name);
    const sign = new T.Group(),
      c = Math.cos(g.a),
      d = Math.sin(g.a);
    sign.position.set(g.x, 0, g.z);
    sign.rotation.y = -g.a;
    const mat = new T.MeshBasicMaterial({
      map: make((t.dir > 0 ? '→  ' : '←  ') + s.name.replace(/^(West|North|East|South) /, '')),
    });
    const label = new T.Mesh(new T.PlaneGeometry(10.2, 1.6), mat);
    label.rotation.y = -PI / 2;
    label.position.set(-0.09, 7.4, 0);
    sign.add(label);
    const beam = new T.MeshBasicMaterial({ color: 0x354b4b });
    const base = new T.Mesh(new T.BoxGeometry(0.14, 0.23, 21), beam);
    base.position.y = 7.15;
    sign.add(base);
    for (const side of [-10.5, 10.5]) {
      const support = new T.Mesh(new T.CylinderGeometry(0.122, 0.162, 7.2, 6), beam);
      support.position.set(0, 3.5, side);
      sign.add(support);
    }
    scene.add(sign);
  }
}

function flag(scene) {
  const obj = new T.Group(),
    vertical = new T.MeshBasicMaterial({ color: 0xffbd32 }),
    fabric = new T.MeshBasicMaterial({
      color: 0xffc347,
      transparent: true,
      opacity: 0.12,
      depthWrite: false,
      side: T.DoubleSide,
    });
  for (const z of [-7.4, 7.4]) {
    const post = new T.Mesh(new T.BoxGeometry(0.35, 6.5, 0.35), vertical);
    post.position.set(0, 3.25, z);
    obj.add(post);
    const cap = new T.Mesh(new T.BoxGeometry(0.45, 0.19, 2.55), vertical);
    cap.position.set(0, 6.48, z * 0.84);
    obj.add(cap);
  }
  const glass = new T.Mesh(new T.PlaneGeometry(14.75, 6.38), fabric);
  glass.rotation.y = PI / 2;
  glass.position.y = 3.18;
  obj.add(glass);
  const stripe = new T.Mesh(new T.BoxGeometry(0.6, 0.03, 14.9), vertical);
  stripe.position.y = 0.064;
  obj.add(stripe);
  scene.add(obj);
  return (g) => {
    obj.visible = !!g;
    if (g) {
      obj.position.set(g.x, 0, g.z);
      obj.rotation.y = -g.a;
    }
  };
}

export async function renderer(canvas, world, buildings) {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: true,
    powerPreference: 'high-performance',
  });
  if (!gl) throw new Error('webgl2 unavailable');
  const engine = new T.WebGLRenderer({ canvas, context: gl, antialias: true, alpha: false });
  engine.outputColorSpace = T.SRGBColorSpace;
  engine.setClearColor(0x799eb2);
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(58, 1, 0.09, 3200);
  scene.fog = new T.Fog(0xd4b9a3, 105, 810);
  const updateSky = sky(scene);
  scene.environment = environment(engine);
  const light = new T.DirectionalLight(0xffe2be, 2.14);
  light.position.set(70, 66, -83);
  scene.add(light);
  scene.add(new T.HemisphereLight(0xcbe5fb, 0x877264, 1.41));
  const download = new T.GLTFLoader()
    .setMeshoptDecoder(T.MeshoptDecoder)
    .loadAsync(new URL('avenger.glb', import.meta.url).href);
  const flow = city(scene, world, buildings);
  signs(scene, world);
  const car = await download,
    aura = glow(),
    mine = vehicle(car.scene, scene, aura),
    theirs = vehicle(car.scene, scene, aura);
  const flags = Array.from({ length: 3 }, () => flag(scene));
  const hero = { ...S.car(world, 0), z: -64, x: -451.95, a: -1.575 };
  const low = matchMedia('(pointer:coarse)').matches;
  let w = 0,
    h = 0,
    ratio = Math.min(devicePixelRatio || 1, low ? 1.35 : 1.65),
    yaw = null;
  let beat = 0,
    frames = 0,
    mode = -1;
  const slowMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const behind = V(),
    look = V(),
    focus = V();
  function resize() {
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    if (!w || !h) return;
    engine.setPixelRatio(Math.min(ratio, Math.sqrt(2300000 / (w * h))));
    engine.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  resize();
  function draw({ current, other, dt, time, paint, view, gate }) {
    if (w !== canvas.clientWidth || h !== canvas.clientHeight) resize();
    if (!w || !h) return;
    const playing = !!current;
    if (!playing) hero.paint = paint;
    const p = current || hero;
    mine(p, dt, time);
    theirs(other, dt, time);
    flags.forEach((f, i) => f(gate == null ? null : world.gates[gate + i]));
    const portrait = w / h < 0.94;
    const compact = !portrait && (h <= 660 || w <= 1000);
    if (!playing) {
      const swing = slowMotion ? 0 : Math.sin(time * 0.00028) * 0.115;
      const a = 0.68 + swing;
      const r = portrait
        ? Math.max(8.6, (6.6 * h) / w)
        : compact
          ? Math.max(7.94, (15.6 * h) / w)
          : Math.max(7.27, (11.28 * h) / w);
      camera.position.set(p.x - Math.cos(a) * r, 1.59 + 0.085 * Math.sin(swing * 6), p.z - Math.sin(a) * r);
      camera.fov = portrait ? 44 : 39;
      camera.lookAt(p.x, 0.73, p.z);
      camera.setViewOffset(
        w,
        h,
        portrait ? -w * 0.047 : -w * (compact ? 0.267 : 0.182),
        portrait ? h * 0.055 : -h * 0.07,
        w,
        h
      );
      yaw = null;
    } else {
      camera.clearViewOffset();
      if (yaw == null || view !== mode) yaw = p.a;
      mode = view;
      yaw += S.angle(p.a - yaw) * (1 - Math.exp(-dt * 10.7));
      const co = Math.cos(yaw),
        si = Math.sin(yaw),
        v = Math.abs(p.v);
      const extra = slowMotion ? 0 : Math.min(1, v / 70);
      const fov = view === 2 ? 62 : portrait ? 72 : 58;
      camera.fov += (fov + extra * 12 + (p.boost ? 4 : 0) - camera.fov) * (1 - Math.exp(-dt * 5));
      const length = view === 2 ? -0.74 : view === 1 ? 12 : 7.85 + extra * 0.65 + (h < 500 ? 1.25 : 0);
      const height = view === 2 ? 1.39 : view === 1 ? 6.2 : h < 500 ? 3.7 : 3.32;
      const shake = slowMotion ? 0 : p.hit * 0.15 * Math.sin(time * 0.126);
      behind.set(p.x - co * length, height + shake, p.z - si * length);
      const ahead = view === 2 ? 30 : 12 + extra * 7;
      look.set(p.x + co * ahead, view === 2 ? 0.94 : 0.58, p.z + si * ahead);
      camera.position.copy(behind);
      camera.lookAt(look);
      camera.updateProjectionMatrix();
    }
    if (!slowMotion) flow(time);
    updateSky(camera.position);
    engine.render(scene, camera);
    if (!beat) beat = time;
    frames++;
    if (time - beat > 3200) {
      const fps = (frames * 1000) / (time - beat);
      if (fps < 25 && ratio > 0.83 && !document.hidden) {
        ratio = Math.max(0.8, ratio * 0.82);
        resize();
      }
      beat = time;
      frames = 0;
    }
    if (other) {
      focus.set(other.x, 2.44, other.z).project(camera);
      return {
        x: ((focus.x + 1) * w) / 2,
        y: ((1 - focus.y) * h) / 2,
        visible: focus.z > 0 && focus.z < 1 && Math.abs(focus.x) < 0.91 && Math.abs(focus.y) < 0.81,
      };
    }
    return null;
  }
  return { draw };
}
