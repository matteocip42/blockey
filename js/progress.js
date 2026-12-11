// Progression du joueur, gardée sur ce téléphone : expérience, parcours, défi du jour, rangs.
import { newGame, wallProblem, MODES } from './engine.js';

const get = (k, d) => { try { return JSON.parse(localStorage.getItem('blockey.' + k)) ?? d; } catch { return d; } };
const set = (k, v) => { try { localStorage.setItem('blockey.' + k, JSON.stringify(v)); } catch { /* privé */ } };

// ---------- Expérience et niveau ----------
// Le niveau n coûte 80 + 40·(n-1) XP de plus que le précédent.
export function levelOf(xp) {
  let lvl = 1, need = 80, base = 0;
  while (xp >= base + need) { base += need; lvl++; need += 40; }
  return { lvl, into: xp - base, need };
}
export const xp = () => get('xp', 0);
export function addXp(n) {
  const before = xp(), after = before + n;
  set('xp', after);
  return { gained: n, before: levelOf(before), after: levelOf(after) };
}

// ---------- Parcours ----------
// Trois étoiles par niveau : gagner, garder des murs, gagner vite.
export const LEVELS = [
  { id: 'p1', name: 'Premiers pas', mode: 'classic', bots: [400], keep: 4, fast: 12 },
  { id: 'p2', name: 'Côte à côte', mode: 'race', bots: [400], keep: 4, fast: 12 },
  { id: 'p3', name: 'Droit au cœur', mode: 'core2', bots: [400], keep: 4, fast: 6 },
  { id: 'p4', name: 'Le premier mur', mode: 'classic', bots: [800], keep: 3, fast: 13 },
  { id: 'p5', name: 'Coude à coude', mode: 'race', bots: [800], keep: 3, fast: 13 },
  { id: 'p6', name: 'Le centre se ferme', mode: 'core2', bots: [800], keep: 3, fast: 8 },
  { id: 'p7', name: 'Un adversaire rusé', mode: 'classic', bots: [1200], keep: 3, fast: 14 },
  { id: 'p8', name: 'Quatre coins', mode: 'core4', bots: [800, 800, 800], keep: 2, fast: 7 },
  { id: 'p9', name: 'Sprint serré', mode: 'race', bots: [1200], keep: 2, fast: 14 },
  { id: 'p10', name: 'Le stratège', mode: 'classic', bots: [1600], keep: 2, fast: 15 },
  { id: 'p11', name: 'Mêlée au centre', mode: 'core4', bots: [1200, 1200, 1200], keep: 1, fast: 8 },
  { id: 'p12', name: 'Le maître', mode: 'classic', bots: [2000], keep: 1, fast: 16 },
];
export const campaign = () => get('campaign', {});
export const totalStars = () => Object.values(campaign()).reduce((a, b) => a + b, 0);
export const unlocked = (i) => i === 0 || (campaign()[LEVELS[i - 1].id] || 0) > 0;
export const nextLevel = () => { const i = LEVELS.findIndex((l) => !campaign()[l.id]); return i < 0 ? LEVELS.length - 1 : i; };

export function objectives(level) {
  return [
    'Gagner la partie',
    `Gagner en gardant ${level.keep} mur${level.keep > 1 ? 's' : ''} ou plus`,
    `Gagner en ${level.fast} coups ou moins`,
  ];
}
export function starsEarned(level, { won, wallsLeft, actions }) {
  if (!won) return [false, false, false];
  return [true, wallsLeft >= level.keep, actions <= level.fast];
}
// Enregistre le meilleur résultat ; renvoie le nombre d'étoiles nouvellement gagnées.
export function saveStars(id, n) {
  const c = campaign(), old = c[id] || 0;
  if (n > old) { c[id] = n; set('campaign', c); }
  return Math.max(0, n - old);
}

// ---------- Défi du jour ----------
const pad = (n) => String(n).padStart(2, '0');
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const prevKey = (key) => { const d = new Date(key + 'T12:00'); d.setDate(d.getDate() - 1); return dayKey(d); };

function rng(seed) {
  let a = seed >>> 0;
  return () => { a += 0x6d2b79f5; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const TWISTS = [
  { mode: 'classic', elo: 1200, walls: 8, mine: 10, text: 'Le plateau est déjà en travaux' },
  { mode: 'race', elo: 1200, walls: 6, mine: 6, text: 'Course avec seulement 6 murs' },
  { mode: 'core2', elo: 1600, walls: 6, mine: 10, text: 'Le centre est barricadé' },
  { mode: 'classic', elo: 1600, walls: 4, mine: 5, text: 'Face au Stratège avec 5 murs' },
  { mode: 'race', elo: 1600, walls: 10, mine: 10, text: 'Labyrinthe de bois' },
  { mode: 'core2', elo: 1200, walls: 10, mine: 6, text: 'Un chemin tortueux vers le centre' },
  { mode: 'classic', elo: 2000, walls: 6, mine: 10, text: 'Le Maître t’attend' },
];

// Le même défi pour tout le monde, le même jour.
export function dailySpec(key = dayKey()) {
  const seed = Number(key.replaceAll('-', ''));
  const rand = rng(seed);
  const twist = TWISTS[Math.floor(rand() * TWISTS.length)];
  const state = newGame({ mode: twist.mode, names: ['Toi', 'Bot'] });
  state.players[0].walls = twist.mine;
  const n = state.size - 2;
  let tries = 0;
  while (state.walls.length < twist.walls && tries++ < 400) {
    const w = { r: Math.floor(rand() * (n + 1)), c: Math.floor(rand() * (n + 1)), o: rand() < 0.5 ? 'h' : 'v' };
    // Pas de mur collé aux lignes de départ, pour que le défi reste jouable.
    if (w.r === 0 || w.r === n) continue;
    const p = { ...state.players[0], walls: 1 };
    if (wallProblem({ ...state, players: [p, ...state.players.slice(1)] }, w, 0)) continue;
    state.walls.push({ ...w, p: -1 });
  }
  return { key, ...twist, modeName: MODES[twist.mode].name, state };
}

const daily = () => get('daily', { last: null, streak: 0, best: 0, done: {} });
export function dailyDone(key = dayKey()) { return !!daily().done[key]; }
export function streak() {
  const d = daily(), today = dayKey();
  return d.last === today || d.last === prevKey(today) ? d.streak : 0;
}
export const bestStreak = () => daily().best || 0;
export function winDaily(key = dayKey()) {
  const d = daily();
  if (d.done[key]) return { first: false, streak: streak() };
  d.done[key] = true;
  d.streak = d.last === prevKey(key) ? d.streak + 1 : 1;
  d.last = key;
  d.best = Math.max(d.best || 0, d.streak);
  // On ne garde que les 60 derniers jours.
  const keys = Object.keys(d.done).sort();
  for (const k of keys.slice(0, -60)) delete d.done[k];
  set('daily', d);
  return { first: true, streak: d.streak };
}

// ---------- Rangs du classé ----------
export const TIERS = [
  { name: 'Bois', min: 0, color: '#a87a4c' },
  { name: 'Bronze', min: 1000, color: '#c0794a' },
  { name: 'Argent', min: 1150, color: '#b9c0c6' },
  { name: 'Or', min: 1300, color: '#d8b24f' },
  { name: 'Platine', min: 1450, color: '#7fc4bd' },
  { name: 'Diamant', min: 1600, color: '#8fb4f0' },
  { name: 'Maître', min: 1800, color: '#d76b5a' },
];
export function tierOf(elo) {
  let i = 0;
  while (i + 1 < TIERS.length && elo >= TIERS[i + 1].min) i++;
  const t = TIERS[i], next = TIERS[i + 1];
  return { ...t, index: i, next, progress: next ? (elo - t.min) / (next.min - t.min) : 1 };
}

// ---------- Statistiques ----------
export const stats = () => get('stats', { played: 0, won: 0 });
export function countGame(won) { const s = stats(); s.played++; if (won) s.won++; set('stats', s); }
