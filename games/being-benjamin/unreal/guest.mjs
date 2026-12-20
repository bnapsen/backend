import { Room, service, formatCode, parseCode } from './together.mjs';
import { receiver } from '../radio.mjs';
import { motors } from '../motors.mjs';
const $ = (id) => document.getElementById(id),
  screen = $('screen'),
  ctx = screen.getContext('2d', { alpha: false });
const local = location.hostname === '127.0.0.1';
const endpoint = local ? 'ws://' + location.host : service;
let room,
  radio,
  timeout,
  settings = { motor: 0 };
try {
  settings = JSON.parse(localStorage.getItem('bb.guest.prefs.v1')) || settings;
} catch {}
const save = () => {
  try {
    localStorage.setItem('bb.guest.prefs.v1', JSON.stringify(settings));
  } catch {}
};
const sounds = motors(settings, save);
let loadingRadio = false;
async function loadRadio() {
  if (radio || loadingRadio) return;
  loadingRadio = true;
  try {
    radio = await receiver(settings, save, (text) => {
      $('toast').textContent = text;
      $('toast').hidden = false;
      clearTimeout(timeout);
      timeout = setTimeout(() => ($('toast').hidden = true), 2400);
    });
    $('radioBtn').disabled = false;
  } catch {
    $('radioPill').textContent = 'Radio offline';
  }
  loadingRadio = false;
}
function message(text, error = false) {
  $('message').textContent = text;
  $('message').classList.toggle('error', error);
}
function cover(main, sub) {
  $('notice').textContent = main;
  $('hint').textContent = sub;
  $('cover').hidden = false;
  $('take').disabled = true;
  $('focusHint').hidden = true;
  if (focused) release();
  sounds.stop();
}
let paired = false,
  focused = false,
  seen = 0,
  drawable = false,
  frames = 0,
  network = 0;
let decoder = null,
  format = '',
  generation = 0,
  needKey = true,
  consecutive = 0,
  failed = 0,
  ack = 0;
let dims = '',
  lastData = 0,
  decodeBusy = false,
  currentCar = false,
  clock = 0;
const formats = ['', 'avc1.42001f', 'vp8', 'jpeg'];
let caps = 4;
async function capabilities() {
  if (!globalThis.VideoDecoder) return;
  for (const i of [1, 2]) {
    try {
      const x = await VideoDecoder.isConfigSupported({
        codec: formats[i],
        codedWidth: 1280,
        codedHeight: 720,
        optimizeForLatency: true,
      });
      if (x.supported) caps |= i;
    } catch {}
  }
}
function clearVideo() {
  generation++;
  needKey = true;
  format = '';
  decodeBusy = false;
  consecutive = 0;
  drawable = false;
  ack = 0;
  if (decoder && decoder.state !== 'closed') decoder.close();
  decoder = null;
  ctx.clearRect(0, 0, screen.width, screen.height);
}
function paint(frame, id) {
  if (!paired || document.hidden) return;
  if (screen.width !== frame.displayWidth || screen.height !== frame.displayHeight) {
    screen.width = frame.displayWidth || frame.width;
    screen.height = frame.displayHeight || frame.height;
  }
  ctx.drawImage(frame, 0, 0, screen.width, screen.height);
  dims = screen.width + ' × ' + screen.height;
  frames++;
  seen = performance.now();
  ack = id;
  drawable = true;
  $('cover').hidden = true;
  $('take').disabled = false;
  $('focusHint').hidden = focused;
}
function decode(packet) {
  if (!paired || packet.length < 2) return;
  if (packet[0] === 0) {
    if (drawable || decoder) clearVideo();
    cover(
      packet[1] === 2 ? 'Host paused' : 'Waiting for your view',
      packet[1] === 2
        ? 'The game will resume with your host.'
        : 'The host may be in a menu or loading a neighborhood.'
    );
    return;
  }
  if (packet.length < 13 || document.hidden) return;
  const data = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  const codec = packet[0],
    key = !!(packet[1] & 1),
    id = data.getUint32(4),
    w = data.getUint16(8),
    h = data.getUint16(10);
  if (![1, 2, 3].includes(codec) || w < 320 || w > 1280 || h * 16 !== w * 9 || !id) return;
  lastData = performance.now();
  const car = !!(packet[1] & 10);
  if (currentCar && !car) sounds.stop();
  currentCar = car;
  if (car && focused) {
    if (settings.motor > 0 && clock++ % 80 === 0) sounds.unlock();
    sounds.step(
      { v: data.getUint16(2) / 36, slip: 0, keys: mask(), boost: !!(packet[1] & 4), hit: 0 },
      null,
      performance.now(),
      false,
      $('radioBtn').classList.contains('on')
    );
  }
  const type = codec + '-' + w + '-' + h;
  if (type !== format) {
    clearVideo();
    format = type;
  }
  const gen = generation;
  if (codec === 3) {
    if (decodeBusy) return;
    decodeBusy = true;
    createImageBitmap(new Blob([packet.subarray(12)], { type: 'image/jpeg' }))
      .then((frame) => {
        if (gen === generation) paint(frame, id);
        frame.close();
      })
      .catch(() => {})
      .finally(() => {
        if (gen === generation) decodeBusy = false;
      });
    return;
  }
  if (consecutive + 1 !== id) needKey = true;
  consecutive = id;
  if (!key && needKey) return;
  const fail = () => {
    if (gen === generation) {
      failed |= codec;
      clearVideo();
    }
  };
  try {
    if (!decoder) {
      decoder = new VideoDecoder({
        output: (frame) => {
          if (gen === generation) paint(frame, Math.round(frame.timestamp / 1000));
          frame.close();
        },
        error: fail,
      });
      decoder.configure({ codec: formats[codec], codedWidth: w, codedHeight: h, optimizeForLatency: true });
    }
    if (decoder.decodeQueueSize > 4) {
      needKey = true;
      return;
    }
    decoder.decode(
      new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: id * 1000, data: packet.subarray(12) })
    );
    needKey = false;
  } catch {
    fail();
  }
}
const buttons = {
  KeyW: 1,
  ArrowUp: 1,
  KeyS: 2,
  ArrowDown: 2,
  KeyA: 4,
  KeyD: 8,
  ShiftLeft: 16,
  ShiftRight: 16,
  Space: 32,
  KeyC: 64,
  KeyF: 128,
  KeyR: 256,
  Mouse0: 512,
  Mouse2: 1024,
  KeyX: 2048,
  Digit2: 4096,
  Digit3: 8192,
  ArrowLeft: 16384,
  ArrowRight: 32768,
  Digit1: 65536,
  KeyE: 131072,
  KeyH: 262144,
};
const down = new Set();
let taps = 0,
  dx = 0,
  dy = 0,
  previous = 0,
  dirty = false;
function mask() {
  let n = 0;
  for (const code of down) n |= buttons[code];
  return n;
}
function input(force = false) {
  if (!paired || !room?.media) return;
  const now = performance.now(),
    keys = mask();
  if (now - previous < (force ? 13 : dirty || dx || dy || taps ? 16 : keys ? 45 : 110)) return;
  const data = new Uint8Array(20),
    v = new DataView(data.buffer);
  data[0] = 73;
  data[1] = (caps & ~failed) | (needKey ? 8 : 0) | (document.hidden ? 16 : 0) | (focused ? 0 : 32);
  if (focused && drawable && !document.hidden) {
    v.setUint32(4, keys);
    v.setUint32(8, taps);
    v.setInt16(12, Math.max(-800, Math.min(800, Math.round(dx))));
    v.setInt16(14, Math.max(-480, Math.min(480, Math.round(dy))));
  }
  v.setUint32(16, ack);
  if (room.send(data)) {
    dx = dy = taps = 0;
    previous = now;
    dirty = false;
  }
}
function press(code, active) {
  if (!focused || !Object.hasOwn(buttons, code)) return;
  if (active && !down.has(code)) {
    down.add(code);
    taps |= buttons[code];
  }
  if (!active) down.delete(code);
  dirty = true;
  input(true);
}
function release() {
  down.clear();
  dx = dy = taps = 0;
  focused = false;
  previous = 0;
  input(true);
  if (document.pointerLockElement === screen) document.exitPointerLock();
  $('focusHint').hidden = !drawable;
  $('take').textContent = 'Take control';
  sounds.stop();
}
function take() {
  if (!drawable || focused || !paired) return;
  screen.focus({ preventScroll: true });
  focused = true;
  $('focusHint').hidden = true;
  $('take').textContent = 'Release';
  const lock = screen.requestPointerLock?.();
  if (lock?.catch) lock.catch(() => {});
  if (settings.motor) sounds.unlock();
}
$('take').onclick = () => (focused ? release() : take());
$('full').onclick = () =>
  document.fullscreenElement ? document.exitFullscreen() : $('stage').requestFullscreen?.();
$('helpBtn').onclick = () => {
  $('help').hidden = !$('help').hidden;
  $('helpBtn').setAttribute('aria-expanded', String(!$('help').hidden));
};
screen.onclick = take;
screen.oncontextmenu = (e) => e.preventDefault();
screen.onmousedown = (e) => {
  if (focused) {
    e.preventDefault();
    press('Mouse' + e.button, true);
  }
};
window.addEventListener('mouseup', (e) => press('Mouse' + e.button, false));
screen.onmousemove = (e) => {
  if (focused) {
    dx += e.movementX;
    dy += e.movementY;
  }
};
window.addEventListener('keydown', (e) => {
  if (!focused) return;
  if (e.key === 'Escape' || e.key === 'Tab') {
    release();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || !Object.hasOwn(buttons, e.code)) return;
  e.preventDefault();
  if (!e.repeat) press(e.code, true);
});
window.addEventListener('keyup', (e) => {
  if (focused && down.has(e.code)) {
    e.preventDefault();
    press(e.code, false);
  }
});
window.addEventListener('blur', release);
document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement) release();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    release();
    clearVideo();
    radio?.stop();
  } else needKey = true;
});
setInterval(() => input(), 16);
setInterval(() => {
  if (!paired) return;
  if (drawable && performance.now() - seen > 1450) {
    clearVideo();
    cover('Reconnecting video', 'Your character has stopped. Waiting for a fresh frame.');
  }
  $('quality').textContent = [dims, Math.round(frames / 2) + ' fps', network ? network + ' ms to relay' : '']
    .filter(Boolean)
    .join(' · ');
  frames = 0;
}, 2000);
function showJoin(joining, focus = true) {
  $('choices').hidden = joining;
  $('joinGate').hidden = !joining;
  $('how').open = false;
  if (focus) (joining ? $('name') : $('hostGame')).focus({ preventScroll: true });
}
$('friend').onclick = () => showJoin(true);
$('ways').onclick = () => {
  if (room) lobby('Request canceled.');
  showJoin(false);
};
function form(busy) {
  $('request').hidden = busy;
  $('cancel').hidden = !busy;
  $('name').disabled = $('invite').disabled = busy;
}
function lobby(text, error = false) {
  release();
  paired = false;
  room?.close();
  room = null;
  clearVideo();
  radio?.stop();
  $('play').hidden = true;
  $('lobby').hidden = false;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  form(false);
  message(text, error);
}
function event(t, m) {
  if (t === 'waiting') {
    if ($('play').hidden) message('Request sent. Waiting for the host to let you in…');
    else cover('Rejoining', 'Waiting for the host.');
  } else if (t === 'ping') network = m.ms;
  else if (t === 'paired') {
    clearVideo();
    paired = true;
    failed = 0;
    seen = performance.now();
    network = 0;
    frames = 0;
    previous = 0;
    $('play').hidden = false;
    $('lobby').hidden = true;
    $('quality').textContent = 'Connected';
    cover('Joining Spokane', 'Loading your character and car…');
    input(true);
    void loadRadio();
    window.scrollTo(0, 0);
  } else if (t === 'retry') {
    paired = false;
    clearVideo();
    release();
    if ($('play').hidden)
      message(
        m.why === 'missing'
          ? 'Looking for your host. Check that the invite is open…'
          : 'Connecting to BNAPSEN…'
      );
    else cover('Reconnecting', 'Keep this tab open to return to the game.');
  } else if (t === 'closed') {
    const messages = {
      missing: 'No open session found. Check the invite or ask the host for a new one.',
      full: 'Both seats are taken. Wait for the host to open another seat.',
      removed: 'Your host closed your seat.',
      unanswered: 'The host didn’t answer in time. You can try again.',
      declined: 'The host declined your request.',
      name: 'Please enter a display name.',
      ended: 'The host ended this session.',
      invalid: 'Check your invite and try again.',
      replaced: 'This guest is connected in another tab.',
    };
    lobby(
      messages[m.why] || 'The connection closed. Check your internet connection and try again.',
      m.why !== 'ended'
    );
  }
}
$('cancel').onclick = () => lobby('Request canceled.');
$('leave').onclick = () => lobby('You left the session.');
$('join').onsubmit = (e) => {
  e.preventDefault();
  const name = $('name')
    .value.normalize('NFKC')
    .replace(/[^\p{L}\p{N} ._-]/gu, '')
    .trim()
    .slice(0, 20);
  const code = parseCode($('invite').value);
  if (!name) {
    message('Enter a name so your host knows who is joining.', true);
    $('name').focus();
    return;
  }
  if (!code) {
    message('Paste your private link or the four groups of four characters.', true);
    $('invite').focus();
    return;
  }
  if (room) return;
  settings.name = name;
  save();
  $('name').value = name;
  $('invite').value = formatCode(code);
  form(true);
  message('Finding your host…');
  room = new Room({ code, endpoint, name, event, receive: decode });
};
window.addEventListener('pagehide', () => {
  release();
  room?.close();
  radio?.stop();
  save();
});
$('creditLink').onclick = (e) => {
  e.preventDefault();
  $('credits').showModal();
};
$('mapInfo').onclick = () => $('credits').showModal();
$('ok').onclick = () => $('credits').close();
$('name').value = settings.name || '';
function applyInvite() {
  if (!location.hash || room) return;
  if (location.hash === '#join') {
    history.replaceState(null, '', location.pathname);
    showJoin(true, false);
    return;
  }
  const code = parseCode(location.hash);
  showJoin(true, false);
  history.replaceState(null, '', location.pathname);
  if (code) {
    $('invite').value = formatCode(code);
    message('Private invite loaded. Request to join when you’re ready.');
  } else message('That invite looks incomplete. Paste the full link above.', true);
}
window.addEventListener('hashchange', applyInvite);
applyInvite();
if (self !== top || !window.isSecureContext || !crypto.subtle || !window.WebSocket) {
  message('Open this page directly in a recent desktop browser over HTTPS.', true);
} else {
  $('request').disabled = false;
  void capabilities();
}
