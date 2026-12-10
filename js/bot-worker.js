// Fait réfléchir les bots hors de la page, pour que l'écran ne se fige jamais.
import { think } from './bot.js';

self.onmessage = (e) => {
  const { id, state, seat, elo } = e.data;
  let action = null;
  try { action = think(state, seat, elo); } catch (err) { /* la page jouera un coup de secours */ }
  self.postMessage({ id, action });
};
