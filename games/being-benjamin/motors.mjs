// Existing Avenger engine, load, rolling and boost effects, mixed locally.
// A steering or pedal gesture unlocks the context. The music player has its own volume.
const levels = ['Off', 'Low', 'Normal'];
const clamp = (x) => Math.max(0, Math.min(1, x));
export function motors(settings, save) {
  let level = levels[settings.motor] ? settings.motor : 1;
  const toggle = document.getElementById('motors');
  const label = () => {
    toggle.textContent = 'Car sounds · ' + levels[level];
    toggle.setAttribute('aria-pressed', String(level > 0));
  };
  label();
  let ctx,
    master,
    past = 0,
    vent = 0,
    gear = 0,
    lastImpact = -1,
    boost = false,
    active = false,
    ready = false;
  const voices = {},
    buffers = {};
  function loop(id, file, pan) {
    if (!buffers[file]) return;
    const source = ctx.createBufferSource(),
      gain = ctx.createGain();
    source.buffer = buffers[file];
    source.loop = true;
    gain.gain.value = 0;
    source.connect(gain);
    let direction;
    if (pan && ctx.createStereoPanner) {
      direction = ctx.createStereoPanner();
      gain.connect(direction).connect(master);
    } else gain.connect(master);
    source.start();
    voices[id] = { source, gain, direction };
  }
  function short(file, value) {
    if (!buffers[file]) return;
    const source = ctx.createBufferSource(),
      gain = ctx.createGain();
    source.buffer = buffers[file];
    gain.gain.value = value;
    source.connect(gain);
    gain.connect(master);
    source.start();
  }
  function mix(id, loudness, speed, pan = 0) {
    const v = voices[id];
    if (!v) return;
    const now = ctx.currentTime;
    v.gain.gain.setTargetAtTime(loudness, now, 0.07);
    v.source.playbackRate.setTargetAtTime(speed, now, 0.065);
    v.direction?.pan.setTargetAtTime(pan, now, 0.06);
  }
  async function unlock() {
    if (!level || document.hidden || !globalThis.AudioContext) return;
    active = true;
    try {
      if (ctx) {
        if (ctx.state === 'suspended') await ctx.resume();
        return;
      }
      ctx = new AudioContext({ latencyHint: 'interactive' });
      master = ctx.createGain();
      master.gain.value = 0;
      master.connect(ctx.destination);
      if (ctx.state === 'suspended') await ctx.resume();
      await Promise.allSettled(
        ['body', 'load', 'motion', 'thrust', 'vent', 'touchdown'].map(async (file) => {
          const res = await fetch(new URL('sfx/' + file + '.mp3', import.meta.url));
          if (!res.ok) return;
          buffers[file] = await ctx.decodeAudioData(await res.arrayBuffer());
        })
      );
      for (const key of ['body', 'load', 'motion', 'thrust']) loop(key, key, false);
      loop('other', 'load', true);
      ready = true;
      if (!active) stop();
    } catch {
      label();
    }
  }
  function stop() {
    active = false;
    boost = false;
    gear = 0;
    if (!ctx) return;
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.value = 0;
    if (ctx.state === 'running') ctx.suspend().catch(() => {});
  }
  const stops = [13, 24, 39, 54, 74, 97, 121];
  function step(c, peer, now, menu, radio) {
    if (!ready || !active || !level || now - past < 30 || ctx.state !== 'running' || !c) return;
    past = now;
    const v = Math.abs(c.v),
      pedal = !!(c.keys & 1) || c.boost;
    while (gear < stops.length - 1 && v > stops[gear]) gear++;
    while (gear > 0 && v < stops[gear - 1] * 0.79) gear--;
    const rpm =
      gear === 0
        ? clamp(v / stops[0])
        : 0.48 + 0.52 * clamp((v - stops[gear - 1]) / (stops[gear] - stops[gear - 1]));
    const rev = 0.78 + rpm * 0.83 + (pedal ? 0.06 : 0),
      roll = clamp(v / 58),
      skid = clamp(Math.abs(c.slip) / 8);
    master.gain.setTargetAtTime(
      (level === 1 ? 0.52 : 0.94) * (menu ? 0.34 : radio ? 0.65 : 1),
      ctx.currentTime,
      0.12
    );
    mix('body', 0.44 - 0.14 * roll, rev);
    mix('load', (pedal ? 0.6 : 0.11) * (0.27 + rpm * 0.73), rev * 0.98);
    mix('motion', 0.42 * roll + 0.46 * skid, 0.64 + roll * 0.64 + skid * 0.25);
    mix('thrust', c.boost ? 0.35 : 0, 0.84 + 0.36 * roll);
    if (c.boost) vent = now;
    if (boost && !c.boost && now - vent < 250) short('vent', 0.32);
    boost = !!c.boost;
    if (c.hit > 0.32 && now - lastImpact > 440) {
      short('touchdown', 0.48);
      lastImpact = now;
    }
    if (peer?.connected) {
      const x = peer.x - c.x,
        z = peer.z - c.z,
        d = Math.max(1, Math.hypot(x, z));
      const pan = (z * Math.cos(c.a) - x * Math.sin(c.a)) / d;
      mix('other', clamp(1 - d / 65) * 0.27, 0.8 + clamp(Math.abs(peer.v) / 45) * 0.78, pan);
    } else mix('other', 0, 1);
  }
  toggle.onclick = () => {
    level = (level + 1) % levels.length;
    settings.motor = level;
    label();
    if (level) unlock();
    else stop();
    save();
  };
  return { step, unlock, stop };
}
