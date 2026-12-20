import { navigation } from './map.mjs';
import { renderer } from './scene.mjs';
import { receiver } from './radio.mjs';
import { motors } from './motors.mjs';

const S = globalThis.BenjaminDrive,
  $ = (id) => document.getElementById(id);
const localHost = ['127.0.0.1', 'localhost'].includes(location.hostname);
const endpoint =
  (localHost ? 'ws://' + location.host : 'wss://nova-arcade-backend-1000121513328.us-central1.run.app') +
  '/being-benjamin/v1';
const saveKey = 'beingBenjamin.spokaneDrive.1',
  paintColors = ['#f1efe4', '#ff7942', '#27cde4', '#a7dc40', '#b596fa', '#454e57'];
const inviteCode = (v) =>
  String(v || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 7);
const roomParam = inviteCode(new URLSearchParams(location.search).get('room'));
let saved = {};
try {
  const data = JSON.parse(localStorage.getItem(saveKey));
  if (data && data.version === 1) saved = data;
} catch {}
const sound = motors(saved, () => save());
let paint = Number.isInteger(saved.paint) && paintColors[saved.paint] ? saved.paint : 0;
let view = Number.isInteger(saved.view) && saved.view >= 0 && saved.view < 3 ? saved.view : 0;
let ready = false,
  world,
  stage,
  nav,
  deck,
  game = null,
  peer = null,
  local = null,
  cameraCar = null,
  peerCar = null,
  slot = 0,
  room = '',
  ticket = '',
  socket;
let actionTimer,
  previous = 0,
  mode = 'drive',
  race = 0,
  elapsed = 0,
  lag = 0.065,
  frameAt = 0,
  localRun = 0,
  keys = 0,
  pressed = new Set(),
  touches = new Map();
let tickDebt = 0,
  sequence = 0,
  lastSend = 0,
  lastUI = 0,
  lastSave = 0,
  netLost = 0,
  online = false,
  attempt = 0,
  busy = false,
  retryTimer;
let popupTimer = 0,
  summary = 0;
const reasons = {
  code: 'Enter the 7-character code your friend sent.',
  busy: 'The drive rooms are busy. Please try again shortly.',
  expired: 'Your seat expired. Join the room again.',
  active: 'That seat is active in another tab.',
  missing: 'That room is closed or could not be found. Check the code.',
  full: 'Both cars are taken. Ask the host for a new room.',
  reserved: 'A driver is reconnecting. Try again in a moment.',
  invalid: 'The room could not accept that request.',
  timeout: 'The room took too long to respond. Please try again.',
  origin: 'Please open the game on bnapsen.com.',
  partner: 'A second driver is needed. Copy your room link to invite one.',
  offline: 'Could not reach the room service. Retry or drive solo.',
};
const connection = (t) => {
  $('entryStatus').textContent = t || '';
};
const trackClock = (sec) => {
  const t = Math.round(Math.max(0, sec) * 100);
  return Math.floor(t / 6000) + ':' + ((t % 6000) / 100).toFixed(2).padStart(5, '0');
};
const miles = (v) => (v / 1609.344).toFixed(2) + ' mi';
function notify(t, ms = 2750) {
  if ($('sheet').open) {
    $('localStats').textContent = t;
    return;
  }
  clearTimeout(popupTimer);
  $('notice').textContent = t;
  $('notice').hidden = false;
  popupTimer = setTimeout(() => ($('notice').hidden = true), ms);
}
function save(feedback = false) {
  if (local && mode === 'drive' && Number.isFinite(local.x)) saved.pose = [local.x, local.z, local.a];
  saved.name = S.safeName($('name').value || saved.name, 0);
  saved.version = 1;
  saved.paint = paint;
  saved.view = view;
  deck?.snapshot();
  try {
    localStorage.setItem(saveKey, JSON.stringify(saved));
    if (feedback === true) notify('Drive saved on this device');
    return true;
  } catch {
    if (feedback === true) notify('This browser blocked local saves');
    return false;
  }
}
function buttons(running) {
  busy = running;
  for (const name of ['host', 'solo', 'connect']) $(name).disabled = running || !ready;
  $('showJoin').disabled = running;
  $('back').disabled = running;
}
function joinForm(enabled) {
  $('join').hidden = !enabled;
  $('entry').hidden = enabled;
  $('resumeLine').hidden = enabled || !Array.isArray(saved.pose);
  $('welcome').textContent = enabled
    ? 'Enter a friend’s room code to join their drive.'
    : 'Two cars. One city. Meet on the Monroe Street Bridge.';
  connection(ready ? '' : 'Loading downtown…');
}
function selectPaint(n) {
  paint = n;
  Array.from($('paints').children).forEach((button, i) =>
    button.setAttribute('aria-pressed', String(i === paint))
  );
}
$('name').value = saved.name || '';
$('resume').checked = Array.isArray(saved.pose);
for (const [i, tone] of paintColors.entries()) {
  const b = document.createElement('button');
  b.className = 'paint';
  b.style.setProperty('--c', tone);
  b.title = S.palette[i];
  b.setAttribute('aria-label', b.title);
  b.onclick = () => selectPaint(i);
  $('paints').appendChild(b);
}
selectPaint(paint);
$('code').value = roomParam;
joinForm(!!roomParam);
$('showJoin').onclick = () => {
  joinForm(true);
  $('code').focus();
};
$('back').onclick = () => {
  joinForm(false);
  history.replaceState(null, '', location.pathname);
};
$('code').oninput = () => ($('code').value = inviteCode($('code').value));
function send(msg) {
  if (socket?.readyState === 1 && socket.bufferedAmount < 32000) {
    socket.send(JSON.stringify(msg));
    return true;
  }
  return false;
}
function setKeys() {
  let result = 0;
  if (local && !netLost && !$('sheet').open && !document.hidden) {
    for (const name of pressed) result |= bindings[name] || 0;
    for (const mask of touches.values()) result |= mask;
  }
  if (keys !== result) {
    keys = result;
    if (online) sendKeys();
  }
  for (const b of document.querySelectorAll('[data-key]'))
    b.classList.toggle('active', !!(keys & Number(b.dataset.key)));
}
function release() {
  pressed.clear();
  touches.clear();
  setKeys();
}
function sendKeys() {
  if (!local || !online) return;
  if (send({ act: 'input', seq: ++sequence, keys })) lastSend = performance.now();
}
function showSheet(id) {
  release();
  $('radio').hidden = true;
  for (const k of ['inviting', 'info', 'options']) $(k).hidden = k !== id;
  if (id === 'options') {
    $('localStats').textContent =
      miles(saved.metres || 0) +
      ' driven   /   ' +
      (saved.best ? 'Best lap ' + trackClock(saved.best) : 'No lap time yet');
    $('reset').textContent = mode === 'race' ? 'Last gate' : 'Reset car';
  }
  if (id === 'inviting') {
    const url = new URL(location.pathname, location.origin);
    url.searchParams.set('room', room);
    $('inviteUrl').value = url.href;
    $('roomKey').textContent = room;
    roomDetails();
  }
  if (!$('sheet').open) $('sheet').showModal();
}
function roomDetails() {
  $('roomNote').textContent = peer?.connected
    ? peer.name + ' joined your room. Both seats are taken.'
    : peer
      ? 'Holding the other seat for a reconnect.'
      : 'Your car is ready. Send the link or the code to a friend.';
  $('meet').hidden = !peer?.connected || mode !== 'drive';
  $('lounge').disabled = !!peer;
  $('copy').textContent = 'Copy link';
}
function hideSheet() {
  $('sheet').close();
  document.activeElement?.blur();
}
$('sheet').addEventListener('close', () => {
  release();
  document.activeElement?.blur();
});
$('close').onclick = hideSheet;
$('return').onclick = hideSheet;
$('menu').onclick = () => showSheet('options');
$('sheet').onclick = (e) => {
  if (e.target === $('sheet')) {
    const r = e.target.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) hideSheet();
  }
};
document.querySelectorAll('[data-info]').forEach((b) => (b.onclick = () => showSheet('info')));
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('inviteUrl').value);
    $('copy').textContent = 'Link copied';
  } catch {
    $('inviteUrl').focus();
    $('inviteUrl').select();
    $('copy').textContent = 'Select & copy';
  }
};
$('lounge').onclick = () => {
  if (!room || peer) return;
  globalThis.NovaArcadeLoungeBridge.open({
    gameType: 'being-benjamin',
    roomCode: room,
    autoShare: false,
    openPublic: true,
    inviteUrl: $('inviteUrl').value,
    note: 'Join me for a two-car drive through Spokane.',
  });
};
$('save').onclick = () => save(true);
function reset() {
  if (!local) return;
  hideSheet();
  if (online) send({ act: 'reset' });
  else S.reset(world, local, slot, mode === 'race');
  cameraCar = null;
}
$('meet').onclick = reset;
$('peer').onclick = reset;
$('reset').onclick = reset;
function changeCamera() {
  if (!local) return;
  hideSheet();
  view = (view + 1) % 3;
  save();
  notify(['Chase camera', 'High camera', 'Hood camera'][view]);
}
$('camera').onclick = changeCamera;
$('radioBtn').onclick = () => notify('Loading radio…');
function mapToggle() {
  if (!local) return;
  const large = $('mapButton').classList.toggle('big');
  $('mapHint').textContent = large ? 'Close map' : 'M   Map';
  if (large) $('radio').hidden = true;
  lastUI = 0;
}
$('mapButton').onclick = mapToggle;
function driveControls(on) {
  document.body.classList.toggle('driving', on);
  $('intro').hidden = on;
  $('hud').hidden = !on;
  $('tips').style.opacity = '1';
  if (on) {
    document.activeElement?.blur();
    game = performance.now();
    cameraCar = null;
    peerCar = null;
    lastUI = lastSave = lastSend = 0;
    tickDebt = 0;
    window.setTimeout(() => {
      if (local) $('tips').style.opacity = '0';
    }, 10000);
  }
}
function profile() {
  const name = $('name').value.trim();
  return {
    name: S.safeName(name || 'Driver ' + (1 + Math.floor(Math.random() * 99)), 0),
    paint,
    pose: $('resume').checked ? saved.pose : null,
  };
}
function solo() {
  if (!ready || busy || local) return;
  const p = profile();
  $('name').value = p.name;
  local = { ...S.car(world, 0, p.pose), ...p, connected: true };
  mode = 'drive';
  elapsed = 0;
  slot = 0;
  online = false;
  peer = null;
  room = '';
  driveControls(true);
  save();
}
$('solo').onclick = solo;
function leave(message = '') {
  release();
  const stored = save();
  deck?.stop();
  sound.stop();
  $('radio').hidden = true;
  if (socket) {
    send({ act: 'leave' });
    socket.close();
    socket = null;
  }
  clearTimeout(actionTimer);
  clearTimeout(retryTimer);
  if (room)
    try {
      sessionStorage.removeItem('drive:' + room);
    } catch {}
  game = null;
  local = null;
  cameraCar = null;
  peer = null;
  peerCar = null;
  online = false;
  ticket = room = '';
  netLost = 0;
  attempt = 0;
  mode = 'drive';
  summary = 0;
  hideSheet();
  driveControls(false);
  $('mapButton').classList.remove('big');
  $('mapHint').textContent = 'M   Map';
  $('results').hidden = $('notice').hidden = $('countdown').hidden = true;
  $('resume').checked = !!saved.pose;
  buttons(false);
  joinForm(false);
  connection(
    message ||
      (stored
        ? 'Progress saved in this browser.'
        : 'This browser blocked saving. Enable site storage to keep progress.')
  );
  history.replaceState(null, '', location.pathname);
}
$('leave').onclick = () => leave();
function challenge() {
  if (!local) return;
  release();
  if (online) {
    if (!peer?.connected && mode === 'drive') return showSheet('inviting');
    send({ act: mode === 'race' ? 'cancel' : 'race' });
    return;
  }
  if (mode !== 'drive') {
    mode = 'drive';
    elapsed = 0;
    local.gate = local.finish = 0;
    return;
  }
  save();
  local = { ...local, ...S.car(world, 0), rev: local.rev + 1 };
  mode = 'race';
  race = ++localRun;
  elapsed = -3;
  summary = 0;
  cameraCar = null;
}
$('race').onclick = challenge;
function receive(state) {
  const me = state.cars?.[slot];
  if (!me) return;
  const companion = state.cars[1 - slot];
  const started = mode !== 'race' && state.mode === 'race';
  if (started) {
    if (local && mode === 'drive') save();
    summary = 0;
    cameraCar = null;
    peerCar = null;
    hideSheet();
    notify('River loop • Cross the gold gates');
  }
  if (!!companion?.connected !== !!peer?.connected) {
    if (companion?.connected) notify(companion.name + ' joined the drive');
    else if (peer) notify(peer.name + (companion ? ' is reconnecting' : ' left the drive'));
  }
  if (companion?.ready && !peer?.ready && !me.ready)
    notify(companion.name + ' wants to race. Choose Race to start.', 5500);
  const changed =
    companion?.connected !== peer?.connected || companion?.name !== peer?.name || state.mode !== mode;
  mode = state.mode;
  elapsed = state.elapsed;
  race = state.race;
  frameAt = performance.now();
  if (peer && (!companion || companion.rev !== peer.rev)) peerCar = null;
  peer = companion;
  if (!local || me.rev !== local.rev) cameraCar = null;
  local = { ...me };
  // Reconcile each fresh snapshot and predict just the time since the server sent it.
  if (state.elapsed >= 0 && !me.finish)
    for (let i = 0; i < Math.round(Math.min(0.14, lag * 0.5) / S.DT); i++) S.step(world, local, keys);
  if (changed && $('sheet').open && !$('inviting').hidden) roomDetails();
  if (!game) {
    driveControls(true);
    sendKeys();
    $('name').value = me.name;
    if (attempt === 0 && slot === 0 && !peer) showSheet('inviting');
  }
  online = true;
  attempt = 0;
  netLost = 0;
}
function setLink(code) {
  const share = new URL(location.href);
  share.search = '';
  share.hash = '';
  share.searchParams.set('room', code);
  history.replaceState(null, '', share.href);
}
function connect(act, code = '', attempts = 0) {
  if (!ready) return;
  clearTimeout(retryTimer);
  clearTimeout(actionTimer);
  buttons(true);
  const retry = act === 'resume';
  const fromSolo = !!local && !online && !room;
  if (!local)
    connection(
      attempts
        ? 'Looking for the room…'
        : act === 'host'
          ? 'Opening your room…'
          : retry
            ? 'Rejoining your drive…'
            : 'Connecting…'
    );
  else if (fromSolo) notify('Opening a room…');
  const ws = new WebSocket(endpoint);
  socket = ws;
  let refused = '',
    welcome = false;
  actionTimer = setTimeout(() => {
    if (socket === ws && !welcome) {
      refused = 'timeout';
      ws.close();
    }
  }, 15000);
  ws.onopen = () => {
    if (ws !== socket) return;
    const p = profile();
    if (fromSolo) p.pose = [local.x, local.z, local.a];
    if (act !== 'host') delete p.pose;
    send(retry ? { act, room: code, token: ticket } : { act, ...p, room: code });
  };
  ws.onmessage = (ev) => {
    if (ws !== socket) return;
    let m;
    try {
      m = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (m.type === 'welcome') {
      clearTimeout(actionTimer);
      welcome = true;
      slot = m.slot;
      ticket = m.token;
      room = m.room;
      sequence = 0;
      try {
        sessionStorage.setItem('drive:' + room, ticket);
      } catch {}
      setLink(room);
      if (fromSolo) {
        save();
        mode = 'drive';
        cameraCar = null;
        local = null;
        game = null;
      }
      online = true;
      buttons(false);
      connection('');
      send({ act: 'ping', time: Date.now() });
      return;
    }
    if (m.type === 'state' && welcome) return receive(m);
    if (m.type === 'reject') refused = m.reason;
    if (m.type === 'pong') lag = S.clamp((Date.now() - m.time) * 0.001, 0.01, 0.65);
    if (m.type === 'notice') notify(reasons[m.reason] || 'Room updated');
  };
  ws.onerror = () => {};
  ws.onclose = () => {
    if (ws !== socket) return;
    clearTimeout(actionTimer);
    socket = null;
    // Cloud Run can route a new socket to a different worker. Retry the same
    // code, never silently create a second game when a join was requested.
    if (!welcome && act === 'join' && refused === 'missing' && attempts < 4) {
      retryTimer = setTimeout(() => connect('join', code, attempts + 1), 350 + attempts * 250);
      return;
    }
    if (room && ticket && (welcome || retry)) {
      netLost = netLost || performance.now();
      release();
      sound.stop();
      if (local) drawHUD(performance.now());
      if (
        performance.now() - netLost < (game ? 35000 : 4900) &&
        !['expired', 'origin', 'invalid'].includes(refused)
      ) {
        attempt++;
        notify('Reconnecting to ' + room + '…', 2200);
        retryTimer = setTimeout(() => connect('resume', room), Math.min(4200, 350 * attempt));
        return;
      }
    }
    const message = reasons[refused] || reasons.offline;
    if (fromSolo && !welcome) {
      buttons(false);
      notify(message);
      return;
    }
    if (game || online) leave(message);
    else {
      if (retry)
        try {
          sessionStorage.removeItem('drive:' + code);
        } catch {}
      ticket = room = '';
      attempt = netLost = 0;
      buttons(false);
      connection(message);
    }
  };
}
$('host').onclick = () => connect('host');
$('join').onsubmit = (e) => {
  e.preventDefault();
  const c = inviteCode($('code').value);
  if (!/^[A-HJ-NP-Z2-9]{7}$/.test(c)) return connection(reasons.code);
  if (!busy) connect('join', c);
};
$('invite').onclick = () => {
  if (online) return showSheet('inviting');
  if (busy) return;
  if (mode === 'race') {
    notify('End your solo lap before opening a room.');
    return;
  }
  connect('host');
};
function persistMileage(dt) {
  if (!local || netLost || elapsed < 0 || local.finish) return;
  saved.metres = Math.max(0, Number(saved.metres) || 0) + Math.min(112, Math.abs(local.v)) * dt;
}
function complete() {
  if (!local?.finish || summary === race) return;
  summary = race;
  if (!saved.best || local.finish < saved.best) saved.best = local.finish;
  save();
  notify('Lap saved • ' + trackClock(local.finish));
}
const bindings = {
  KeyW: 1,
  ArrowUp: 1,
  KeyS: 2,
  ArrowDown: 2,
  KeyA: 4,
  ArrowLeft: 4,
  KeyD: 8,
  ArrowRight: 8,
  ShiftLeft: 16,
  ShiftRight: 16,
  Space: 32,
};
window.addEventListener('keydown', (e) => {
  if (!local || e.ctrlKey || e.altKey || e.metaKey || $('sheet').open) return;
  if (e.target instanceof HTMLInputElement && e.target.type !== 'range') return;
  const code = e.code;
  if (bindings[code]) {
    e.preventDefault();
    if (!e.repeat) sound.unlock();
    pressed.add(code);
    setKeys();
    return;
  }
  if (e.repeat) return;
  if (code === 'Escape') {
    e.preventDefault();
    if (!$('radio').hidden) $('radio').hidden = true;
    else if ($('mapButton').classList.contains('big')) mapToggle();
    else showSheet('options');
  }
  if (code === 'KeyM') mapToggle();
  if (code === 'KeyR') reset();
  if (code === 'KeyC') changeCamera();
  if (code === 'KeyF') deck?.toggle();
  if (code === 'KeyV') deck?.station();
  if (code === 'KeyN') deck?.next();
});
window.addEventListener('keyup', (e) => {
  pressed.delete(e.code);
  setKeys();
});
window.addEventListener('blur', release);
window.addEventListener('pagehide', () => {
  if (local) {
    release();
    save();
    sound.stop();
    deck?.stop();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && local) {
    release();
    save();
    deck?.stop();
    sound.stop();
  } else previous = performance.now();
});
for (const b of document.querySelectorAll('[data-key]')) {
  b.onpointerdown = (e) => {
    e.preventDefault();
    sound.unlock();
    b.setPointerCapture(e.pointerId);
    touches.set(e.pointerId, Number(b.dataset.key));
    setKeys();
  };
  b.onpointerup =
    b.onpointercancel =
    b.onlostpointercapture =
      (e) => {
        touches.delete(e.pointerId);
        setKeys();
      };
  b.oncontextmenu = (e) => e.preventDefault();
}
const tag = document.createElement('div');
tag.id = 'driverTag';
$('hud').append(tag);
function drawHUD(now) {
  const racing = mode === 'race',
    either = mode !== 'drive',
    big = $('mapButton').classList.contains('big');
  const ground = S.road(world, local.x, local.z);
  $('street').textContent = ground ? ground.s.name : 'Downtown Spokane';
  $('raceClock').textContent = either
    ? trackClock(Math.max(0, local.finish || elapsed)) +
      '  •  ' +
      local.gate +
      ' / ' +
      world.gates.length +
      ' gates'
    : ground?.s.bridge
      ? 'River crossing'
      : 'Spokane, WA';
  $('room').textContent = online ? room : 'Invite a friend';
  $('people').textContent = netLost ? 'Retrying' : online ? (peer?.connected ? '2/2' : '1/2') : '';
  $('race').textContent =
    mode === 'results'
      ? 'Cruise'
      : racing
        ? 'End lap'
        : !online
          ? 'Start lap'
          : local.ready
            ? 'Ready ✓'
            : peer?.ready
              ? 'Accept race'
              : 'Race';
  $('race').disabled = online && !socket;
  $('mph').textContent = Math.round(Math.abs(local.v) * 2.236936);
  $('gear').textContent = local.v < -0.5 ? 'R' : 'D';
  $('miles').textContent = miles(saved.metres || 0);
  $('fill').style.transform = 'scaleX(' + S.clamp(local.charge / 100, 0, 1) + ')';
  $('fill').style.background = local.boost ? '#ffc35a' : '';
  $('peer').hidden = !peer;
  if (peer) {
    const dist = Math.sqrt(S.d2(local, peer));
    const angle = S.angle(Math.atan2(peer.z - local.z, peer.x - local.x) - local.a);
    $('peer').textContent =
      (peer.connected
        ? ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'][(Math.round((angle * 4) / Math.PI) + 8) % 8]
        : '…') +
      '  ' +
      peer.name +
      '  ·  ' +
      (!peer.connected ? 'Offline' : peer.finish ? trackClock(peer.finish) : Math.round(dist) + ' m');
    $('peer').disabled = either;
  }
  $('countdown').hidden = !racing || elapsed > 0.7;
  $('countdown').textContent = elapsed < 0 ? Math.ceil(-elapsed) : 'GO';
  $('nav').hidden = !racing || !!local.finish;
  if (racing && !local.finish) {
    const g = world.gates[local.gate];
    if (g) {
      const d = Math.sqrt(S.d2(g, local));
      const remaining = world.turns.find((v) => v.at >= g.at - 0.01);
      const corner = remaining ? Math.round(remaining.at - g.at + d) : Infinity;
      const turn = remaining?.dir < 0 ? '↰ Left' : '↱ Right';
      const diff = S.angle(Math.atan2(g.z - local.z, g.x - local.x) - local.a);
      $('nav').textContent =
        Math.abs(diff) > 1.87
          ? '↶ Turn around'
          : d > 128
            ? 'R   Return to route'
            : corner < 112
              ? turn + '  ' + corner + ' m'
              : local.gate >= world.gates.length - 1
                ? 'Finish • ' + Math.round(d) + ' m'
                : '↑  Next gate   ' + Math.round(d) + ' m';
    }
  }
  const results = $('results');
  results.hidden = !local.finish && mode !== 'results';
  if (!results.hidden) {
    const label = document.createElement('b');
    label.textContent =
      peer && local.finish && peer.finish
        ? local.finish < peer.finish
          ? 'You won'
          : 'Race complete'
        : local.finish
          ? 'Lap complete'
          : 'Time’s up';
    const times = [local, peer]
      .filter(Boolean)
      .map((p) => p.name + '   ' + (p.finish ? trackClock(p.finish) : mode === 'results' ? 'DNF' : 'Racing…'));
    results.replaceChildren(label, document.createTextNode('\n' + times.join('\n')));
  }
  nav.radar(local, peer, either ? local.gate : null, big);
}
function smooth(cur, dest, dt, remote = false) {
  if (!dest) return null;
  if (!cur || cur.rev !== dest.rev || S.d2(cur, dest) > 22 ** 2) return { ...dest };
  const a = 1 - Math.exp(-dt * (remote ? 13 : 24));
  const dx = cur.x + (dest.x - cur.x) * a,
    dz = cur.z + (dest.z - cur.z) * a;
  return { ...dest, x: dx, z: dz, a: cur.a + S.angle(dest.a - cur.a) * a };
}
function update(now) {
  const dt = Math.min(0.1, Math.max(0, (now - previous) * 0.001));
  previous = now;
  if (local && !netLost) {
    if (online && socket?.readyState === 1 && now - lastSend > 135) sendKeys();
    tickDebt += dt;
    while (tickDebt >= S.DT) {
      tickDebt -= S.DT;
      if (mode !== 'drive') elapsed += S.DT;
      if (elapsed >= 0) {
        S.step(world, local, local.finish ? 0 : keys);
        if (!online && mode === 'race') {
          S.progress(world, local, elapsed);
          if (local.finish) mode = 'results';
        }
        if (peer && now - frameAt < 150 && !peer.finish) S.step(world, peer, peer.keys);
      }
    }
    persistMileage(dt);
    complete();
    sound.step(local, peer, now, $('sheet').open, $('radioBtn').classList.contains('on'));
    if (now - lastSave > 3600) {
      save();
      lastSave = now;
    }
    cameraCar = smooth(cameraCar, local, dt);
    peerCar = smooth(peerCar, peer, dt, true);
    if (now - lastUI > 65) {
      drawHUD(now);
      lastUI = now;
    }
  }
  const gate = mode === 'race' && local ? local.gate : null;
  const target = stage.draw({ current: cameraCar, other: peerCar, dt, time: now, paint, view, gate });
  tag.hidden = !target?.visible || !peer?.connected || !game || S.d2(cameraCar, peerCar) > 240 ** 2;
  if (!tag.hidden) {
    tag.textContent = peer.name;
    tag.style.left = target.x + 'px';
    tag.style.top = target.y + 'px';
  }
  requestAnimationFrame(update);
}
async function boot() {
  const [roads, blocks] = await Promise.all(
    ['../star-sprint/drive-streets.json', 'blocks.json'].map(async (file) => {
      const r = await fetch(file);
      if (!r.ok) throw Error('Map unavailable');
      return r.json();
    })
  );
  world = S.world(roads);
  nav = navigation(world, blocks.buildings);
  receiver(saved, () => save(), notify)
    .then((obj) => (deck = obj))
    .catch(() => ($('radioBtn').hidden = true));
  try {
    stage = await renderer($('view'), world, blocks.buildings);
  } catch (error) {
    console.warn('Using overhead view. ' + error.message);
    const screen = document.createElement('canvas');
    screen.id = 'view';
    $('view').replaceWith(screen);
    const ctx = screen.getContext('2d');
    stage = { draw: ({ current, other, gate }) => nav.overhead(ctx, current, other, gate) };
    $('carLabel').hidden = true;
    $('camera').hidden = true;
    document.body.classList.add('overhead');
  }
  ready = true;
  buttons(false);
  connection(document.body.classList.contains('overhead') ? 'Overhead view • Enable WebGL 2 for 3D.' : '');
  previous = performance.now();
  requestAnimationFrame(update);
  if (!roomParam && new URLSearchParams(location.search).get('solo') === '1' && !$('entry').hidden) {
    history.replaceState(null, '', location.pathname);
    solo();
  }
  if (roomParam) {
    try {
      ticket = sessionStorage.getItem('drive:' + roomParam) || '';
    } catch {}
    if (ticket) {
      room = roomParam;
      connect('resume', roomParam);
    }
  }
}
boot().catch((e) => {
  console.error(e);
  connection('The city did not load. Check your connection and refresh.');
});
