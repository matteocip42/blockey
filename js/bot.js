// Les bots de Blockey : une recherche minimax (alpha-bêta) dont la profondeur et la
// précision dépendent du niveau. L'Elo affiché est une étiquette de difficulté, pas un classement mesuré.
import { wallSet, key, blocked, distance, movesWith, wallFits, atGoal } from './engine.js';

export const BOTS = [
  { elo: 400, name: 'Novice', depth: 0, random: 0.45, wallChance: 0.08 },
  { elo: 800, name: 'Apprenti', depth: 1, noise: 20, topK: 4 },
  { elo: 1200, name: 'Rusé', depth: 1, noise: 6, topK: 10 },
  { elo: 1600, name: 'Stratège', depth: 2, noise: 0.5, topK: 12 },
  { elo: 2000, name: 'Maître', depth: 6, noise: 0, topK: 10, budget: 1200 },
];
export const botByElo = (elo) => BOTS.find((b) => b.elo === Number(elo)) || BOTS[2];

const WIN = 100000;
const DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];

// Plus court chemin (liste de cases), pions ignorés.
function path(size, ws, p) {
  const prev = new Int16Array(size * size).fill(-1);
  const start = p.r * size + p.c;
  prev[start] = start;
  const q = [start];
  for (let h = 0; h < q.length; h++) {
    const cur = q[h], r = (cur / size) | 0, c = cur % size;
    if (atGoal(p, r, c)) {
      const out = [];
      for (let k = cur; k !== start; k = prev[k]) out.push([(k / size) | 0, k % size]);
      out.push([p.r, p.c]);
      return out.reverse();
    }
    for (const [dr, dc] of DIRS) {
      const nr = r + dr, nc = c + dc;
      if (nr < 0 || nc < 0 || nr >= size || nc >= size) continue;
      const n = nr * size + nc;
      if (prev[n] !== -1 || blocked(ws, r, c, nr, nc)) continue;
      prev[n] = cur;
      q.push(n);
    }
  }
  return [];
}

// Murs qui coupent le chemin le plus court d'un joueur.
function wallsAcross(size, ws, p) {
  const cells = path(size, ws, p), seen = new Set(), out = [];
  const push = (o, r, c) => {
    const k = key(o, r, c);
    if (seen.has(k)) return;
    seen.add(k);
    const w = { o, r, c };
    if (wallFits(size, ws, w)) out.push(w);
  };
  for (let i = 0; i + 1 < cells.length; i++) {
    const [r1, c1] = cells[i], [r2, c2] = cells[i + 1];
    if (r2 === r1 + 1) { push('h', r1, c1); push('h', r1, c1 - 1); }
    else if (r2 === r1 - 1) { push('h', r2, c1); push('h', r2, c1 - 1); }
    else if (c2 === c1 + 1) { push('v', r1, c1); push('v', r1 - 1, c1); }
    else { push('v', r1, c2); push('v', r1 - 1, c2); }
  }
  return out;
}

class Search {
  constructor(state, level) {
    this.size = state.size;
    this.ws = wallSet(state);
    this.pl = state.players.map((p) => ({ r: p.r, c: p.c, goal: p.goal }));
    this.wl = state.players.map((p) => p.walls);
    this.level = level;
    this.deadline = Infinity;
  }

  dist(i) { return distance(this.size, this.ws, this.pl[i]); }

  // Note du point de vue du joueur « side » (à deux joueurs).
  evaluate(side) {
    const o = 1 - side, dS = this.dist(side), dO = this.dist(o);
    return (dO - dS) * 10 + (this.wl[side] - this.wl[o]) * 1.5 + 4;
  }

  // Coups candidats du joueur i, chacun avec une note rapide pour les trier.
  candidates(i, topK) {
    const n = this.pl.length, base = this.pl.map((_, j) => this.dist(j));
    const out = [];
    for (const m of movesWith(this.size, this.ws, this.pl, i)) {
      const me = this.pl[i], r0 = me.r, c0 = me.c;
      me.r = m.r; me.c = m.c;
      const d = atGoal(me) ? 0 : this.dist(i);
      me.r = r0; me.c = c0;
      out.push({ a: { type: 'move', r: m.r, c: m.c }, quick: (base[i] - d) * 10 - (d === 0 ? -WIN : 0) });
    }
    if (this.wl[i] > 0) {
      const walls = [], seen = new Set();
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        for (const w of wallsAcross(this.size, this.ws, this.pl[j])) {
          const k = key(w.o, w.r, w.c);
          if (seen.has(k)) continue;
          seen.add(k);
          this.ws.add(k);
          const after = this.pl.map((_, x) => this.dist(x));
          this.ws.delete(k);
          if (after.some((d) => d < 0)) continue; // enfermerait quelqu'un
          let gain = 0;
          for (let x = 0; x < n; x++) if (x !== i) gain = Math.max(gain, after[x] - base[x]);
          const gain2 = n === 2 ? after[1 - i] - base[1 - i] : gain;
          const loss = after[i] - base[i];
          const score = gain2 - loss;
          if (score >= 1) walls.push({ a: { type: 'wall', r: w.r, c: w.c, o: w.o }, quick: score * 10 - 1.5 });
        }
      }
      walls.sort((x, y) => y.quick - x.quick);
      out.push(...walls.slice(0, topK));
    }
    out.sort((x, y) => y.quick - x.quick);
    return out;
  }

  play(i, a) {
    if (a.type === 'move') {
      const p = this.pl[i], undo = { r: p.r, c: p.c };
      p.r = a.r; p.c = a.c;
      return () => { p.r = undo.r; p.c = undo.c; };
    }
    const k = key(a.o, a.r, a.c);
    this.ws.add(k); this.wl[i]--;
    return () => { this.ws.delete(k); this.wl[i]++; };
  }

  negamax(side, depth, alpha, beta) {
    if (performance.now() > this.deadline) throw new Error('timeout');
    if (depth === 0) return this.evaluate(side);
    let best = -Infinity;
    for (const { a } of this.candidates(side, this.level.topK)) {
      const undo = this.play(side, a);
      const score = atGoal(this.pl[side]) ? WIN + depth : -this.negamax(1 - side, depth - 1, -beta, -alpha);
      undo();
      if (score > best) best = score;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best === -Infinity ? this.evaluate(side) : best;
  }

  // Racine à deux joueurs : approfondissement progressif dans le temps imparti.
  rootTwo(me) {
    const lvl = this.level, roots = this.candidates(me, lvl.topK + 4);
    const start = performance.now();
    this.deadline = start + (lvl.budget || 4000);
    let scored = roots.map((x) => ({ a: x.a, s: x.quick }));
    for (let depth = 1; depth <= lvl.depth; depth++) {
      try {
        const next = [];
        let alpha = -Infinity;
        for (const { a } of scored) {
          const undo = this.play(me, a);
          const s = atGoal(this.pl[me]) ? WIN + depth : -this.negamax(1 - me, depth - 1, -Infinity, -alpha + 0.0001);
          undo();
          next.push({ a, s });
          if (s > alpha) alpha = s;
        }
        scored = next.sort((x, y) => y.s - x.s);
      } catch (e) {
        if (e.message !== 'timeout') throw e;
        break;
      }
    }
    return scored;
  }

  // À plus de deux joueurs : un coup d'avance, on se rapproche et on freine le plus dangereux.
  rootMany(me) {
    const n = this.pl.length;
    return this.candidates(me, this.level.topK || 8).map(({ a }) => {
      const undo = this.play(me, a);
      const d = this.pl.map((_, j) => this.dist(j));
      undo();
      if (d[me] === 0) return { a, s: WIN };
      let threat = Infinity;
      for (let j = 0; j < n; j++) if (j !== me) threat = Math.min(threat, d[j]);
      return { a, s: threat * 10 - d[me] * 10 + this.wl[me] * 1.5 - (a.type === 'wall' ? 1.5 : 0) };
    }).sort((x, y) => y.s - x.s);
  }
}

// Juge un coup joué (parties à deux) en le comparant aux meilleurs coups possibles.
// Renvoie '★' (excellent), '!!' (très bon), '!' (bon), '?!' (moyen), '?' (nul), '??' (très nul) ou null (coup correct).
const same = (a, b) => a.type === b.type && a.r === b.r && a.c === b.c && (a.type === 'move' || a.o === b.o);
export const grade = (...a) => gradeFull(...a).grade;
// Note chaque coup candidat de « seat » (pour fabriquer les énigmes).
export function scoreRoots(state, seat, { depth = 4, budget = 1500 } = {}) {
  const S = new Search(state, { topK: 12 });
  const roots = S.candidates(seat, 18).map((x) => x.a);
  S.deadline = performance.now() + budget;
  let scores = null;
  for (let d = 1; d <= depth; d++) {
    try {
      scores = roots.map((a) => {
        const undo = S.play(seat, a);
        const v = atGoal(S.pl[seat]) ? WIN + d : -S.negamax(1 - seat, d - 1, -Infinity, Infinity);
        undo();
        return v;
      });
    } catch (e) {
      if (e.message !== 'timeout') throw e;
      break;
    }
  }
  return scores ? roots.map((a, i) => ({ a, v: scores[i] })).sort((x, y) => y.v - x.v) : [];
}
// Même chose, avec en plus le meilleur coup trouvé (pour la revue de partie).
export function gradeFull(state, action, seat, { depth = 3, budget = 450 } = {}) {
  const out = (grade, best = null) => ({ grade, best });
  if (state.players.length !== 2 || state.winner !== null) return out(null);
  const S = new Search(state, { topK: 10 });
  const roots = S.candidates(seat, 14).map((x) => x.a);
  if (!roots.some((a) => same(a, action))) roots.push({ ...action });
  S.deadline = performance.now() + budget;
  let scores = null;
  for (let d = 1; d <= depth; d++) {
    try {
      scores = roots.map((a) => {
        const undo = S.play(seat, a);
        const s = atGoal(S.pl[seat]) ? WIN + d : -S.negamax(1 - seat, d - 1, -Infinity, Infinity);
        undo();
        return s;
      });
    } catch (e) {
      if (e.message !== 'timeout') throw e;
      break;
    }
  }
  if (!scores) return out(null);
  const k = roots.findIndex((a) => same(a, action));
  const played = scores[k], sorted = [...scores].sort((x, y) => y - x), best = sorted[0];
  const top = roots[scores.indexOf(best)];
  const bestAction = top && !same(top, action) && best - played > 1 ? { type: top.type, r: top.r, c: top.c, ...(top.o ? { o: top.o } : {}) } : null;
  if (played >= WIN / 2) return out(null); // il arrive : rien à commenter
  if (best >= WIN / 2 || (played <= -WIN / 2 && best > -WIN / 2)) return out('??', bestAction); // victoire ratée ou défaite offerte
  const loss = best - played;
  if (loss >= 40) return out('??', bestAction);
  if (loss >= 15) return out('?', bestAction);
  if (loss >= 7) return out('?!', bestAction);
  if (loss > 1) return out(null, bestAction);
  // Le meilleur coup : on regarde de combien il dépasse le simple pas en avant et le 2e meilleur.
  const bestStep = Math.max(...scores.filter((_, i) => roots[i].type === 'move'));
  // Un mur se juge sur ce qu'il rapporte de plus qu'avancer ; un pas, sur l'écart avec le 2e meilleur coup.
  const v = action.type === 'wall' ? played - bestStep : (played - (sorted[1] ?? -Infinity) - 20) / 2;
  if (v >= 28) return out('★');
  if (v >= 15) return out('!!');
  if (v >= 6) return out('!');
  return out(null);
}

// Choisit le coup du bot assis à la place « seat ».
export function think(state, seat, elo) {
  const lvl = botByElo(elo);
  const S = new Search(state, lvl);
  const moves = movesWith(S.size, S.ws, S.pl, seat);

  // Novice : avance souvent au hasard, pose parfois un mur n'importe où sur le chemin adverse.
  if (lvl.depth === 0) {
    for (const m of moves) {
      const p = S.pl[seat];
      if (atGoal(p, m.r, m.c)) return { type: 'move', r: m.r, c: m.c };
    }
    if (S.wl[seat] > 0 && Math.random() < lvl.wallChance) {
      const opp = state.players.map((_, j) => j).filter((j) => j !== seat);
      const walls = wallsAcross(S.size, S.ws, S.pl[opp[Math.floor(Math.random() * opp.length)]]).filter((w) => {
        const k = key(w.o, w.r, w.c);
        S.ws.add(k);
        const ok = S.pl.every((_, j) => S.dist(j) >= 0);
        S.ws.delete(k);
        return ok;
      });
      if (walls.length) { const w = walls[Math.floor(Math.random() * walls.length)]; return { type: 'wall', ...w }; }
    }
    if (Math.random() < lvl.random) { const m = moves[Math.floor(Math.random() * moves.length)]; return { type: 'move', r: m.r, c: m.c }; }
    const best = S.candidates(seat, 0).find((x) => x.a.type === 'move');
    return best.a;
  }

  const scored = state.players.length === 2 ? S.rootTwo(seat) : S.rootMany(seat);
  // Un peu de hasard selon le niveau : les bots faibles ne voient pas toujours le meilleur coup.
  const noisy = scored.map((x) => ({ a: x.a, s: x.s + (lvl.noise ? (Math.random() - 0.5) * 2 * lvl.noise : 0) }));
  noisy.sort((x, y) => y.s - x.s);
  return noisy[0]?.a || { type: 'move', r: moves[0].r, c: moves[0].c };
}
