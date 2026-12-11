// Blockey : moteur de règles pur (aucun accès au DOM).
// Coordonnées : r = ligne (0 en haut), c = colonne (0 à gauche).
// Un mur occupe une intersection (r, c) entre 4 cases, r et c dans [0, size-2].
//   'h' : bloque le passage entre les lignes r et r+1, pour les colonnes c et c+1
//   'v' : bloque le passage entre les colonnes c et c+1, pour les lignes r et r+1

export const COLORS = ['#D2553F', '#3C7DC2', '#4E9A52', '#E6DDCB'];

export const MODES = {
  classic: {
    id: 'classic', name: 'Face à face', players: 2, walls: 10,
    short: 'Atteins la ligne d’en face',
    desc: 'Chacun part de son bord et doit atteindre la ligne opposée.',
  },
  race: {
    id: 'race', name: 'Course', players: 2, walls: 10,
    short: 'Même départ, même arrivée',
    desc: 'Les deux joueurs partent de la même ligne et visent la même arrivée.',
  },
  core2: {
    id: 'core2', name: 'Cœur', players: 2, walls: 10,
    short: 'Le premier au centre gagne',
    desc: 'Face à face, mais l’objectif est la case centrale du plateau.',
  },
  core4: {
    id: 'core4', name: 'Cœur à 4', players: 4, walls: 5,
    short: '4 joueurs, un seul centre',
    desc: 'Quatre joueurs, un par bord, 5 murs chacun. Le premier au centre gagne.',
  },
};

const DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];

function setup(mode, size) {
  const m = size - 1, mid = Math.floor(size / 2);
  const centre = { type: 'cell', r: mid, c: mid };
  switch (mode) {
    case 'race': return [
      { r: m, c: mid - 1, goal: { type: 'row', row: 0 } },
      { r: m, c: mid + 1, goal: { type: 'row', row: 0 } },
    ];
    case 'core2': return [
      { r: m, c: mid, goal: centre },
      { r: 0, c: mid, goal: centre },
    ];
    case 'core4': return [
      { r: m, c: mid, goal: centre },
      { r: mid, c: 0, goal: centre },
      { r: 0, c: mid, goal: centre },
      { r: mid, c: m, goal: centre },
    ];
    default: return [
      { r: m, c: mid, goal: { type: 'row', row: 0 } },
      { r: 0, c: mid, goal: { type: 'row', row: m } },
    ];
  }
}

// walls : nombre de murs par joueur, 'inf' pour illimité (par défaut, celui du mode).
// clock : { base (secondes), inc (secondes ajoutées après chaque coup) } ou null.
export const INFINITE_WALLS = 99;
export function newGame({ mode = 'classic', size = 9, names = [], walls, clock = null } = {}) {
  const def = MODES[mode] || MODES.classic;
  const infinite = walls === 'inf';
  const count = infinite ? INFINITE_WALLS : Number.isFinite(walls) ? walls : def.walls;
  const players = setup(def.id, size).map((p, i) => ({
    ...p,
    start: { r: p.r, c: p.c },
    name: names[i] || `Joueur ${i + 1}`,
    color: COLORS[i],
    walls: count,
  }));
  return {
    mode: def.id, size, players, walls: [], turn: 0, winner: null, ply: 0, last: null,
    rules: { walls: count, infinite },
    clock: clock ? { base: clock.base, inc: clock.inc, left: players.map(() => clock.base * 1000) } : null,
  };
}

// La pendule d'un joueur est tombée : à deux, l'autre gagne ; à quatre, le plus proche de son but.
export function timeOut(state, seat) {
  const s = structuredClone(state);
  const others = s.players.map((_, i) => i).filter((i) => i !== seat);
  const d = distances(s);
  s.winner = others.reduce((best, i) => (d[i] >= 0 && (best < 0 || d[i] < d[best]) ? i : best), -1);
  if (s.winner < 0) s.winner = others[0];
  s.reason = 'time';
  s.flagged = seat;
  return s;
}

export const key = (o, r, c) => `${o}${r},${c}`;
export function wallSet(state) {
  const s = new Set();
  for (const w of state.walls) s.add(key(w.o, w.r, w.c));
  return s;
}

const inside = (size, r, c) => r >= 0 && c >= 0 && r < size && c < size;

// Vrai si un mur empêche de passer de (r1,c1) à la case voisine (r2,c2).
export function blocked(ws, r1, c1, r2, c2) {
  if (r2 === r1 + 1) return ws.has(key('h', r1, c1)) || ws.has(key('h', r1, c1 - 1));
  if (r2 === r1 - 1) return ws.has(key('h', r2, c1)) || ws.has(key('h', r2, c1 - 1));
  if (c2 === c1 + 1) return ws.has(key('v', r1, c1)) || ws.has(key('v', r1 - 1, c1));
  if (c2 === c1 - 1) return ws.has(key('v', r1, c2)) || ws.has(key('v', r1 - 1, c2));
  return true;
}

export function atGoal(p, r = p.r, c = p.c) {
  return p.goal.type === 'row' ? r === p.goal.row : r === p.goal.r && c === p.goal.c;
}

// Longueur du plus court chemin vers l'objectif (pions ignorés), -1 si impossible.
export function distance(size, ws, p) {
  const seen = new Uint8Array(size * size);
  let q = [[p.r, p.c]], d = 0;
  seen[p.r * size + p.c] = 1;
  while (q.length) {
    const next = [];
    for (const [r, c] of q) {
      if (atGoal(p, r, c)) return d;
      for (const [dr, dc] of DIRS) {
        const nr = r + dr, nc = c + dc;
        if (!inside(size, nr, nc) || seen[nr * size + nc] || blocked(ws, r, c, nr, nc)) continue;
        seen[nr * size + nc] = 1;
        next.push([nr, nc]);
      }
    }
    q = next; d++;
  }
  return -1;
}

export function distances(state) {
  const ws = wallSet(state);
  return state.players.map((p) => distance(state.size, ws, p));
}

export function legalMoves(state, i = state.turn) {
  return movesWith(state.size, wallSet(state), state.players, i);
}

// Déplacements possibles du joueur i, avec un ensemble de murs déjà construit (utilisé par les bots).
export function movesWith(size, ws, players, i) {
  const me = players[i];
  const taken = (r, c) => players.some((p, j) => j !== i && p.r === r && p.c === c);
  const out = [];
  const add = (r, c, jump) => { if (!out.some((m) => m.r === r && m.c === c)) out.push({ r, c, jump }); };
  for (const [dr, dc] of DIRS) {
    const r = me.r + dr, c = me.c + dc;
    if (!inside(size, r, c) || blocked(ws, me.r, me.c, r, c)) continue;
    if (!taken(r, c)) { add(r, c, false); continue; }
    // Un pion adverse est collé : saut tout droit si possible, sinon en diagonale.
    const jr = r + dr, jc = c + dc;
    if (inside(size, jr, jc) && !blocked(ws, r, c, jr, jc) && !taken(jr, jc)) { add(jr, jc, true); continue; }
    for (const [pr, pc] of dr ? [[0, -1], [0, 1]] : [[-1, 0], [1, 0]]) {
      const sr = r + pr, sc = c + pc;
      if (inside(size, sr, sc) && !blocked(ws, r, c, sr, sc) && !taken(sr, sc)) add(sr, sc, true);
    }
  }
  return out;
}

// Renvoie null si le mur est autorisé, sinon la raison (en français).
// Le mur tient-il sur le plateau sans croiser ni chevaucher un autre mur ?
export function wallFits(size, ws, w) {
  if (w.r < 0 || w.c < 0 || w.r > size - 2 || w.c > size - 2) return false;
  if (ws.has(key('h', w.r, w.c)) || ws.has(key('v', w.r, w.c))) return false;
  if (w.o === 'h') return !ws.has(key('h', w.r, w.c - 1)) && !ws.has(key('h', w.r, w.c + 1));
  return !ws.has(key('v', w.r - 1, w.c)) && !ws.has(key('v', w.r + 1, w.c));
}

export function wallProblem(state, w, i = state.turn) {
  const { size } = state;
  if (state.players[i].walls <= 0) return 'Plus de murs disponibles';
  if (w.r < 0 || w.c < 0 || w.r > size - 2 || w.c > size - 2) return 'Hors du plateau';
  const ws = wallSet(state);
  if (ws.has(key('h', w.r, w.c)) || ws.has(key('v', w.r, w.c))) return 'Un mur croise déjà cet endroit';
  if (w.o === 'h' && (ws.has(key('h', w.r, w.c - 1)) || ws.has(key('h', w.r, w.c + 1)))) return 'Chevauche un autre mur';
  if (w.o === 'v' && (ws.has(key('v', w.r - 1, w.c)) || ws.has(key('v', w.r + 1, w.c)))) return 'Chevauche un autre mur';
  ws.add(key(w.o, w.r, w.c));
  for (const p of state.players) if (distance(size, ws, p) < 0) return `Ce mur enfermerait ${p.name}`;
  return null;
}

// Applique une action et renvoie un nouvel état, ou lance une erreur si elle est illégale.
// action = { type: 'move', r, c } | { type: 'wall', r, c, o: 'h'|'v' }
export function apply(state, action, by = state.turn) {
  if (state.winner !== null) throw new Error('La partie est terminée');
  if (by !== state.turn) throw new Error('Ce n’est pas ton tour');
  const s = structuredClone(state);
  const me = s.players[by];
  if (action.type === 'move') {
    if (!legalMoves(state, by).some((m) => m.r === action.r && m.c === action.c)) throw new Error('Déplacement impossible');
    me.r = action.r; me.c = action.c;
    if (atGoal(me)) s.winner = by;
  } else if (action.type === 'wall') {
    const w = { r: action.r, c: action.c, o: action.o === 'v' ? 'v' : 'h' };
    const why = wallProblem(state, w, by);
    if (why) throw new Error(why);
    s.walls.push({ ...w, p: by });
    me.walls--;
  } else {
    throw new Error('Action inconnue');
  }
  s.last = { ...action, by };
  s.ply++;
  if (s.winner === null) s.turn = (s.turn + 1) % s.players.length;
  return s;
}
