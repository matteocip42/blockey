// Fait réfléchir les bots hors de la page, pour que l'écran ne se fige jamais.
import { think, gradeFull } from './bot.js';

self.onmessage = (e) => {
  if (e.data.kind === 'grade') {
    const { id, state, action, seat } = e.data;
    let g = { grade: null, best: null };
    try { g = gradeFull(state, action, seat); } catch { /* pas de note */ }
    self.postMessage({ id, grade: g.grade, best: g.best });
    return;
  }
  const { id, state, seat, elo } = e.data;
  let action = null;
  try { action = think(state, seat, elo); } catch (err) { /* la page jouera un coup de secours */ }
  self.postMessage({ id, action });
};
