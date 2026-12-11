// Générateur d'énigmes « Trouve le coup » (à lancer dans la console du jeu, pas utilisé par le site).
// Une énigme : une position où un coup est nettement meilleur que tous les autres, et où avancer tout droit est une erreur.
import { newGame, apply, legalMoves, distance, wallSet } from './js/engine.js';
import { think, scoreRoots } from './js/bot.js';

const WIN = 10000;
const walkStep = (s, seat) => {
  const ws = wallSet(s);
  let best = null, bd = Infinity;
  for (const m of legalMoves(s, seat)) {
    const d = distance(s.size, ws, { ...s.players[seat], r: m.r, c: m.c });
    if (d < bd) { bd = d; best = m; }
  }
  return best;
};
// Position vue depuis le joueur qui cherche : toujours en bas (place 0).
function pack(s, acts) {
  const T = s.turn, flip = T === 1;
  const fr = (r) => (flip ? 8 - r : r), fw = (r) => (flip ? 7 - r : r);
  const me = s.players[T], op = s.players[1 - T];
  const fa = (a) => (a.type === 'wall' ? [fw(a.r), a.c, a.o] : [fr(a.r), a.c]);
  return { p: [[fr(me.r), me.c, me.walls], [fr(op.r), op.c, op.walls]], w: s.walls.map((w) => [fw(w.r), w.c, w.o]), ok: acts.map(fa) };
}
export const stat = { games: 0, cand: 0 };
export async function generate({ want = 40, log = console.log } = {}) {
  const out = [], seen = new Set();
  while (out.length < want) {
    let s = newGame({ mode: 'classic', names: ['A', 'B'] });
    stat.games++;
    const elos = [[1200, 1600], [1600, 1200], [1600, 1600], [800, 1600], [1200, 1200]][Math.floor(Math.random() * 5)];
    while (s.winner === null && s.ply < 70) {
      if (s.ply >= 10 && s.players[s.turn].walls > 0 && Math.random() < 0.5) {
        stat.cand++;
        const sc = scoreRoots(s, s.turn);
        const walk = walkStep(s, s.turn);
        if (sc.length > 2 && walk) {
          const b = sc[0].v, second = sc.find((x) => x.v < b - 1);
          const wv = sc.find((x) => x.a.type === 'move' && x.a.r === walk.r && x.a.c === walk.c)?.v ?? -Infinity;
          const good = sc.filter((x) => x.v >= b - 1);
          if (b < WIN / 2 && b > -WIN / 2 && good.length <= 2 && second && second.v <= b - 15 && wv <= b - 15) {
            const pz = pack(s, good.map((x) => x.a));
            const k = JSON.stringify(pz.p) + JSON.stringify(pz.w);
            if (!seen.has(k)) {
              seen.add(k);
              out.push({ ...pz, gap: Math.round(b - second.v) });
              log(`énigme ${out.length} (écart ${Math.round(b - second.v)})`);
            }
          }
        }
      }
      s = apply(s, think(s, s.turn, elos[s.turn]), s.turn);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  return out;
}
