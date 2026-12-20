// This list contains only the cleared full songs with their existing DJ intros.
const el = (id) => document.getElementById(id);
const base = 'https://storage.googleapis.com/bnapsen-downloads-1000121513328/games/being-benjamin/radio/v1/';
export async function receiver(saved, save, notify) {
  const stations = await fetch(new URL('./stations.json', import.meta.url)).then((r) => r.json());
  const audio = new Audio();
  audio.preload = 'none';
  const radio = saved.radio || {};
  const clamp = (v, max) => (Number.isInteger(v) && v >= 0 && v <= max ? v : 0);
  let i = clamp(radio.band, stations.length - 1),
    wanted = false,
    action = 0;
  let positions = stations.map((s, k) => ({
    track: clamp(radio.positions?.[k]?.track, s.songs.length - 1),
    at: Math.max(0, Math.min(900, Number(radio.positions?.[k]?.at) || 0)),
  }));
  let selected = '';
  el('volume').value = clamp(radio.volume ?? 42, 100);
  audio.volume = Number(el('volume').value) / 100;
  function snapshot() {
    if (selected && Number.isFinite(audio.currentTime) && audio.currentTime > 0 && !audio.ended)
      positions[i].at = audio.currentTime;
    saved.radio = { band: i, positions, volume: Math.round(audio.volume * 100) };
  }
  function update() {
    const s = stations[i],
      p = positions[i];
    el('title').textContent = s.songs[p.track].title;
    el('station').textContent = s.name;
    el('dj').textContent = s.dj + '   /   ' + (p.track + 1) + ' of ' + s.songs.length;
    el('listen').textContent = wanted ? 'Pause' : 'Play';
    el('radioPill').textContent = wanted ? s.name.match(/[0-9]+\.[0-9]/)?.[0] || 'On' : 'Radio';
    el('radioBtn').classList.toggle('on', wanted);
  }
  async function play() {
    const job = ++action,
      s = stations[i],
      p = positions[i],
      t = s.songs[p.track];
    wanted = true;
    update();
    el('audioStatus').textContent = 'Tuning in…';
    try {
      if (selected !== t.file) {
        selected = t.file;
        audio.src = base + t.file;
        if (p.at > 0) audio.currentTime = p.at;
      }
      await audio.play();
      if (job !== action) return;
      el('audioStatus').textContent = '';
      notify(s.name + ' • ' + t.title);
    } catch {
      if (job !== action) return;
      selected = '';
      wanted = false;
      update();
      el('audioStatus').textContent = 'Could not tune in. Try Play again.';
    }
  }
  function stop() {
    ++action;
    snapshot();
    wanted = false;
    audio.pause();
    update();
    el('audioStatus').textContent = '';
  }
  function toggle() {
    if (wanted) stop();
    else play();
  }
  function change(next, skip = false) {
    const on = wanted;
    stop();
    selected = '';
    if (skip) positions[i] = { track: (positions[i].track + 1) % stations[i].songs.length, at: 0 };
    else i = (i + next + stations.length) % stations.length;
    update();
    snapshot();
    save();
    if (on) play();
    else notify(stations[i].name + ' • ' + stations[i].songs[positions[i].track].title);
  }
  audio.onended = () => {
    if (wanted) change(0, true);
  };
  audio.onerror = () => {
    if (wanted) {
      stop();
      selected = '';
      el('audioStatus').textContent = 'Connection lost. Tap Play to retry.';
    }
  };
  el('listen').onclick = toggle;
  el('skip').onclick = () => change(0, true);
  el('prevStation').onclick = () => change(-1);
  el('nextStation').onclick = () => change(1);
  el('volume').oninput = () => {
    audio.volume = Number(el('volume').value) / 100;
    snapshot();
  };
  el('volume').onchange = save;
  el('radioBtn').onclick = () => {
    el('radio').hidden = !el('radio').hidden;
  };
  update();
  return { toggle, stop, snapshot, station: () => change(1), next: () => change(0, true) };
}
