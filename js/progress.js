// Progression du joueur, gardée sur ce téléphone : expérience, parcours, défi du jour, rangs.
import { newGame, wallProblem, MODES } from './engine.js';

const get = (k, d) => { try { return JSON.parse(localStorage.getItem('blockey.' + k)) ?? d; } catch { return d; } };
let onSave = null;
export function onSaved(fn) { onSave = fn; }
const set = (k, v) => { try { localStorage.setItem('blockey.' + k, JSON.stringify(v)); } catch { /* privé */ } onSave?.(k); };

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

// ---------- Atelier : styles à débloquer ----------
// need : { lvl } niveau du joueur, { stars } étoiles du parcours, { streak } meilleure série du défi.
// Textures du plateau : un bruit SVG réglé différemment pour chaque thème.
const TEX = {
  wood: { freq: '0.012 0.42', oct: 3, matrix: '0 0 0 0 .32  0 0 0 0 .17  0 0 0 0 .05  1.4 0 0 0 -.55', blend: 'multiply' },
  sand: { freq: '0.006 0.07', oct: 2, matrix: '0 0 0 0 .55  0 0 0 0 .33  0 0 0 0 .12  1.3 0 0 0 -.55', blend: 'multiply' },
  moss: { freq: '0.09', oct: 3, matrix: '0 0 0 0 .08  0 0 0 0 .2  0 0 0 0 .04  1.5 0 0 0 -.55', blend: 'multiply' },
  waves: { freq: '0.05 0.012', oct: 2, matrix: '0 0 0 0 .8  0 0 0 0 .95  0 0 0 0 1  2.4 0 0 0 -1.15', blend: 'screen' },
  stars: { freq: '0.8', oct: 1, matrix: '0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  16 0 0 0 -11.6', blend: 'screen' },
  frost: { freq: '0.45', oct: 2, matrix: '0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  3 0 0 0 -1.55', blend: 'screen' },
  lava: { freq: '0.035 0.05', oct: 4, matrix: '0 0 0 0 1  0 0 0 0 .4  0 0 0 0 .08  12 0 0 0 -7.4', blend: 'screen' },
  none: { freq: '0.01', oct: 1, matrix: '0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0 0', blend: 'normal' },
};
// Thèmes du plateau. deco : motif CSS ajouté à la vignette de l'Atelier.
export const WOODS = [
  { id: 'erable', name: 'Érable', board: ['#dcb278', '#cf9f62', '#bf8c51'], cell: '#b98549', grain: 0.4, tex: TEX.wood },
  { id: 'ocean', name: 'Océan', board: ['#3a8ea3', '#287389', '#1b586c'], cell: '#14485a', grain: 0.75, tex: TEX.waves, tint: 'rgba(40, 140, 170, .16)',
    deco: 'repeating-radial-gradient(circle at 30% 130%, transparent 0 7px, rgba(255,255,255,.16) 7px 8px)' },
  { id: 'chene', name: 'Chêne', board: ['#d9c08e', '#c9ad78', '#b59766'], cell: '#a88d5e', grain: 0.36, tex: TEX.wood, need: { lvl: 2 } },
  { id: 'espace', name: 'Espace', board: ['#2a3158', '#1c2142', '#11142c'], cell: '#0b0e22', grain: 0.95, tex: TEX.stars, tint: 'rgba(80, 90, 200, .14)', need: { lvl: 3 },
    deco: 'radial-gradient(1.2px 1.2px at 18% 28%, #fff, transparent), radial-gradient(1px 1px at 72% 62%, #fff, transparent), radial-gradient(1px 1px at 44% 82%, #fffa, transparent), radial-gradient(1.4px 1.4px at 86% 18%, #fff, transparent)' },
  { id: 'foret', name: 'Forêt', board: ['#6a8a4e', '#56723f', '#425a31'], cell: '#334826', grain: 0.5, tex: TEX.moss, tint: 'rgba(90, 140, 70, .12)', need: { stars: 3 } },
  { id: 'cerisier', name: 'Cerisier', board: ['#cf8a5c', '#bb744b', '#a2603c'], cell: '#93533a', grain: 0.42, tex: TEX.wood, need: { stars: 6 } },
  { id: 'glace', name: 'Glace', board: ['#e8f4fa', '#d2e6f0', '#b9d4e4'], cell: '#a6c4d7', grain: 0.6, tex: TEX.frost, tint: 'rgba(170, 210, 235, .12)', need: { streak: 2 } },
  { id: 'noyer', name: 'Noyer', board: ['#8e6646', '#795540', '#62442f'], cell: '#583b27', grain: 0.45, tex: TEX.wood, need: { lvl: 4 } },
  { id: 'desert', name: 'Désert', board: ['#ecc88e', '#ddb173', '#c99a5c'], cell: '#c38c52', grain: 0.5, tex: TEX.sand, tint: 'rgba(230, 170, 90, .12)', need: { stars: 12 },
    deco: 'repeating-linear-gradient(170deg, transparent 0 6px, rgba(150,90,30,.18) 6px 8px)' },
  { id: 'bouleau', name: 'Bouleau', board: ['#efdfc1', '#e4cfa9', '#d4bc93'], cell: '#c8ac80', grain: 0.26, tex: TEX.wood, need: { streak: 3 } },
  { id: 'ebene', name: 'Ébène', board: ['#4d423a', '#3d342e', '#2d2622'], cell: '#231c18', grain: 0.5, tex: TEX.wood, need: { lvl: 6 } },
  { id: 'volcan', name: 'Volcan', board: ['#3d2c27', '#2c1f1b', '#1d1412'], cell: '#140d0b', grain: 0.5, tex: TEX.lava, tint: 'rgba(230, 90, 40, .14)', need: { lvl: 8 },
    deco: 'radial-gradient(circle at 30% 70%, rgba(255,110,40,.55), transparent 30%), radial-gradient(circle at 75% 30%, rgba(255,140,50,.4), transparent 25%)' },
  { id: 'bonbon', name: 'Bonbon', board: ['#f7cadb', '#f0b3c9', '#e69bb7'], cell: '#d9809f', grain: 0, tex: TEX.none, tint: 'rgba(240, 160, 200, .12)', need: { stars: 18 } },
];
export const THEMES = WOODS;
export const WALL_WOODS = [
  { id: 'noyer', name: 'Noyer', wood: ['#7a5232', '#5a3a22', '#3b2414'] },
  { id: 'corail', name: 'Corail', wood: ['#f2906f', '#d96b50', '#b04c37'], need: { stars: 3 } },
  { id: 'erable', name: 'Érable', wood: ['#e6c48e', '#cfa66c', '#ad8450'], need: { lvl: 2 } },
  { id: 'acier', name: 'Acier', wood: ['#c3cad4', '#8e98a6', '#5c6573'], need: { lvl: 3 } },
  { id: 'ebene', name: 'Ébène', wood: ['#4c423a', '#2f2823', '#1a1512'], need: { lvl: 5 } },
  { id: 'cerisier', name: 'Cerisier', wood: ['#b86e45', '#955132', '#6f3a21'], need: { stars: 9 } },
  { id: 'glace', name: 'Glace', wood: ['#f6fcff', '#d3e9f4', '#a8cadf'], need: { streak: 3 } },
  { id: 'basalte', name: 'Basalte', wood: ['#605a56', '#3e3a38', '#221f1e'], need: { lvl: 7 } },
  { id: 'menthe', name: 'Menthe', wood: ['#c4f2e0', '#93dec2', '#62c19e'], need: { stars: 18 } },
  { id: 'bouleau', name: 'Bouleau', wood: ['#f2e5c9', '#ddc9a2', '#bfa77e'], need: { streak: 5 } },
];
export const PAWN_COLORS = [
  { id: 'rouge', name: 'Rouge', color: '#D2553F' },
  { id: 'bleu', name: 'Bleu', color: '#3C7DC2' },
  { id: 'vert', name: 'Vert', color: '#4E9A52' },
  { id: 'creme', name: 'Crème', color: '#E6DDCB' },
  { id: 'moutarde', name: 'Moutarde', color: '#D9A43A', need: { lvl: 2 } },
  { id: 'prune', name: 'Prune', color: '#7D4A8C', need: { lvl: 3 } },
  { id: 'turquoise', name: 'Turquoise', color: '#2E9C97', need: { stars: 9 } },
  { id: 'corail', name: 'Corail', color: '#E9785F', need: { streak: 3 } },
  { id: 'nuit', name: 'Nuit', color: '#2B3442', need: { lvl: 6 } },
  { id: 'or', name: 'Or', color: '#C9A13B', need: { stars: 30 } },
];
export const FINISHES = [
  { id: 'laque', name: 'Laqué' },
  { id: 'mat', name: 'Mat', need: { lvl: 2 } },
  { id: 'metal', name: 'Métal', need: { lvl: 5 } },
];

// Formes de pion : la tienne seulement, quand tu joues seul, contre les bots ou en ligne.
export const SHAPES = [
  { id: 'rond', name: 'Rond' },
  { id: 'carre', name: 'Carré' },
  { id: 'hexa', name: 'Hexagone', need: { lvl: 2 } },
  { id: 'losange', name: 'Losange', need: { lvl: 3 } },
  { id: 'goutte', name: 'Goutte', need: { stars: 6 } },
  { id: 'coeur', name: 'Cœur', need: { streak: 3 } },
  { id: 'fleur', name: 'Fleur', need: { lvl: 5 } },
  { id: 'etoile', name: 'Étoile', need: { stars: 15 } },
  { id: 'couronne', name: 'Couronne', need: { lvl: 9 } },
  { id: 'soleil', name: 'Soleil', need: { stars: 33 } },
];

export function needText(need) {
  if (!need) return '';
  if (need.lvl) return `Niveau ${need.lvl}`;
  if (need.stars) return `${need.stars} étoiles`;
  return `Série de ${need.streak} jours`;
}
// Mode admin : tout est débloqué dans l'Atelier (sur ce téléphone seulement).
// Le drapeau « admin » n'est posé que si le serveur confirme que le compte connecté est admin.
export const isAdminAccount = () => get('admin', false) === true;
export const isAdmin = () => isAdminAccount() && get('adminUnlock', true) !== false;
export function setAdmin(on) { set('admin', !!on); }
export function setAdminUnlock(on) { set('adminUnlock', !!on); }

// Tutoriel terminé (gardé avec le compte).
export const tutorialDone = () => get('tutorial', false) === true;
export function finishTutorial() {
  if (tutorialDone()) return false;
  set('tutorial', true);
  return true;
}

export function isUnlocked(item) {
  const n = item.need;
  if (!n || isAdmin()) return true;
  if (n.lvl) return levelOf(xp()).lvl >= n.lvl;
  if (n.stars) return totalStars() >= n.stars;
  return bestStreak() >= n.streak;
}
const CATALOG = [['Thème', WOODS], ['Murs', WALL_WOODS], ['Pion', PAWN_COLORS], ['Finition', FINISHES], ['Forme', SHAPES]];
// Liste lisible de ce qui est débloqué, pour annoncer les nouveautés.
export function unlockedList() {
  return CATALOG.flatMap(([kind, list]) => list.filter(isUnlocked).map((it) => `${kind} ${it.name}`));
}

const DEFAULT_LOOK = { board: 'erable', walls: 'noyer', color: null, finish: 'laque', shape: 'rond' };
export function look() {
  const l = { ...DEFAULT_LOOK, ...get('look', {}) };
  // Un style qui ne serait plus débloqué revient au style de base.
  const ok = (list, id) => list.find((x) => x.id === id && isUnlocked(x));
  if (!ok(WOODS, l.board)) l.board = 'erable';
  if (!ok(WALL_WOODS, l.walls)) l.walls = 'noyer';
  if (!ok(FINISHES, l.finish)) l.finish = 'laque';
  if (!ok(SHAPES, l.shape)) l.shape = 'rond';
  if (l.color && !PAWN_COLORS.some((c) => c.color === l.color && isUnlocked(c))) l.color = null;
  return l;
}
export function setLook(patch) { set('look', { ...look(), ...patch }); }

// ---------- Quêtes du jour : 3 petits objectifs, les mêmes pour tout le monde ----------
export const QUESTS = [
  { id: 'winBot', text: 'Gagne 2 parties contre un bot', goal: 2, xp: 40 },
  { id: 'game', text: 'Joue 3 parties', goal: 3, xp: 30 },
  { id: 'wall', text: 'Pose 10 murs', goal: 10, xp: 30 },
  { id: 'brilliant', text: 'Joue un coup très bon (!!) ou excellent (★)', goal: 1, xp: 50 },
  { id: 'accurate', text: 'Finis une partie avec 85 % de précision', goal: 1, xp: 50 },
  { id: 'puzzle', text: 'Résous une énigme', goal: 1, xp: 40 },
  { id: 'winRace', text: 'Gagne une partie en Course', goal: 1, xp: 40 },
  { id: 'daily', text: 'Réussis le défi du jour', goal: 1, xp: 40 },
  { id: 'star', text: 'Gagne une étoile dans le Parcours', goal: 1, xp: 40 },
  { id: 'online', text: 'Joue une partie en ligne', goal: 1, xp: 40 },
];
export const QUEST_BONUS = 50;
function questIds(key = dayKey()) {
  const rand = rng(Number(key.replaceAll('-', '')) * 7 + 3);
  const pool = [...QUESTS];
  const out = [];
  while (out.length < 3) out.push(pool.splice(Math.floor(rand() * pool.length), 1)[0].id);
  return out;
}
const questState = () => { const q = get('quests', null); return q && q.day === dayKey() ? q : { day: dayKey(), n: {} }; };
export function questsToday() {
  const q = questState();
  return questIds().map((id) => {
    const Q = QUESTS.find((x) => x.id === id), n = Math.min(Q.goal, q.n[id] || 0);
    return { ...Q, n, done: n >= Q.goal };
  });
}
// Fait avancer les quêtes du jour ; renvoie celles qui viennent d'être accomplies (et le bonus si les 3 le sont).
export function questEvent(id, amount = 1) {
  if (!amount) return { done: [], bonus: false };
  const ids = questIds();
  if (!ids.includes(id)) return { done: [], bonus: false };
  const before = questsToday();
  const q = questState();
  q.n[id] = (q.n[id] || 0) + amount;
  set('quests', q);
  const after = questsToday();
  const done = after.filter((x, i) => x.done && !before[i].done);
  const bonus = done.length > 0 && after.every((x) => x.done);
  return { done, bonus };
}

// ---------- Énigmes ----------
export const solvedPuzzles = () => new Set(get('puzzles', []));
export function solvePuzzle(i) {
  const s = solvedPuzzles();
  if (s.has(i)) return false;
  s.add(i);
  set('puzzles', [...s].sort((a, b) => a - b));
  return true;
}
// Une énigme du jour, la même pour tout le monde.
export const puzzleOfDay = (count, key = dayKey()) => Math.floor(new Date(key + 'T12:00').getTime() / 864e5) % count;
