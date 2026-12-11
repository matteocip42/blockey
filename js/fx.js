// Sons de bois synthétisés (aucun fichier audio) et petites vibrations.
const KEY = 'blockey.sound';
let ctx = null, master = null, noise = null;
let on = localStorage.getItem(KEY) !== 'off';

export const soundOn = () => on;
export function setSound(v) {
  on = v;
  try { localStorage.setItem(KEY, v ? 'on' : 'off'); } catch { /* privé */ }
  if (v) { unlock(); tock(1300, 0.05, 0.3); }
}

// Le navigateur n'autorise le son qu'après un geste de l'utilisateur.
function unlock() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = 0.7;
  master.connect(ctx.destination);
  noise = ctx.createBuffer(1, ctx.sampleRate * 0.25, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
}
window.addEventListener('pointerdown', unlock, { capture: true });
window.addEventListener('keydown', unlock, { capture: true });

const ready = () => on && ctx && ctx.state === 'running';

// Un « toc » de bois : un éclat de bruit filtré et une note très courte.
function tock(freq, decay, gain, at = 0) {
  if (!ready()) return;
  const t = ctx.currentTime + at;
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = 6;
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + decay);
  src.connect(bp).connect(g).connect(master);
  src.start(t); src.stop(t + decay + 0.02);
  tone(freq / 2.4, decay * 1.4, gain * 0.5, 'sine', at);
}

function tone(freq, decay, gain, type = 'triangle', at = 0) {
  if (!ready()) return;
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator();
  o.type = type; o.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  o.connect(g).connect(master);
  o.start(t); o.stop(t + decay + 0.02);
}

const buzz = (p) => {
  if (!on || navigator.userActivation?.hasBeenActive === false) return;
  try { navigator.vibrate?.(p); } catch { /* non pris en charge */ }
};

export const fx = {
  move() { tock(1250, 0.05, 0.45); buzz(8); },
  jump() { tock(1100, 0.05, 0.4); tock(1500, 0.05, 0.4, 0.09); buzz([8, 60, 8]); },
  wall() { tock(420, 0.1, 0.9); tone(95, 0.16, 0.35, 'sine'); buzz(18); },
  bad() { tone(180, 0.12, 0.12, 'square'); buzz([10, 40, 10]); },
  turn() { tone(880, 0.12, 0.06, 'sine'); },
  win() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, 0.5, 0.16, 'triangle', i * 0.09));
    tone(1567.98, 0.9, 0.05, 'sine', 0.36);
    buzz([20, 70, 20, 70, 40]);
  },
  lose() { tone(392, 0.35, 0.12, 'triangle'); tone(293.66, 0.6, 0.12, 'triangle', 0.18); buzz(40); },
  star(i = 0) { tone(1318.5 * (1 + i * 0.122), 0.7, 0.11, 'sine', 0); tone(2637 * (1 + i * 0.122), 0.4, 0.03, 'sine', 0); buzz(12); },
  level() { [659.25, 880, 1174.66].forEach((f, i) => tone(f, 0.6, 0.12, 'triangle', i * 0.11)); },
};
