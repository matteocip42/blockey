import { MODES, COLORS, newGame, apply, legalMoves, wallProblem, distances } from './engine.js';
import { PUZZLES } from './puzzles.js';
import * as friends from './friends.js';
import { Board, paintPawn, setSkin, GOLD } from './board.js';
import { timeOut } from './engine.js';
import { Host, Guest } from './net.js';
import { BOTS, botByElo } from './bot.js';
import * as ranked from './ranked.js';
import { fx, soundOn, setSound } from './fx.js';
import * as prog from './progress.js';
import * as cloud from './cloud.js';

// Hauteur réellement visible de l'écran : sur certains téléphones, 100vh déborde sous la barre du navigateur.
function fitHeight() {
  const h = window.visualViewport?.height || window.innerHeight;
  document.documentElement.style.setProperty('--app-h', `${Math.round(h)}px`);
}
fitHeight();
window.addEventListener('resize', fitHeight);
window.visualViewport?.addEventListener('resize', fitHeight);
window.addEventListener('orientationchange', () => setTimeout(fitHeight, 300));

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem('blockey.' + k)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem('blockey.' + k, JSON.stringify(v)); } catch { /* privé */ } },
};

// ---------- État de l'application ----------
const app = {
  state: null,      // état de la partie (moteur)
  history: [],      // pour « annuler » en local
  online: null,     // { role: 'host'|'guest', net, seat }
  localMode: store.get('localMode', 'classic'),
  localBots: store.get('localBots', []), // Elo du bot de chaque place, ou null pour un humain
  bots: [],                               // bots de la partie en cours
  onlineMode: 'classic',
  context: null,    // null | { type: 'campaign', i } | { type: 'daily', key }
  actions: 0,       // coups joués par l'humain (parties contre les bots)
  lastPly: null,    // pour jouer le bon son à chaque nouveau coup
  prevPos: null,
  resultShown: false,
};

// ---------- Style choisi dans l'Atelier ----------
function applyLook() {
  const l = prog.look();
  const w = prog.WOODS.find((x) => x.id === l.board), mw = prog.WALL_WOODS.find((x) => x.id === l.walls);
  setSkin({ board: w.board, cell: w.cell, grain: w.grain, tex: w.tex, tint: w.tint, walls: mw.wood, finish: l.finish });
  document.documentElement.dataset.theme = w.id;
}
applyLook();

// Donne ta couleur à ton pion ; celui qui l'avait prend la tienne.
function colorize(state, seat) {
  const { color: mine, shape } = prog.look();
  if (!state.players[seat]) return state;
  const players = state.players.map((p) => ({ ...p }));
  if (mine && players[seat].color !== mine) {
    const other = players.findIndex((p, i) => i !== seat && p.color === mine);
    if (other >= 0) players[other].color = players[seat].color;
    players[seat].color = mine;
  }
  players[seat].shape = shape;
  return { ...state, players };
}
// L'état tel qu'on l'affiche : ta couleur quand tu es le seul humain sur ce téléphone.
function view(s) { return app.online || humans().length === 1 ? colorize(s, viewSeat()) : s; }

// ---------- Navigation ----------
function show(id, push = true) {
  $$('[data-screen]').forEach((s) => { s.hidden = s.id !== id; });
  const scr = $('#' + id);
  scr.classList.remove('is-entering'); void scr.offsetWidth; scr.classList.add('is-entering');
  if (push) history.pushState({ screen: id }, '', location.pathname + location.search);
  window.scrollTo(0, 0);
  if (id === 'home') renderHome();
  if (id === 'campaign') renderCampaign();
  if (id === 'atelier') renderAtelier();
}
window.addEventListener('popstate', (e) => {
  const target = e.state?.screen || 'home';
  if (!$('#game').hidden && app.state && app.state.winner === null) {
    history.pushState({ screen: 'game' }, '', location.href);
    askQuit();
    return;
  }
  if (target !== 'game' && target !== 'online') leaveOnline();
  if (target !== 'ranked' && rk.cancel) stopSearch();
  show(target === 'game' && !app.state ? 'home' : target, false);
  // Retour de la revue : on retrouve l'écran de fin.
  if (target === 'game' && app.state && app.state.winner !== null && !$('#result').open) $('#result').showModal();
});
history.replaceState({ screen: 'home' }, '', location.href);

$$('[data-go]').forEach((b) => b.addEventListener('click', () => {
  const to = b.dataset.go;
  if (to === 'bot') {
    // Raccourci : moi contre un bot, au niveau choisi la dernière fois.
    if (MODES[app.localMode].players !== 2) { app.localMode = 'classic'; store.set('localMode', 'classic'); }
    if (!app.localBots.slice(0, 2).some(Boolean)) app.localBots = [null, 1200];
    store.set('localBots', app.localBots);
  }
  if (to === 'local' || to === 'bot') { renderLocalSetup(); show('local'); return; }
  if (to === 'ranked') { openRanked(); return; }
  if (to === 'campaign' || to === 'atelier') { show(to); return; }
  if (to === 'online') { resetOnline(); renderFriends(); }
  show(to);
}));
$$('[data-back]').forEach((b) => b.addEventListener('click', () => history.back()));
$$('[data-open]').forEach((b) => b.addEventListener('click', () => $('#' + b.dataset.open).showModal()));
$$('dialog').forEach((d) => {
  d.addEventListener('click', (e) => { if (e.target === d && d.id !== 'result') d.close(); });
  d.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => d.close()));
});

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('is-on'), 2600);
}

// ---------- Mini plateaux pour illustrer les modes ----------
function modePreview(id) {
  const g = newGame({ mode: id, size: 9 });
  const s = 9, u = 10, pad = 6, W = s * u + pad * 2;
  let out = `<svg viewBox="${pad} ${pad} ${s * u} ${s * u}" aria-hidden="true">`;
  for (let r = 0; r < s; r++) for (let c = 0; c < s; c++) {
    out += `<rect x="${pad + c * u + 1}" y="${pad + r * u + 1}" width="${u - 2}" height="${u - 2}" rx="1.4" fill="#cf9f62"/>`;
  }
  const goals = new Map();
  for (const p of g.players) {
    const k = JSON.stringify(p.goal);
    if (!goals.has(k)) goals.set(k, { goal: p.goal, colors: [] });
    goals.get(k).colors.push(p.color);
  }
  for (const { goal, colors } of goals.values()) {
    if (goal.type === 'row') {
      const fill = colors.length > 1 ? GOLD : colors[0];
      for (let c = 0; c < s; c++) out += `<rect x="${pad + c * u + 1}" y="${pad + goal.row * u + 1}" width="${u - 2}" height="${u - 2}" rx="1.4" fill="${fill}" opacity=".8" style="mix-blend-mode:color"/>`;
    } else {
      out += `<rect x="${pad + goal.c * u + 1}" y="${pad + goal.r * u + 1}" width="${u - 2}" height="${u - 2}" rx="1.2" fill="#5b3a20"/><circle cx="${pad + goal.c * u + u / 2}" cy="${pad + goal.r * u + u / 2}" r="2.6" fill="none" stroke="#d4ad63" stroke-width="1"/>`;
    }
  }
  for (const p of g.players) out += `<circle cx="${pad + p.c * u + u / 2}" cy="${pad + p.r * u + u / 2}" r="3.4" fill="${p.color}" stroke="rgba(30,14,4,.6)" stroke-width=".8"/>`;
  return out + '</svg>';
}

function renderModes(container, selected, onPick, { disabled = false } = {}) {
  container.innerHTML = Object.values(MODES).map((m) => `
    <button class="mode" role="radio" aria-checked="${m.id === selected}" data-mode="${m.id}" ${disabled ? 'disabled' : ''}>
      ${modePreview(m.id)}
      <strong>${m.name}</strong>
      <small>${m.short} · ${m.players} joueurs</small>
    </button>`).join('');
  container.querySelectorAll('.mode').forEach((b) => b.addEventListener('click', () => onPick(b.dataset.mode)));
}

$('#rules-modes').innerHTML = Object.values(MODES).map((m) => `<li><strong>${m.name}</strong> (${m.players} joueurs, ${m.walls} murs chacun) : ${m.desc}</li>`).join('');

// ---------- Plateau de l'accueil : une partie en cours ----------
let homeDemo, homeBoard;
{
  const demo = newGame({ mode: 'classic', names: ['A', 'B'] });
  Object.assign(demo.players[0], { r: 5, c: 3, walls: 7 });
  Object.assign(demo.players[1], { r: 2, c: 5, walls: 8 });
  demo.walls = [
    { r: 3, c: 4, o: 'h', p: 0 }, { r: 1, c: 2, o: 'v', p: 0 }, { r: 4, c: 1, o: 'h', p: 0 },
    { r: 4, c: 5, o: 'v', p: 1 }, { r: 5, c: 2, o: 'h', p: 1 },
  ];
  homeDemo = demo;
  homeBoard = new Board($('#home-board'));
  homeBoard.render(colorize(demo, 0));
}

// ---------- Options de partie : murs et pendule ----------
const WALL_OPTS = [
  { id: 5, label: '5' }, { id: 10, label: '10' }, { id: 15, label: '15' }, { id: 20, label: '20' }, { id: 'inf', label: '∞', sub: 'illimités' },
];
const CLOCKS = [
  { id: 'none', label: 'Sans', sub: 'temps libre' },
  { id: '1+0', base: 60, inc: 0, label: '1 min', sub: 'bullet' },
  { id: '3+0', base: 180, inc: 0, label: '3 min', sub: 'blitz' },
  { id: '5+0', base: 300, inc: 0, label: '5 min', sub: 'blitz' },
  { id: '1+1', base: 60, inc: 1, label: '1 + 1', sub: 'bullet' },
  { id: '3+2', base: 180, inc: 2, label: '3 + 2', sub: 'blitz' },
  { id: '5+3', base: 300, inc: 3, label: '5 + 3', sub: 'blitz' },
  { id: '10+5', base: 600, inc: 5, label: '10 + 5', sub: 'rapide' },
];
app.opts = { walls: 'std', clock: 'none', ...store.get('gameOpts', {}) };
// Paramètres à passer à newGame pour ces options.
function rulesFrom(opts) {
  const c = CLOCKS.find((x) => x.id === opts.clock);
  return { walls: opts.walls === 'std' ? undefined : opts.walls, clock: c?.base ? { base: c.base, inc: c.inc } : null };
}
// Mêmes règles qu'une partie existante (pour la revanche).
function rulesOf(s) {
  return { walls: s.rules?.infinite ? 'inf' : s.rules?.walls, clock: s.clock ? { base: s.clock.base, inc: s.clock.inc } : null };
}
function renderOpts(pre, mode, opts, onPick) {
  // Tant qu'on n'a rien choisi, c'est le nombre de murs habituel du mode (10, ou 5 à quatre).
  const walls = opts.walls === 'std' ? MODES[mode].walls : opts.walls;
  const btn = (group, o, sel) => `<button role="radio" aria-checked="${sel}" data-group="${group}" data-id="${o.id}" ${onPick ? '' : 'disabled'}>
    ${esc(o.label)}<small>${esc(o.sub || 'murs')}</small></button>`;
  $(`#${pre}-walls`).innerHTML = WALL_OPTS.map((o) => btn('walls', o, String(o.id) === String(walls))).join('');
  $(`#${pre}-clock`).innerHTML = CLOCKS.map((o) => btn('clock', o, o.id === opts.clock)).join('');
  const c = CLOCKS.find((x) => x.id === opts.clock);
  $(`#${pre}-clock-hint`).textContent = !c?.base ? 'Pas de pendule : chacun prend son temps'
    : `${c.base / 60} min chacun${c.inc ? `, et ${c.inc} s ajoutée${c.inc > 1 ? 's' : ''} après chaque coup` : ''}. Si ta pendule tombe à zéro, tu perds`;
  if (!onPick) return;
  $$(`#${pre}-walls button, #${pre}-clock button`).forEach((b) => b.addEventListener('click', () => {
    const v = b.dataset.id;
    onPick({ ...opts, [b.dataset.group]: b.dataset.group === 'walls' && /^\d+$/.test(v) ? Number(v) : v });
  }));
}
function pickOpts(next) { app.opts = next; store.set('gameOpts', next); }

// ---------- Pendule (parties sur ce téléphone, contre les bots, et chez l'hôte entre amis) ----------
const isGuest = () => app.online?.role === 'guest';
// Temps restant d'un joueur à cet instant, en millisecondes.
function clockLeft(s, i) {
  const left = s.clock.left[i];
  return s.winner === null && s.turn === i ? left - (performance.now() - app.turnStart) : left;
}
// Quand un coup vient d'être joué, on le décompte de la pendule de son auteur et on ajoute l'incrément.
function settleClock() {
  const s = app.state;
  if (!s?.clock || s.ply === app.clockPly) return;
  const now = performance.now();
  if (!isGuest() && app.clockPly !== null && s.last) {
    const by = s.last.by;
    s.clock.left[by] = Math.max(0, s.clock.left[by] - (now - app.turnStart)) + (s.winner === null ? s.clock.inc * 1000 : 0);
  }
  app.clockPly = s.ply;
  app.turnStart = now;
}
setInterval(() => {
  const s = app.state;
  if (!s?.clock || app.online?.role === 'ranked' || $('#game').hidden) return;
  $$('.chip-clock').forEach((el) => {
    const i = +el.dataset.seat, ms = clockLeft(s, i);
    el.textContent = fmtClock(ms);
    el.classList.toggle('is-low', ms < 10000 && s.winner === null);
    el.classList.toggle('is-running', s.winner === null && s.turn === i);
  });
  if (s.winner === null && !isGuest() && clockLeft(s, s.turn) <= 0) {
    s.clock.left[s.turn] = 0;
    botJob++;
    app.state = timeOut(s, s.turn);
    if (app.online?.role === 'host') app.online.net.broadcast({ t: 'state', state: app.state });
    setTool(null, true);
    render();
  }
}, 200);

// ---------- Partie locale ----------
function renderLocalSetup() {
  renderOpts('local', app.localMode, app.opts, (o) => { pickOpts(o); renderLocalSetup(); });
  renderModes($('#local-modes'), app.localMode, (id) => { app.localMode = id; store.set('localMode', id); renderLocalSetup(); });
  const n = MODES[app.localMode].players;
  const names = store.get('localNames', []);
  $('#local-names').innerHTML = Array.from({ length: n }, (_, i) => {
    const elo = app.localBots[i] || null;
    return `
    <div class="name-row">
      <span class="swatch" style="--pc:${COLORS[i]}"></span>
      <input data-i="${i}" maxlength="16" aria-label="Nom du joueur ${i + 1}" placeholder="Joueur ${i + 1}"
        value="${esc(elo ? botName(elo) : names[i] || '')}" ${elo ? 'disabled' : ''}>
      <div class="select">
        <select data-i="${i}" aria-label="Qui joue la place ${i + 1}">
          <option value="">Humain</option>
          ${BOTS.map((b) => `<option value="${b.elo}" ${b.elo === elo ? 'selected' : ''}>Bot ${b.elo}</option>`).join('')}
        </select>
      </div>
    </div>`;
  }).join('');
  document.querySelectorAll('#local-names select').forEach((sel) => sel.addEventListener('change', () => {
    // Garde les noms déjà tapés avant de redessiner.
    const saved = store.get('localNames', []);
    document.querySelectorAll('#local-names input:not(:disabled)').forEach((inp) => { saved[+inp.dataset.i] = inp.value.trim(); });
    store.set('localNames', saved);
    app.localBots[+sel.dataset.i] = sel.value ? Number(sel.value) : null;
    store.set('localBots', app.localBots);
    renderLocalSetup();
  }));
}

function botName(elo) { return `${botByElo(elo).name} ${elo}`; }

$('#local-start').addEventListener('click', () => {
  const n = MODES[app.localMode].players;
  const bots = Array.from({ length: n }, (_, i) => app.localBots[i] || null);
  const names = [...document.querySelectorAll('#local-names input')].map((inp) => inp.value.trim());
  const saved = store.get('localNames', []);
  names.forEach((v, i) => { if (!bots[i]) saved[i] = v; });
  store.set('localNames', saved);
  app.online = null;
  app.bots = bots;
  startGame(newGame({ mode: app.localMode, names: names.map((v, i) => (bots[i] ? botName(bots[i]) : v || `Joueur ${i + 1}`)), ...rulesFrom(app.opts) }));
});

// ---------- Bots ----------
let worker = null, botJob = 0;
function botWorker() {
  if (worker !== null) return worker;
  try { worker = new Worker(new URL('./bot-worker.js', import.meta.url), { type: 'module' }); }
  catch { worker = false; }
  return worker;
}
// ---------- Qualité des coups (!!, !, ?!, ?, ??) ----------
let gradeWorker = null, gradeJob = 0;
const GRADE_NAMES = { '★': 'Coup parfait', '!!': 'Coup brillant', '!': 'Bon coup', '?!': 'Coup moyen', '?': 'Erreur', '??': 'Gaffe' };
// Bilan de fin de partie : les 6 catégories, dans l'ordre.
const REVIEW = [['★', 'Excellent'], ['!!', 'Très bon'], ['!', 'Bon'], ['?!', 'Moyen'], ['?', 'Nul'], ['??', 'Très nul']];
// Précision : un coup correct ou meilleur vaut 100, un moyen 60, un nul 25, un très nul 0.
const ACCURACY = { '?!': 60, '?': 25, '??': 0 };
const gradeJobs = {};
function gradeMove(prev, s) {
  if (!s.last) return;
  const by = s.last.by;
  board.setBadge(by, null);
  if (!prev || prev.ply !== s.ply - 1 || s.players.length !== 2) return;
  const job = ++gradeJob, ply = s.ply, last = s.last, game = app.gameId;
  gradeJobs[by] = job;
  const action = last.type === 'wall' ? { type: 'wall', r: last.r, c: last.c, o: last.o } : { type: 'move', r: last.r, c: last.c };
  const show = (g) => {
    // Chaque coup jugé compte pour le bilan de fin de partie (même un coup simplement correct).
    if (game === app.gameId) {
      app.moves[ply] = { prev, next: s, action, by, g: g || 'ok', best: show.best || null };
      if ($('#result').open) renderReview();
    }
    // Pastille : toujours valable si ce joueur n'a pas rejoué depuis (et que c'est la même partie).
    if (gradeJobs[by] !== job || !g || !app.state || app.state.ply < ply || app.state.ply > ply + 1) return;
    board.setBadge(by, action, g);
    // Tes coups brillants ou tes gaffes ont droit à un son et à un mot.
    const mine = app.online ? by === app.online.seat : !isBot(by);
    if ((g === '★' || g === '!!') && mine) { fx.star(); toast(GRADE_NAMES[g] + ' !'); botEmote('😮', 0.6); }
    else if (g === '??' && mine) toast(GRADE_NAMES[g]);
  };
  if (gradeWorker === null) {
    try { gradeWorker = new Worker(new URL('./bot-worker.js', import.meta.url), { type: 'module' }); }
    catch { gradeWorker = false; }
    if (gradeWorker) gradeWorker.onmessage = (e) => gradeWorker.cb?.(e.data);
  }
  if (gradeWorker) {
    gradeWorker.cbs ||= new Map();
    gradeWorker.cbs.set(job, show);
    gradeWorker.cb = (d) => { const f = gradeWorker.cbs.get(d.id); gradeWorker.cbs.delete(d.id); if (f) { f.best = d.best; f(d.grade); } };
    gradeWorker.postMessage({ kind: 'grade', id: job, state: prev, action, seat: by });
  } else {
    import('./bot.js').then(({ gradeFull }) => setTimeout(() => { const r = gradeFull(prev, action, by); show.best = r.best; show(r.grade); }, 30));
  }
}

// Tableau du bilan dans l'écran de fin : une colonne par joueur (toi à gauche quand tu joues seul).
// Coups jugés de la partie en cours, dans l'ordre (un retour en arrière efface les coups annulés).
function gradedMoves() {
  const s = app.state;
  return Object.entries(app.moves || {}).filter(([ply]) => s && +ply <= s.ply).sort((a, b) => a[0] - b[0]).map(([ply, m]) => ({ ply: +ply, ...m }));
}
function renderReview() {
  app.grades = gradedMoves();
  const s = app.state, box = $('#result-review');
  $('#result-replay').hidden = !s || s.players.length !== 2 || !app.grades.length;
  box.hidden = !s || s.players.length !== 2 || !app.grades.length;
  if (box.hidden) return;
  const duel = app.online || humans().length === 1;
  const a = duel ? viewSeat() : 0, b = 1 - a, v = view(s);
  const count = (seat, g) => app.grades.filter((x) => x.by === seat && x.g === g).length;
  const acc = (seat) => {
    const mine = app.grades.filter((x) => x.by === seat);
    return mine.length ? Math.round(mine.reduce((t, x) => t + (ACCURACY[x.g] ?? 100), 0) / mine.length) : null;
  };
  // Nom court pour tenir dans la colonne : « Apprenti 800 » devient « Apprenti ».
  const name = (seat) => (duel && seat === a ? 'Toi' : isBot(seat) ? v.players[seat].name.split(' ')[0] : v.players[seat].name);
  const accA = acc(a), accB = acc(b);
  $('#result-review').innerHTML = `
    <div class="rv-row rv-head"><span>Bilan des coups</span><span style="--pc:${v.players[a].color}">${esc(name(a))}</span><span style="--pc:${v.players[b].color}">${esc(name(b))}</span></div>
    ${REVIEW.map(([g, label]) => `<div class="rv-row"><span><i class="rv-badge rv-${g === '★' ? 'perfect' : g.includes('?') ? (g === '?!' ? 'meh' : 'bad') : 'good'}">${g}</i>${label}</span><b>${count(a, g)}</b><b>${count(b, g)}</b></div>`).join('')}
    <div class="rv-row rv-acc"><span>Précision</span><b>${accA ?? '–'}${accA === null ? '' : ' %'}</b><b>${accB ?? '–'}${accB === null ? '' : ' %'}</b></div>`;
}

function isBot(i) { return !app.online && !!app.bots[i]; }
function humans() { return app.state ? app.state.players.map((_, i) => i).filter((i) => !isBot(i)) : []; }

function maybeBotTurn() {
  const s = app.state;
  if (!s || s.winner !== null || !isBot(s.turn)) return;
  const job = ++botJob, seat = s.turn, ply = s.ply, started = performance.now();
  const done = (action) => {
    if (job !== botJob || !app.state || app.state.ply !== ply) return; // partie quittée ou rejouée entre-temps
    const wait = Math.max(0, 550 - (performance.now() - started)); // un petit temps de réflexion visible
    setTimeout(() => {
      if (job !== botJob || !app.state || app.state.ply !== ply) return;
      let next;
      try { next = apply(app.state, action, seat); }
      catch { const m = legalMoves(app.state)[0]; next = apply(app.state, { type: 'move', r: m.r, c: m.c }, seat); }
      app.state = next;
      render();
    }, wait);
  };
  const w = botWorker();
  if (w) {
    w.onmessage = (e) => { if (e.data.id === job) done(e.data.action); };
    w.postMessage({ id: job, state: s, seat, elo: app.bots[seat] });
  } else {
    import('./bot.js').then(({ think }) => setTimeout(() => done(think(s, seat, app.bots[seat])), 30));
  }
}

// ---------- Plateau ----------
const board = new Board($('#board'), {
  onMove: (cell) => play({ type: 'move', ...cell }),
  onWall: (w, dryRun) => {
    if (dryRun) return wallProblem(app.state, w);
    play({ type: 'wall', ...w });
    return null;
  },
  onHint: (ghost) => renderStatus(ghost),
});

function mySeat() { return app.online ? app.online.seat : app.state.turn; }
function canAct() { return app.state && app.state.winner === null && (!app.online || app.online.seat === app.state.turn) && !app.waiting && !isBot(app.state.turn); }
// La place vue en bas de l'écran : la mienne en ligne, sinon le seul humain face aux bots.
function viewSeat() {
  if (app.online) return app.online.seat;
  const h = humans();
  return h.length === 1 ? h[0] : 0;
}

function rotationFor(seat) {
  const p = app.state.players[seat], m = app.state.size - 1;
  if (p.start.r === 0) return 180;
  if (p.start.c === 0) return 270;
  if (p.start.c === m && p.start.r !== m) return 90;
  return 0;
}

function startGame(state, context = null) {
  app.context = context;
  app.actions = 0;
  app.resultShown = false;
  app.lastPly = state.ply;
  app.clockPly = state.ply;
  app.gradePly = state.ply;
  app.gradePrev = state;
  app.gameId = (app.gameId || 0) + 1;
  app.moves = {};
  board.clearBadges();
  app.turnStart = performance.now();
  app.prevPos = state.players.map((p) => [p.r, p.c]);
  app.state = state;
  app.history = [];
  app.waiting = false;
  $('#result').open && $('#result').close();
  botJob++;
  if (app.online) app.bots = [];
  board.setRotation(app.online || humans().length === 1 ? rotationFor(viewSeat()) : 0);
  setTool(null);
  $('#game-title').textContent = MODES[state.mode].name;
  $('#emote-btn').hidden = !canEmote();
  $('#emote-menu').hidden = true;
  if ($('#game').hidden) show('game');
  render();
}

function play(action) {
  if (!canAct()) return;
  if (app.online?.role === 'ranked') {
    try { apply(app.state, action); } catch (err) { toast(err.message); return; }
    app.waiting = true;
    setTool(null, true);
    render();
    app.online.game.play(action).catch((err) => {
      app.waiting = false;
      toast(err.message);
      app.online?.game.refresh();
      render();
    });
    return;
  }
  if (app.online?.role === 'guest') {
    // L'invité envoie son coup à l'hôte, qui le valide et renvoie l'état.
    try { apply(app.state, action); } catch (err) { toast(err.message); return; }
    app.waiting = true;
    setTool(null, true);
    app.online.net.send({ t: 'action', action });
    render();
    return;
  }
  try {
    const next = apply(app.state, action);
    app.history.push(app.state);
    app.state = next;
    if (!app.online) app.actions++;
    settleClock();
  } catch (err) { fx.bad(); toast(err.message); return; }
  setTool(null, true);
  if (app.online?.role === 'host') app.online.net.broadcast({ t: 'state', state: app.state });
  render();
}

function playSounds(s) {
  if (app.lastPly === null || s.ply <= app.lastPly || !s.last) { app.lastPly = s.ply; return; }
  app.lastPly = s.ply;
  const by = s.last.by;
  if (s.last.type === 'wall') fx.wall();
  else {
    const was = app.prevPos?.[by] || [s.players[by].r, s.players[by].c];
    Math.abs(was[0] - s.last.r) + Math.abs(was[1] - s.last.c) > 1 ? fx.jump() : fx.move();
  }
  // Ton tour revient après le coup d'un autre (bot ou joueur en ligne).
  if (s.winner === null && canAct() && by !== s.turn && (app.online || isBot(by))) setTimeout(() => fx.turn(), 260);
}

function render() {
  const s = app.state;
  if (!s) return;
  settleClock();
  if (s.ply !== app.gradePly) { gradeMove(app.gradePrev, s); app.gradePly = s.ply; app.gradePrev = s; }
  playSounds(s);
  app.prevPos = s.players.map((p) => [p.r, p.c]);
  const interactive = canAct();
  board.render(view(s), { interactive, moves: interactive ? legalMoves(s) : [] });
  renderPlayers();
  renderStatus();
  const me = s.players[app.online ? app.online.seat : isBot(s.turn) ? viewSeat() : s.turn];
  const noWall = !interactive || me.walls === 0;
  $('#tool-h').disabled = noWall;
  $('#tool-v').disabled = noWall;
  if (noWall && board.tool) setTool(null, true);
  if (s.winner !== null) setTimeout(showResult, 650);
  else maybeBotTurn();
}

function renderPlayers() {
  const s = view(app.state);
  const dist = distances(s);
  const bottomSeat = viewSeat();
  const chip = (p, i) => {
    const total = s.rules?.walls ?? MODES[s.mode].walls;
    const left = s.rules?.infinite || total > 12 ? '' : Array.from({ length: total }, (_, k) => `<i class="${k < p.walls ? '' : 'used'}"></i>`).join('');
    const isTurn = s.winner === null ? s.turn === i : s.winner === i;
    const you = (app.online && i === app.online.seat) || (!app.online && humans().length === 1 && i === bottomSeat && app.bots.some(Boolean)) ? ' (toi)' : '';
    return `<div class="chip ${isTurn ? 'is-turn' : 'is-idle'}" data-seat="${i}" style="--pc:${p.color}">
      <span class="swatch"></span>
      <span class="chip-text">
        <span class="chip-name">${esc(p.name)}${p.name === 'Toi' ? '' : you}</span>
        <span class="chip-meta"><span>${wallsText(s, p)}</span><span>${dist[i]} case${dist[i] > 1 ? 's' : ''}</span></span>
      </span>
      ${app.online?.role === 'ranked' ? `<span class="chip-clock" data-seat="${i}">${fmtClock(app.online.game.clocks()[i])}</span>`
        : s.clock ? `<span class="chip-clock" data-seat="${i}">${fmtClock(clockLeft(app.state, i))}</span>` : ''}
      <span class="chip-walls" aria-hidden="true">${left}</span>
    </div>`;
  };
  const others = s.players.map((p, i) => [p, i]).filter(([, i]) => i !== bottomSeat);
  $('#players-top').innerHTML = others.map(([p, i]) => chip(p, i)).join('');
  $('#players-top').classList.toggle('compact', others.length > 1);
  $('#players-bottom').innerHTML = chip(s.players[bottomSeat], bottomSeat);
}

const wallsText = (s, p) => (s.rules?.infinite ? '∞ murs' : `${p.walls} mur${p.walls > 1 ? 's' : ''}`);

function renderStatus(ghost) {
  const s = app.state, el = $('#status');
  if (!s) return;
  el.classList.remove('is-bad');
  $('#confirm-wall').hidden = !(board.tool && ghost && !ghost.problem && board.lastType !== 'mouse');
  if (s.winner !== null) { el.innerHTML = `<strong>${esc(s.players[s.winner].name)}</strong> a gagné`; return; }
  const p = s.players[s.turn];
  if (app.online && app.online.seat !== s.turn) { el.innerHTML = `Au tour de <strong>${esc(p.name)}</strong>…`; return; }
  if (app.waiting) { el.textContent = 'Envoi du coup…'; return; }
  if (isBot(s.turn)) { el.innerHTML = `<strong>${esc(p.name)}</strong> réfléchit…`; return; }
  if (board.tool) {
    if (ghost?.problem) { el.classList.add('is-bad'); el.textContent = ghost.problem; return; }
    if (ghost) { el.textContent = board.lastType === 'mouse' ? 'Clique pour poser le mur' : 'Touche encore pour poser le mur'; return; }
    el.textContent = s.rules?.infinite ? 'Touche un couloir · murs illimités' : `Touche un couloir · ${p.walls} mur${p.walls > 1 ? 's' : ''} restant${p.walls > 1 ? 's' : ''}`;
    return;
  }
  el.innerHTML = app.online || humans().length === 1 ? '<strong>À toi de jouer</strong>' : `Au tour de <strong>${esc(p.name)}</strong>`;
}

// tool : null (avancer, toujours possible) | 'h' | 'v'
function setTool(tool, quiet) {
  board.setTool(tool);
  $('#tool-h').setAttribute('aria-pressed', tool === 'h');
  $('#tool-v').setAttribute('aria-pressed', tool === 'v');
  if (!quiet) renderStatus(board.ghost);
}
// Toucher le bouton déjà choisi le désélectionne.
const pickWall = (o) => setTool(board.tool === o ? null : o);
$('#tool-h').addEventListener('click', () => pickWall('h'));
$('#tool-v').addEventListener('click', () => pickWall('v'));
$('#confirm-wall').addEventListener('click', () => board.confirm());

document.addEventListener('keydown', (e) => {
  if ($('#game').hidden || e.target.matches('input') || document.querySelector('dialog[open]')) return;
  const k = e.key.toLowerCase();
  if (k === 'h' || k === 'v') { if (!$('#tool-' + k).disabled) pickWall(k); }
  else if (k === 'r' && board.tool) setTool(board.tool === 'h' ? 'v' : 'h');
  else if (k === 'escape') setTool(null);
  else if (board.tool && canAct()) {
    const d = { arrowup: [-1, 0], arrowdown: [1, 0], arrowleft: [0, -1], arrowright: [0, 1] }[k];
    if (d) { e.preventDefault(); board.lastType = 'keyboard'; board.nudgeGhost(...d); }
    else if (k === 'enter') board.confirm();
  }
});

// ---------- Fin de partie ----------
function showResult() {
  const s = app.state;
  if (!s || s.winner === null || $('#result').open || app.resultShown) return;
  app.resultShown = true;
  app.unlockBefore = prog.unlockedList();
  $('#result-unlock').hidden = true;
  const w = view(s).players[s.winner];
  const solo = !app.online && humans().length === 1 && app.bots.some(Boolean);
  renderReview();
  $('#result-stars').hidden = true;
  $('#result-xp').hidden = true;
  if (app.online?.role === 'ranked') { showRankedResult(); return; }
  const mine = (app.online || solo) && viewSeat() === s.winner;
  const duel = app.online || solo;
  paintPawn($('#result-pawn'), w.color, w.shape);
  $('#result-title').textContent = duel ? (mine ? 'Victoire' : 'Défaite') : `${w.name} gagne`;
  $('#result-sub').textContent = s.reason === 'time'
    ? (duel ? (mine ? 'Ton adversaire n’a plus de temps' : 'Ta pendule est tombée') : `${s.players[s.flagged].name} n’a plus de temps`)
    : duel && !mine
      ? `${w.name} est arrivé en premier, en ${Math.ceil(s.ply / s.players.length)} tours`
      : `Arrivée en ${Math.ceil(s.ply / s.players.length)} tours`;
  $('#rematch').textContent = app.online?.role === 'guest' ? 'Proposer une revanche' : 'Rejouer';
  (!duel || mine ? fx.win : fx.lose)();

  let gain = 12; // partie à plusieurs sur un téléphone
  const ctx = app.context;
  if (ctx?.type === 'campaign') {
    const L = prog.LEVELS[ctx.i];
    const me = s.players[viewSeat()];
    const got = prog.starsEarned(L, { won: mine, wallsLeft: me.walls, actions: app.actions });
    const fresh = prog.saveStars(L.id, got.filter(Boolean).length);
    gain = (mine ? 30 : 8) + fresh * 20;
    $('#result-sub').textContent = `Niveau ${ctx.i + 1} · ${L.name}`;
    showStars(got, prog.objectives(L));
    const next = ctx.i + 1 < prog.LEVELS.length && mine;
    $('#rematch').textContent = next ? 'Niveau suivant' : 'Réessayer';
  } else if (ctx?.type === 'daily') {
    if (mine) {
      const r = prog.winDaily(ctx.key);
      gain = r.first ? 60 : 10;
      $('#result-sub').textContent = r.first
        ? `Défi du jour réussi · série de ${r.streak} jour${r.streak > 1 ? 's' : ''}`
        : 'Défi du jour déjà réussi aujourd’hui';
    } else {
      gain = 8;
      $('#result-sub').textContent = 'Le défi reste ouvert jusqu’à minuit';
    }
    $('#rematch').textContent = mine ? 'Rejouer le défi' : 'Réessayer';
  } else if (solo) {
    const elo = Math.max(...app.bots.filter(Boolean));
    gain = mine ? 20 + Math.round(elo / 100) : 8;
  } else if (app.online) {
    gain = mine ? 25 : 10;
  }
  if (duel) prog.countGame(mine);
  // Quêtes du jour.
  if (duel) {
    const me = viewSeat();
    quest('game');
    if (solo && mine) quest('winBot');
    if (mine && s.mode === 'race') quest('winRace');
    if (app.online) quest('online');
    if (ctx?.type === 'daily' && mine) quest('daily');
    quest('wall', s.walls.filter((w) => w.p === me).length);
    const mineGrades = (app.grades || []).filter((x) => x.by === me);
    if (mineGrades.some((x) => x.g === '★' || x.g === '!!')) quest('brilliant');
    if (mineGrades.length >= 5 && mineGrades.reduce((t, x) => t + (ACCURACY[x.g] ?? 100), 0) / mineGrades.length >= 85) quest('accurate');
  }
  gain += app.questXp || 0;
  app.questXp = 0;
  showXp(prog.addXp(gain));
  $('#result').showModal();
}

// Étoiles du parcours, allumées une par une.
function showStars(got, labels) {
  const box = $('#result-stars');
  box.hidden = false;
  box.innerHTML = got.map((on, i) => `
    <div class="rs ${on ? 'is-on' : ''}" style="--d:${0.35 + i * 0.32}s" title="${esc(labels[i])}">
      <svg class="rs-star"><use href="#i-star"/></svg><span>${esc(labels[i])}</span>
    </div>`).join('');
  got.forEach((on, i) => { if (on) setTimeout(() => fx.star(i), 350 + i * 320); });
}

function showXp({ gained, before, after }) {
  const box = $('#result-xp');
  box.hidden = false;
  const up = after.lvl > before.lvl;
  $('#xp-level').textContent = up ? `Niveau ${after.lvl} atteint` : `Niveau ${after.lvl}`;
  $('#xp-level').classList.toggle('is-up', up);
  $('#xp-gain').textContent = `+${gained} XP`;
  const bar = $('#xp-bar');
  bar.style.transition = 'none';
  bar.style.width = `${(up ? 0 : before.into / before.need) * 100}%`;
  void bar.offsetWidth;
  bar.style.transition = '';
  setTimeout(() => { bar.style.width = `${(after.into / after.need) * 100}%`; }, 250);
  if (up) setTimeout(() => fx.level(), 900);
  // Nouveaux styles gagnés pendant cette partie.
  const had = new Set(app.unlockBefore || []);
  const fresh = prog.unlockedList().filter((x) => !had.has(x));
  const note = $('#result-unlock');
  note.hidden = !fresh.length;
  if (fresh.length) note.innerHTML = `<strong>Débloqué dans l’Atelier</strong> ${fresh.map(esc).join(', ')}`;
}
$('#rematch').addEventListener('click', () => {
  $('#result').close();
  if (!app.online && app.context?.type === 'campaign') {
    const i = app.context.i, won = app.state.winner === viewSeat();
    startLevel(won && i + 1 < prog.LEVELS.length ? i + 1 : i);
    return;
  }
  if (!app.online && app.context?.type === 'daily') { startDaily(); return; }
  if (!app.online) { startGame(newGame({ mode: app.state.mode, names: app.state.players.map((p) => p.name), ...rulesOf(app.state) })); return; }
  if (app.online.role === 'ranked') { leaveOnline(); app.state = null; openRanked(true); return; }
  if (app.online.role === 'host') hostStart();
  else { app.online.net.send({ t: 'rematch' }); toast('Revanche proposée à l’hôte'); }
});
$('#result-menu').addEventListener('click', () => { $('#result').close(); goHome(); });

function askQuit() {
  if (!app.state || app.state.winner !== null) { goHome(); return; }
  const isRanked = app.online?.role === 'ranked';
  $('#quit-title').textContent = isRanked ? 'Abandonner la partie ?' : 'Quitter la partie ?';
  $('#quit-yes').textContent = isRanked ? 'Abandonner' : 'Quitter';
  $('#quit-sub').textContent = isRanked ? 'La partie compte comme une défaite et tu perds des points Elo'
    : app.online ? 'Tu quittes la partie en ligne : les autres joueurs seront prévenus' : 'La partie en cours sera perdue';
  $('#confirm-quit').showModal();
}
$('#game-quit').addEventListener('click', askQuit);
$('#quit-yes').addEventListener('click', async () => {
  $('#confirm-quit').close();
  if (app.online?.role === 'ranked' && app.state?.winner === null) {
    try { await app.online.game.resign(); } catch (err) { toast(err.message); }
    return; // l'écran de fin s'affiche avec la mise à jour
  }
  goHome();
});

// ---------- Accueil, parcours, défi du jour ----------
const playerName = () => store.get('name', '') || 'Toi';

function renderSoundButtons() {
  $$('.sound-btn').forEach((b) => {
    b.querySelector('use').setAttribute('href', soundOn() ? '#i-sound' : '#i-mute');
    b.setAttribute('aria-label', soundOn() ? 'Couper le son' : 'Activer le son');
    b.setAttribute('aria-pressed', String(!soundOn()));
  });
}
$$('.sound-btn').forEach((b) => b.addEventListener('click', () => { setSound(!soundOn()); renderSoundButtons(); }));
renderSoundButtons();

function renderHome() {
  if (homeBoard) homeBoard.render(colorize(homeDemo, 0));
  $('#tuto-card').hidden = prog.tutorialDone();
  const seen = new Set(store.get('seenUnlocks', []));
  $('#atelier-dot').hidden = prog.unlockedList().every((x) => seen.has(x));
  const lv = prog.levelOf(prog.xp());
  $('#lvl-num').textContent = lv.lvl;
  $('#lvl-bar').style.width = `${(lv.into / lv.need) * 100}%`;
  $('#home-level').title = `Niveau ${lv.lvl} · ${lv.into} / ${lv.need} XP`;

  const d = prog.dailySpec(), done = prog.dailyDone(), st = prog.streak();
  $('#daily-text').textContent = `${d.text} · ${d.modeName}`;
  $('#daily-streak').textContent = st ? `Série de ${st} jour${st > 1 ? 's' : ''}` : 'Commence une série';
  $('#daily-cta').textContent = done ? 'Réussi' : 'Jouer';
  $('#daily-card').classList.toggle('is-done', done);
  const today = new Date();
  $('#daily-week').innerHTML = Array.from({ length: 7 }, (_, k) => {
    const day = new Date(today); day.setDate(today.getDate() - (6 - k));
    const key = prog.dayKey(day);
    return `<i class="${prog.dailyDone(key) ? 'is-on' : ''} ${k === 6 ? 'is-today' : ''}"></i>`;
  }).join('');

  const total = prog.totalStars(), i = prog.nextLevel(), L = prog.LEVELS[i];
  $('#camp-total').textContent = total;
  $('#camp-bar').style.width = `${(total / (prog.LEVELS.length * 3)) * 100}%`;
  $('#campaign-text').textContent = `Niveau ${i + 1} · ${L.name}`;

  // Quêtes du jour
  const qs = prog.questsToday();
  $('#quests-count').textContent = `${qs.filter((q) => q.done).length}/3 · bonus +${prog.QUEST_BONUS} XP`;
  $('#quest-list').innerHTML = qs.map((q) => `<li class="${q.done ? 'is-done' : ''}"><span class="q-check">${q.done ? '✓' : ''}</span><span class="q-text">${esc(q.text)}</span><span class="q-n">${q.goal > 1 ? `${q.n}/${q.goal}` : ''}<span class="q-xp">+${q.xp}</span></span></li>`).join('');

  // Énigmes
  const solved = prog.solvedPuzzles(), pday = prog.puzzleOfDay(PUZZLES.length), p = homePuzzle();
  $('#puzzle-head').textContent = p === pday ? 'Énigme du jour' : 'Énigmes';
  $('#puzzle-solved').textContent = `${solved.size}/${PUZZLES.length} résolues`;
  $('#puzzle-num').textContent = `Énigme n°${p + 1}`;
  $('#puzzle-cta').textContent = solved.size === PUZZLES.length ? 'Rejouer' : 'Résoudre';
}

// ---------- Quêtes ----------
function quest(id, n = 1) {
  const { done, bonus } = prog.questEvent(id, n);
  for (const q of done) { app.questXp = (app.questXp || 0) + q.xp; toast(`Quête accomplie : ${q.text} (+${q.xp} XP)`); }
  if (bonus) { app.questXp = (app.questXp || 0) + prog.QUEST_BONUS; setTimeout(() => toast(`Les 3 quêtes du jour : +${prog.QUEST_BONUS} XP bonus`), 2200); }
}

// ---------- Énigmes ----------
// L'énigme proposée : celle du jour si elle n'est pas faite, sinon la prochaine non résolue.
function homePuzzle() {
  const solved = prog.solvedPuzzles(), today = prog.puzzleOfDay(PUZZLES.length);
  if (!solved.has(today)) return today;
  return nextPuzzle(today);
}
function nextPuzzle(i) {
  const solved = prog.solvedPuzzles();
  for (let k = 1; k <= PUZZLES.length; k++) { const j = (i + k) % PUZZLES.length; if (!solved.has(j)) return j; }
  return (i + 1) % PUZZLES.length;
}
// Une énigme se joue sur l'écran du tutoriel : une seule étape, « trouve le coup ».
const sameAct = (a, k) => (k.length === 3 ? a.type === 'wall' && a.r === k[0] && a.c === k[1] && a.o === k[2] : a.type === 'move' && a.r === k[0] && a.c === k[1]);
function startPuzzle(i) {
  const P = PUZZLES[i];
  const wall = P.ok[0].length === 3;
  tuto.kind = 'puzzle';
  tuto.puzzle = i;
  tuto.fails = 0;
  tuto.steps = [{
    title: `Énigme n°${i + 1}`,
    text: `Trouve le meilleur coup : avancer tout droit est une erreur ici. Tu as ${P.p[0][2]} mur${P.p[0][2] > 1 ? 's' : ''}, le bot ${P.p[1][2]}.${wall ? '' : ' Indice : pas besoin de mur.'}`,
    me: P.p[0].slice(0, 2), bot: P.p[1].slice(0, 2), myWalls: P.p[0][2], botWalls: P.p[1][2],
    walls: P.w.map(([r, c, o]) => ({ r, c, o })), tools: P.p[0][2] > 0, puzzle: true,
    check: (a) => (P.ok.some((k) => sameAct(a, k)) ? true : a.type === 'wall' ? 'Ce mur ne suffit pas. Cherche encore !' : 'Ce n’est pas le meilleur coup. Cherche encore !'),
    ok: 'Bravo, c’était le coup !',
  }];
  startTutorial(0, true);
}
$('#daily-card').addEventListener('click', startDaily);
$('#puzzle-card').addEventListener('click', () => startPuzzle(homePuzzle()));
$('#campaign-card').addEventListener('click', () => show('campaign'));
renderHome();

function startDaily() {
  const d = prog.dailySpec();
  d.state.players[0].name = playerName();
  d.state.players[1].name = botName(d.elo);
  leaveOnline();
  app.bots = [null, d.elo];
  startGame(d.state, { type: 'daily', key: d.key });
}

function startLevel(i) {
  const L = prog.LEVELS[i];
  leaveOnline();
  app.bots = [null, ...L.bots];
  startGame(newGame({ mode: L.mode, names: [playerName(), ...L.bots.map(botName)] }), { type: 'campaign', i });
}

function renderCampaign() {
  const c = prog.campaign(), next = prog.nextLevel();
  $('#camp-stars').textContent = prog.totalStars();
  $('#path').innerHTML = prog.LEVELS.map((L, i) => {
    const open = prog.unlocked(i), got = c[L.id] || 0;
    const who = L.bots.length > 1 ? `${L.bots.length} bots ${L.bots[0]}` : botName(L.bots[0]);
    return `<li>
      <button class="node ${open ? '' : 'is-locked'} ${i === next ? 'is-next' : ''} ${got ? 'is-won' : ''}" data-level="${i}" ${open ? '' : 'disabled'}>
        <span class="node-num">${open ? i + 1 : '<svg class="ico"><use href="#i-lock"/></svg>'}</span>
        <span class="node-text"><strong>${esc(L.name)}</strong><small>${MODES[L.mode].name} · ${esc(who)}</small></span>
        <span class="node-stars" aria-label="${got} étoile${got > 1 ? 's' : ''} sur 3">${[0, 1, 2].map((k) => `<svg class="ico-star ${k < got ? 'is-on' : ''}"><use href="#i-star"/></svg>`).join('')}</span>
      </button>
    </li>`;
  }).join('');
  $$('#path .node').forEach((b) => b.addEventListener('click', () => openLevel(+b.dataset.level)));
  $('#path .is-next')?.scrollIntoView({ block: 'center' });
}

// ---------- Atelier ----------
let atelierBoard;
function renderAtelier() {
  store.set('seenUnlocks', prog.unlockedList());
  const l = prog.look();
  const myColor = l.color || COLORS[0];
  const swatch = (group, item, selected, inner) => {
    const open = prog.isUnlocked(item);
    return `<button class="sw ${open ? '' : 'is-locked'}" role="radio" aria-checked="${selected}" data-group="${group}" data-id="${item.id}" ${open ? '' : 'disabled'}>
      ${inner}
      <span class="sw-name">${esc(item.name)}</span>
      ${open ? '' : `<span class="sw-need"><svg class="ico"><use href="#i-lock"/></svg>${esc(prog.needText(item.need))}</span>`}
    </button>`;
  };
  const wood = (cols) => `<span class="sw-wood" style="--a:${cols[0]};--b:${cols[1]};--c:${cols[2]}"></span>`;
  $('#sw-board').innerHTML = prog.WOODS.map((w) => swatch('board', w, w.id === l.board,
    `<span class="sw-wood sw-board" style="--a:${w.board[0]};--b:${w.board[1]};--c:${w.board[2]};--cell:${w.cell};${w.deco ? `--deco:${w.deco}` : ''}"></span>`)).join('');
  $('#sw-walls').innerHTML = prog.WALL_WOODS.map((w) => swatch('walls', w, w.id === l.walls, wood(w.wood))).join('');
  $('#sw-color').innerHTML = prog.PAWN_COLORS.map((c) => swatch('color', c, c.color === myColor,
    `<span class="sw-pawn" data-finish="${l.finish}" style="--pc:${c.color}"></span>`)).join('');
  $('#sw-finish').innerHTML = prog.FINISHES.map((f) => swatch('finish', f, f.id === l.finish,
    `<span class="sw-pawn" data-finish="${f.id}" style="--pc:${myColor}"></span>`)).join('');
  $('#sw-shape').innerHTML = prog.SHAPES.map((sh) => swatch('shape', sh, sh.id === l.shape,
    `<svg class="sw-shape" viewBox="-5.2 -5.2 10.4 10.4" data-shape="${sh.id}" aria-hidden="true"></svg>`)).join('');
  $$('#sw-shape .sw-shape').forEach((svg) => paintPawn(svg, myColor, svg.dataset.shape));
  $$('#atelier .sw').forEach((b) => b.addEventListener('click', () => {
    const { group, id } = b.dataset;
    if (group === 'color') prog.setLook({ color: prog.PAWN_COLORS.find((c) => c.id === id).color });
    else prog.setLook({ [group]: id });
    applyLook();
    fx.move();
    renderAtelier();
  }));
  // Aperçu : une petite partie en cours, avec tes murs et ceux d'un adversaire.
  const demo = newGame({ mode: 'classic', names: ['Toi', 'Bot'] });
  Object.assign(demo.players[0], { r: 5, c: 4 });
  Object.assign(demo.players[1], { r: 3, c: 4 });
  demo.walls = [{ r: 3, c: 3, o: 'h', p: 0 }, { r: 5, c: 5, o: 'v', p: 1 }, { r: 1, c: 1, o: 'v', p: 0 }, { r: 6, c: 2, o: 'h', p: 1 }];
  demo.turn = 0;
  atelierBoard ||= new Board($('#atelier-board'));
  atelierBoard.render(colorize(demo, 0), { interactive: true, moves: legalMoves(demo) });
}

let pickedLevel = 0;
function openLevel(i) {
  pickedLevel = i;
  const L = prog.LEVELS[i], got = prog.campaign()[L.id] || 0;
  $('#level-preview').innerHTML = modePreview(L.mode);
  $('#level-title').textContent = `${i + 1}. ${L.name}`;
  $('#level-sub').textContent = `${MODES[L.mode].name} contre ${L.bots.map(botName).join(', ')}`;
  $('#level-obj').innerHTML = prog.objectives(L).map((t, k) =>
    `<li class="${k < got ? 'is-on' : ''}"><svg class="ico-star"><use href="#i-star"/></svg>${esc(t)}</li>`).join('');
  $('#level-sheet').showModal();
}
$('#level-play').addEventListener('click', () => { $('#level-sheet').close(); startLevel(pickedLevel); });

function goHome() {
  botJob++;
  leaveOnline();
  app.state = null;
  show('home');
}

// ---------- En ligne ----------
const myName = () => $('#my-name').value.trim() || 'Joueur';
$('#my-name').value = store.get('name', '');
$('#my-name').addEventListener('change', () => store.set('name', $('#my-name').value.trim()));

function onlineError(msg) {
  const e = $('#online-error');
  e.textContent = msg || '';
  e.hidden = !msg;
}

function resetOnline() {
  leaveOnline();
  onlineError('');
  $('#online-entry').hidden = false;
  $('#lobby').hidden = true;
  $('#my-name').disabled = false;
  $('#host-create').disabled = false;
  $('#join-btn').disabled = false;
}

function leaveOnline() {
  if (!app.online) return;
  if (app.online.role === 'host') friends.clearSent();
  app.online.net.close();
  app.online = null;
}

// ---------- Classé ----------
const rk = { user: null, mode: 'in', cancel: null, started: 0, timer: null, tick: null };

function fmtClock(ms) {
  const t = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

function rankedError(msg) {
  const e = $('#ranked-error');
  e.textContent = msg || '';
  e.hidden = !msg;
}

async function openRanked(autoSearch = false) {
  if ($('#ranked').hidden) show('ranked');
  rankedError('');
  $('#ranked-off').hidden = ranked.rankedReady();
  if (!ranked.rankedReady()) { $('#auth-form').hidden = true; $('#ranked-main').hidden = true; return; }
  try {
    rk.user = await ranked.me();
  } catch (err) { rankedError(err.message); }
  renderRanked();
  if (!rk.user) return;
  // Une partie en cours (page rechargée, téléphone verrouillé…) : on la reprend.
  try {
    const gid = await ranked.currentGame();
    if (gid) { enterRankedGame(gid); return; }
  } catch { /* on reste sur l'écran */ }
  if (autoSearch) startSearch();
}

function renderRanked() {
  const u = rk.user;
  $('#auth-form').hidden = !!u;
  $('#ranked-main').hidden = !u;
  if (!u) {
    $$('[data-auth]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.auth === rk.mode));
    $('#auth-submit').textContent = rk.mode === 'in' ? 'Se connecter' : 'Créer mon compte';
    $('#auth-pass').autocomplete = rk.mode === 'in' ? 'current-password' : 'new-password';
    $('#auth-note').hidden = rk.mode === 'in';
    return;
  }
  $('#me-name').textContent = u.username;
  $('#me-elo').textContent = u.elo;
  const t = prog.tierOf(u.elo);
  $('#me-tier').innerHTML = `<span class="tier" style="--tc:${t.color}">${t.name}</span>${t.next ? `<span class="tier-next">${t.next.min - u.elo} pts avant ${t.next.name}</span>` : ''}`;
  $('#tier-bar').style.width = `${t.progress * 100}%`;
  $('#tier-bar').style.background = t.color;
  $('#me-stats').textContent = u.games
    ? `${u.games} partie${u.games > 1 ? 's' : ''} · ${u.wins} victoire${u.wins > 1 ? 's' : ''}`
    : 'Aucune partie classée';
  renderSearch();
  ranked.leaderboard().then((rows) => {
    $('#leaderboard').innerHTML = rows.length ? rows.map((r, i) => `
      <li class="${r.id === u.id ? 'is-me' : ''}"><span class="rank">${i + 1}</span><span class="who">${esc(r.username)}</span><span class="pts">${r.elo}</span></li>`).join('')
      : '<li class="empty">Personne n’a encore joué. Sois le premier</li>';
  }).catch(() => { $('#leaderboard').innerHTML = ''; });
}

function renderSearch() {
  const on = !!rk.cancel;
  $('#find-btn').textContent = on ? 'Annuler la recherche' : 'Trouver un adversaire';
  $('#find-btn').classList.toggle('btn-primary', !on);
  $('#find-btn').classList.toggle('btn-secondary', on);
  $('#find-sub').textContent = on
    ? `Recherche d’un adversaire… ${Math.floor((Date.now() - rk.started) / 1000)} s`
    : 'Face à face · 5 min par joueur, +3 s par coup';
  $('#find-sub').classList.toggle('is-live', on);
}

function startSearch() {
  if (rk.cancel) return;
  rankedError('');
  rk.started = Date.now();
  rk.cancel = ranked.search((gid) => { stopSearch(false); enterRankedGame(gid); },
    (err) => { stopSearch(); rankedError(err.message); });
  rk.timer = setInterval(renderSearch, 1000);
  renderSearch();
}

function stopSearch(leave = true) {
  clearInterval(rk.timer);
  if (rk.cancel && leave) rk.cancel();
  rk.cancel = null;
  renderSearch();
}

$('#find-btn').addEventListener('click', () => (rk.cancel ? stopSearch() : startSearch()));
$$('[data-auth]').forEach((b) => b.addEventListener('click', () => { rk.mode = b.dataset.auth; rankedError(''); renderRanked(); }));
$('#auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('#auth-name').value.trim(), pass = $('#auth-pass').value;
  rankedError('');
  $('#auth-submit').disabled = true;
  try {
    rk.user = rk.mode === 'in' ? await ranked.signIn(name, pass) : await ranked.signUp(name, pass);
    $('#auth-pass').value = '';
    await enterAccount(rk.user);
    if (rk.mode === 'up') toast(`Bienvenue ${rk.user.username}`);
    renderRanked();
  } catch (err) { rankedError(err.message); }
  $('#auth-submit').disabled = false;
});
$('#sign-out').addEventListener('click', logout);

async function enterRankedGame(gid) {
  const game = new ranked.RankedGame(gid, (row) => {
    if (!app.online || app.online.game !== game) return;
    app.online.seat = game.seat;
    app.waiting = false;
    const first = !app.state;
    app.state = row.state;
    if (first) startGame(row.state); else render();
  });
  app.online = { role: 'ranked', seat: null, game, net: { close: () => { clearInterval(rk.tick); game.close(); } } };
  game.onEmote = (m) => { if (m.seat !== app.online?.seat) showEmote(m.seat, m.e); };
  try {
    await game.open();
  } catch (err) {
    leaveOnline();
    rankedError(err.message);
    return;
  }
  // Les pendules tournent à l'écran ; si celle de l'adversaire tombe, on réclame la victoire.
  let claimed = 0;
  clearInterval(rk.tick);
  rk.tick = setInterval(() => {
    if (!app.online || app.online.game !== game || !game.row) return;
    const c = game.clocks();
    $$('.chip-clock').forEach((el) => {
      const ms = c[+el.dataset.seat];
      el.textContent = fmtClock(ms);
      el.classList.toggle('is-low', ms < 20000);
    });
    if (game.row.status === 'playing' && c[game.row.state.turn] < -800 && Date.now() - claimed > 2500) {
      claimed = Date.now();
      game.claimTimeout().catch(() => {});
    }
  }, 250);
}

function showRankedResult() {
  const { game } = app.online, row = game.row, s = app.state;
  const seat = game.seat, won = s.winner === seat;
  const before = row.elo_before[seat], delta = row.elo_delta ? row.elo_delta[seat] : 0;
  { const w = view(s).players[s.winner]; paintPawn($('#result-pawn'), w.color, w.shape); }
  $('#result-title').textContent = won ? 'Victoire' : 'Défaite';
  const how = { goal: won ? 'Arrivé en premier' : `${s.players[s.winner].name} est arrivé en premier`,
    time: won ? 'Ton adversaire n’a plus de temps' : 'Ta pendule est tombée',
    resign: won ? 'Ton adversaire a abandonné' : 'Tu as abandonné' }[row.reason] || '';
  const t0 = prog.tierOf(before), t1 = prog.tierOf(before + delta);
  const tierLine = t1.index > t0.index ? `<br><span class="tier-up">Promu ${t1.name}</span>` : t1.index < t0.index ? `<br>Retour en ${t1.name}` : '';
  $('#result-sub').innerHTML = `${esc(how)}<br><span class="elo-change ${delta >= 0 ? 'up' : 'down'}">${before} → ${before + delta} Elo (${delta >= 0 ? '+' : ''}${delta})</span>${tierLine}`;
  $('#rematch').textContent = 'Nouvelle partie classée';
  (won ? fx.win : fx.lose)();
  prog.countGame(won);
  showXp(prog.addXp(won ? 40 : 15));
  $('#result').showModal();
}

function enterLobby(role) {
  $('#online-entry').hidden = true;
  $('#lobby').hidden = false;
  $('#my-name').disabled = true;
  $('#invite').hidden = role !== 'host';
  $('#host-start').hidden = role !== 'host';
  $('#guest-wait').hidden = role === 'host';
}

function renderSeats(names, mySeatIdx) {
  $('#seats').innerHTML = names.map((n, i) => n
    ? `<li class="seat"><span class="swatch" style="--pc:${COLORS[i]}"></span><span>${esc(n)}</span>${i === 0 ? '<em>Hôte</em>' : ''}${i === mySeatIdx && i !== 0 ? '<em>Toi</em>' : ''}</li>`
    : `<li class="seat is-empty"><span class="swatch" style="--pc:${COLORS[i]}"></span><span>En attente d’un joueur…</span></li>`).join('');
}

const inviteLink = (code) => `${location.origin}${location.pathname}?join=${code}`;

$('#host-create').addEventListener('click', () => createRoom());
async function createRoom() {
  store.set('name', myName());
  onlineError('');
  $('#host-create').disabled = true;
  const host = new Host(myName());
  try {
    const code = await host.open();
    app.online = { role: 'host', net: host, seat: 0 };
    $('#lobby-code').textContent = code;
    enterLobby('host');
    host.setCapacity(MODES[app.onlineMode].players);
    const renderLobby = () => {
      renderModes($('#online-modes'), app.onlineMode, (id) => {
        app.onlineMode = id;
        host.setCapacity(MODES[id].players);
      });
      renderOpts('online', app.onlineMode, app.opts, (o) => { pickOpts(o); renderLobby(); });
      renderSeats(host.names, 0);
      const btn = $('#host-start');
      btn.disabled = !host.full;
      btn.textContent = host.full ? 'Lancer la partie' : 'En attente des joueurs…';
      host.broadcast((seat) => ({ t: 'lobby', mode: app.onlineMode, opts: app.opts, names: host.names, seat }));
    };
    host.on('lobby', () => { if (!app.state || app.state.winner !== null) renderLobby(); });
    host.on('action', (seat, action) => {
      if (!app.state) return;
      try {
        app.history.push(app.state);
        app.state = apply(app.state, action, seat);
        settleClock();
      } catch (err) {
        app.history.pop();
        host.send(seat, { t: 'state', state: app.state, error: err.message });
        return;
      }
      host.broadcast({ t: 'state', state: app.state });
      render();
    });
    host.on('leave', (seat, name) => {
      toast(`${name} a quitté la partie`);
      if (app.state && app.state.winner === null) { app.state = null; host.locked = false; show('online'); renderLobby(); }
    });
    host.on('rematch', (seat) => toast(`${host.names[seat]} veut une revanche`));
    host.on('emote', (seat, e) => { showEmote(seat, e); host.broadcast({ t: 'emote', seat, e }); });
    host.on('error', (msg) => toast(msg));
    renderLobby();
    return code;
  } catch (err) {
    host.close();
    $('#host-create').disabled = false;
    onlineError(err.message);
    return null;
  }
}

function hostStart() {
  const host = app.online?.net;
  if (!host || !host.full) { toast('Il manque des joueurs'); show('online'); return; }
  host.locked = true;
  friends.clearSent();
  startGame(newGame({ mode: app.onlineMode, names: host.names, ...rulesFrom(app.opts) }));
  host.broadcast((seat) => ({ t: 'start', state: app.state, seat }));
}
$('#host-start').addEventListener('click', hostStart);

$('#copy-link').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(inviteLink($('#lobby-code').textContent)); toast('Lien copié'); }
  catch { toast('Copie impossible : partage le code ' + $('#lobby-code').textContent); }
});
$('#share-link').addEventListener('click', async () => {
  const url = inviteLink($('#lobby-code').textContent);
  if (navigator.share) {
    try { await navigator.share({ title: 'Blockey', text: 'Rejoins ma partie de Blockey', url }); } catch { /* annulé */ }
  } else { $('#copy-link').click(); }
});

$('#join-code').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
$('#join-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = $('#join-code').value.trim();
  if (code.length !== 5) { onlineError('Le code fait 5 caractères.'); return; }
  store.set('name', myName());
  onlineError('');
  $('#join-btn').disabled = true;
  $('#join-btn').textContent = 'Connexion…';
  const guest = new Guest(myName());
  try {
    await guest.join(code);
  } catch (err) {
    guest.close();
    onlineError(err.message);
    $('#join-btn').disabled = false;
    $('#join-btn').textContent = 'Rejoindre';
    return;
  }
  $('#join-btn').textContent = 'Rejoindre';
  app.online = { role: 'guest', net: guest, seat: null };
  enterLobby('guest');
  guest.on('lobby', (m) => {
    app.online.seat = m.seat;
    renderModes($('#online-modes'), m.mode, () => {}, { disabled: true });
    renderOpts('online', m.mode, m.opts || { walls: 'std', clock: 'none' }, null);
    renderSeats(m.names, m.seat);
  });
  guest.on('full', () => { resetOnline(); onlineError('Cette partie est complète.'); });
  guest.on('start', (m) => { app.online.seat = m.seat; startGame(m.state); });
  guest.on('state', (m) => {
    app.waiting = false;
    if (m.error) toast(m.error);
    app.state = m.state;
    if (!$('#result').open || m.state.winner !== null) render();
  });
  guest.on('closed', () => {
    toast('L’hôte a quitté la partie');
    app.online = null; app.state = null;
    resetOnline();
    show('online');
  });
  guest.on('emote', (m) => { if (m.seat !== app.online?.seat) showEmote(m.seat, m.e); });
  guest.on('error', (msg) => toast(msg));
});

// ---------- Amis et défis ----------
async function renderFriends() {
  const logged = ranked.hasSession();
  $('#friends-guest').hidden = logged;
  $('#friends-box').hidden = !logged;
  if (!logged) return;
  const ul = $('#friend-list');
  let L;
  try { L = await friends.list(); } catch { ul.innerHTML = '<li class="empty">Liste indisponible pour le moment</li>'; return; }
  const rows = [
    ...L.incoming.map((f) => `<li><span>${esc(f.username)}<small>veut être ton ami</small></span><button class="btn btn-primary" data-acc="${f.id}">Accepter</button><button class="btn btn-ghost x" data-del="${f.id}" aria-label="Refuser">✕</button></li>`),
    ...L.friends.map((f) => `<li><span>${esc(f.username)}</span><button class="btn btn-primary" data-dare="${f.id}" data-name="${esc(f.username)}">Défier</button><button class="btn btn-ghost x" data-del="${f.id}" aria-label="Retirer ${esc(f.username)}">✕</button></li>`),
    ...L.outgoing.map((f) => `<li><span>${esc(f.username)}<small>en attente</small></span><button class="btn btn-ghost x" data-del="${f.id}" aria-label="Annuler">✕</button></li>`),
  ];
  ul.innerHTML = rows.join('') || '<li class="empty">Ajoute un ami avec son pseudo Blockey</li>';
}
$('#friend-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#friend-name');
  try {
    const r = await friends.request(input.value);
    input.value = '';
    toast(r.accepted ? `${r.username} et toi êtes amis` : `Demande envoyée à ${r.username}`);
    renderFriends();
  } catch (err) { toast(err.message); }
});
$('#friend-list').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  try {
    if (b.dataset.acc) { await friends.accept(b.dataset.acc); toast('Nouvel ami !'); }
    else if (b.dataset.del) { await friends.remove(b.dataset.del); }
    else if (b.dataset.dare) {
      b.disabled = true;
      const code = await createRoom();
      if (!code) return;
      await friends.challenge(b.dataset.dare, code);
      toast(`Défi envoyé à ${b.dataset.name} : il le verra en ouvrant Blockey`);
      return;
    }
    renderFriends();
  } catch (err) { toast(err.message); b.disabled = false; }
});

// Défis reçus : on regarde toutes les 8 secondes, sauf pendant une partie.
const seenChallenges = new Set();
let pendingChallenge = null;
async function checkChallenges() {
  if (!ranked.hasSession() || document.hidden || $('#challenge-sheet').open) return;
  if (!$('#game').hidden && app.state && app.state.winner === null) return;
  if (app.online) return;
  let list;
  try { list = await friends.incoming(); } catch { return; }
  const c = list.find((x) => !seenChallenges.has(x.id));
  if (!c) return;
  seenChallenges.add(c.id);
  pendingChallenge = c;
  $('#challenge-title').textContent = `${c.username} te défie !`;
  $('#challenge-sub').textContent = 'Il t’attend dans sa partie. On y va ?';
  fx.turn();
  $('#challenge-sheet').showModal();
}
setInterval(checkChallenges, 8000);
$('#challenge-yes').addEventListener('click', () => {
  const c = pendingChallenge;
  $('#challenge-sheet').close();
  if (!c) return;
  friends.dismiss(c.id);
  if ($('#result').open) $('#result').close();
  show('online');
  resetOnline();
  renderFriends();
  if (!$('#my-name').value) $('#my-name').value = playerName();
  $('#join-code').value = c.code;
  $('#join-form').requestSubmit();
});
$('#challenge-no').addEventListener('click', () => {
  $('#challenge-sheet').close();
  if (pendingChallenge) friends.dismiss(pendingChallenge.id);
  pendingChallenge = null;
});

// ---------- Émotes ----------
const EMOTES = [['👍', 'Bien joué'], ['😮', 'Joli !'], ['😅', 'Oups'], ['🤔', 'Hmm…'], ['😎', 'Trop facile'], ['👋', 'Salut !']];
const emoteLabel = (e) => EMOTES.find((x) => x[0] === e)?.[1];
$('#emote-menu').innerHTML = EMOTES.map(([e, t]) => `<button data-e="${e}"><b>${e}</b>${t}</button>`).join('');
// Une bulle au-dessus de la pastille du joueur.
function showEmote(seat, e) {
  const label = emoteLabel(e);
  const chip = $(`#game .chip[data-seat="${seat}"]`);
  if (!label || !chip || $('#game').hidden) return;
  document.querySelectorAll(`.emote-bubble[data-seat="${seat}"]`).forEach((b) => b.remove());
  const r = chip.getBoundingClientRect();
  const b = document.createElement('div');
  b.className = 'emote-bubble';
  b.dataset.seat = seat;
  b.innerHTML = `<b>${e}</b>${esc(label)}`;
  document.body.append(b);
  const top = chip.closest('#players-top');
  b.style.left = `${Math.max(8, Math.min(innerWidth - b.offsetWidth - 8, r.left + r.width / 2 - b.offsetWidth / 2))}px`;
  b.style.top = top ? `${r.bottom + 6}px` : `${r.top - b.offsetHeight - 6}px`;
  setTimeout(() => b.remove(), 2900);
}
function canEmote() {
  const s = app.state;
  return !!s && s.players.length === 2 && (!!app.online || (humans().length === 1 && app.bots.some(Boolean)));
}
let lastEmote = 0;
function sendEmote(e) {
  if (!canEmote() || Date.now() - lastEmote < 1500) return;
  lastEmote = Date.now();
  const me = viewSeat();
  showEmote(me, e);
  if (app.online?.role === 'host') app.online.net.broadcast({ t: 'emote', seat: me, e });
  else if (app.online?.role === 'guest') app.online.net.send({ t: 'emote', e });
  else if (app.online?.role === 'ranked') app.online.game.sendEmote(e);
  else botEmote(['👋', '👍', '🤔', '😎'][Math.floor(Math.random() * 4)], 0.5);
}
// Les bots répondent parfois.
function botEmote(e, chance = 1) {
  if (app.online || Math.random() > chance) return;
  const bot = app.state?.players.findIndex((_, i) => isBot(i));
  if (bot >= 0) setTimeout(() => showEmote(bot, e), 900 + Math.random() * 700);
}
$('#emote-btn').addEventListener('click', (e) => { e.stopPropagation(); $('#emote-menu').hidden = !$('#emote-menu').hidden; });
$('#emote-menu').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) { sendEmote(b.dataset.e); $('#emote-menu').hidden = true; }
});
document.addEventListener('click', (e) => { if (!e.target.closest('#emote-menu')) $('#emote-menu').hidden = true; });

// ---------- Revue de partie : rejouer coup par coup, avec la note et le meilleur coup ----------
const GRADE_KIND = { '★': 'perfect', '!!': 'good', '!': 'good', '?!': 'meh', '?': 'bad', '??': 'bad' };
const GRADE_WORD = { '★': 'Excellent', '!!': 'Très bon', '!': 'Bon', '?!': 'Moyen', '?': 'Nul', '??': 'Très nul', ok: 'Correct' };
const rp = { board: null, moves: [], i: 0, seat: 0, players: null };
function openReplay() {
  rp.moves = gradedMoves();
  if (!rp.moves.length) return;
  rp.board ||= new Board($('#rp-board'), {});
  rp.seat = app.online || humans().length === 1 ? viewSeat() : 0;
  rp.players = view(app.state).players;
  rp.board.setRotation(app.online || humans().length === 1 ? rotationFor(viewSeat()) : 0);
  $('#rp-strip').innerHTML = rp.moves.map((m, k) => {
    const g = m.g === 'ok' ? '' : m.g;
    return `<button data-k="${k}" style="--pc:${rp.players[m.by].color}"><i></i>${k + 1}${g ? `<span class="g-${GRADE_KIND[g]}">${g}</span>` : ''}</button>`;
  }).join('');
  $('#result').close();
  show('replay');
  // On commence sur la première erreur de ta part, sinon sur le premier coup.
  const firstBad = rp.moves.findIndex((m) => m.by === rp.seat && ['??', '?', '?!'].includes(m.g));
  replayAt(firstBad >= 0 ? firstBad : 0);
}
function replayAt(k) {
  rp.i = Math.max(0, Math.min(rp.moves.length - 1, k));
  const m = rp.moves[rp.i];
  const st = { ...m.next, players: m.next.players.map((p, i) => ({ ...p, color: rp.players[i].color, shape: rp.players[i].shape })) };
  rp.board.render(st, { interactive: false });
  rp.board.clearBadges();
  if (m.g !== 'ok') rp.board.setBadge(m.by, m.action, m.g);
  rp.board.showBest(m.best);
  const who = m.by === rp.seat && (app.online || humans().length === 1) ? 'Toi' : rp.players[m.by].name;
  const what = m.action.type === 'wall' ? 'pose un mur' : 'avance';
  $('#rp-count').textContent = `${rp.i + 1}/${rp.moves.length}`;
  $('#rp-title').innerHTML = `${m.g !== 'ok' ? `<i class="rv-badge rv-${GRADE_KIND[m.g]}">${m.g}</i>` : ''}${esc(who)} ${what} · ${GRADE_WORD[m.g]}`;
  $('#rp-text').textContent = m.best
    ? `Meilleur coup : ${m.best.type === 'wall' ? 'le mur montré en vert' : 'aller sur la case entourée en vert'}.`
    : m.g === 'ok' ? 'Un coup correct.' : ['★', '!!', '!'].includes(m.g) ? 'C’était le meilleur coup.' : 'Rien de mieux à trouver ici.';
  $('#rp-first').disabled = $('#rp-prev').disabled = rp.i === 0;
  $('#rp-last').disabled = $('#rp-next').disabled = rp.i === rp.moves.length - 1;
  $$('#rp-strip button').forEach((b) => b.classList.toggle('is-on', +b.dataset.k === rp.i));
  $(`#rp-strip button[data-k="${rp.i}"]`)?.scrollIntoView({ block: 'nearest', inline: 'center' });
}
$('#result-replay').addEventListener('click', openReplay);
$('#rp-first').addEventListener('click', () => replayAt(0));
$('#rp-prev').addEventListener('click', () => replayAt(rp.i - 1));
$('#rp-next').addEventListener('click', () => replayAt(rp.i + 1));
$('#rp-last').addEventListener('click', () => replayAt(rp.moves.length - 1));
$('#rp-strip').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) replayAt(+b.dataset.k); });
document.addEventListener('keydown', (e) => {
  if ($('#replay').hidden) return;
  if (e.key === 'ArrowLeft') replayAt(rp.i - 1);
  if (e.key === 'ArrowRight') replayAt(rp.i + 1);
});

// ---------- Tutoriel ----------
// Cinq petites étapes sur un vrai plateau : avancer, sauter, bloquer, la règle d'or, puis une partie.
// Toi = place 0 (en bas, tu vises la ligne du haut) ; le bot = place 1 (en haut).
const TUTO = [
  { title: 'Avance', text: 'Ton pion est en bas. Ton but : atteindre la ligne d’en face, colorée de ta couleur. Touche une case marquée pour avancer.',
    me: [8, 4], bot: [0, 4],
    check: (a) => (a.type === 'move' ? true : null),
    ok: 'Bien ! À chaque tour, tu avances d’une case… ou tu poses un mur' },
  { title: 'Saute', text: 'Un pion te barre la route ? Saute par-dessus ! Touche la case juste derrière lui.',
    me: [5, 4], bot: [4, 4],
    check: (a) => (a.type === 'move' && a.r === 3 && a.c === 4 ? true : 'Presque ! Touche la case juste derrière l’autre pion'),
    ok: 'Joli saut : tu gagnes une case d’un coup' },
  { title: 'Bloque', text: 'Le bot n’est plus qu’à 2 cases de gagner. Choisis le mur horizontal en bas, puis touche le couloir juste sous lui (touche encore pour le poser).',
    me: [7, 1], bot: [6, 6], tools: true,
    check: (a, before, after) => (a.type !== 'wall' ? 'Pas le temps d’avancer : pose un mur sous le bot'
      : after > before ? true : 'Ce mur ne le gêne pas : pose-le juste sous lui'),
    ok: 'Bien joué ! Il doit maintenant faire un détour' },
  { title: 'La règle d’or', text: 'Le bot est presque enfermé. Essaie de fermer la dernière ouverture, sous lui : tu vas voir ce qui se passe.',
    me: [8, 4], bot: [0, 4], walls: [{ r: 0, c: 3, o: 'v' }, { r: 0, c: 5, o: 'v' }], tools: true, enclose: true,
    check: () => 'Ce mur-là est permis. Essaie plutôt de fermer l’ouverture juste sous le bot',
    ok: 'Exactement : on peut ralentir quelqu’un, jamais l’enfermer. Il doit toujours rester un chemin' },
  { title: 'À toi de jouer !', text: 'Tu sais tout : avancer, sauter, bloquer. Bats le Novice pour finir le tutoriel. Astuce : garde des murs pour la fin de partie.',
    me: [8, 4], bot: [0, 4], final: true },
];
const tuto = { i: 0, state: null, done: false, board: null, bad: null, steps: TUTO, kind: 'tuto' };

function startTutorial(i = 0, keep = false) {
  if (!keep) { tuto.kind = 'tuto'; tuto.steps = TUTO; }
  $('#tutorial h2').textContent = tuto.kind === 'puzzle' ? 'Énigme' : 'Apprendre à jouer';
  tuto.board ||= new Board($('#tuto-board'), {
    onMove: (cell) => tutoAct({ type: 'move', ...cell }),
    onWall: (w, dryRun) => {
      if (dryRun) return wallProblem(tuto.state, w, 0);
      tutoAct({ type: 'wall', ...w });
      return null;
    },
    onHint: (ghost) => {
      // Étape « règle d'or » : il suffit d'essayer le mur qui enfermerait le bot.
      const step = tuto.steps[tuto.i];
      if (step.enclose && !tuto.done && ghost?.problem && /enfermerait/.test(ghost.problem)) {
        tutoSuccess(`Le jeu refuse : « ${ghost.problem} ». ${step.ok}`);
      } else if (!tuto.done && !tuto.bad) tutoStatus(ghost?.problem || '', !!ghost?.problem);
    },
  });
  if ($('#tutorial').hidden) show('tutorial');
  tuto.i = i;
  loadTutoStep();
}
function tutoStateFor(step) {
  const s = newGame({ mode: 'classic', names: ['Toi', 'Bot'] });
  [s.players[0].r, s.players[0].c] = step.me;
  [s.players[1].r, s.players[1].c] = step.bot;
  if (step.myWalls !== undefined) { s.players[0].walls = step.myWalls; s.players[1].walls = step.botWalls; }
  s.walls = (step.walls || []).map((w) => ({ ...w, p: -1 }));
  s.turn = 0;
  return s;
}
function loadTutoStep() {
  const step = tuto.steps[tuto.i];
  tuto.state = tutoStateFor(step);
  tuto.done = !!step.final;
  tuto.bad = null;
  $('#tuto-count').textContent = step.puzzle ? `${prog.solvedPuzzles().size}/${PUZZLES.length}` : `${tuto.i + 1}/${tuto.steps.length}`;
  $('#tuto-title').textContent = step.title;
  $('#tuto-text').textContent = step.text;
  $('#tuto-next').textContent = step.final ? 'Jouer contre le Novice' : step.puzzle ? 'Énigme suivante' : 'Suivant';
  $('#tuto-next').hidden = !step.final;
  $('#tuto-tools').hidden = !step.tools;
  tutoTool(null);
  tutoStatus('');
  renderTuto();
}
function renderTuto() {
  const live = !tuto.done && !tuto.bad;
  tuto.board.render(colorize(tuto.state, 0), { interactive: live, moves: live ? legalMoves(tuto.state, 0) : [] });
}
function tutoStatus(msg, bad = false, good = false) {
  const el = $('#tuto-status');
  el.textContent = msg;
  el.classList.toggle('is-bad', bad);
  el.classList.toggle('is-good', good);
}
function tutoTool(o) {
  tuto.board?.setTool(o);
  $('#tuto-h').setAttribute('aria-pressed', o === 'h');
  $('#tuto-v').setAttribute('aria-pressed', o === 'v');
}
function tutoSuccess(msg) {
  tuto.done = true;
  tutoTool(null);
  fx.star();
  tutoStatus(msg, false, true);
  $('#tuto-next').hidden = false;
  $('#tuto-tools').hidden = true;
  renderTuto();
}
function tutoAct(action) {
  const step = tuto.steps[tuto.i];
  if (tuto.done || tuto.bad) return;
  let next;
  try { next = apply(tuto.state, action, 0); } catch (err) { fx.bad(); tutoStatus(err.message, true); return; }
  const before = distances(tuto.state)[1], after = distances(next)[1];
  const verdict = step.check(action, before, after);
  if (action.type === 'wall') fx.wall(); else fx.move();
  next.turn = 0;
  tuto.state = next;
  if (verdict === true || verdict === null) {
    if (step.puzzle) {
      const fresh = prog.solvePuzzle(tuto.puzzle);
      if (fresh) { quest('puzzle'); prog.addXp(40 + (app.questXp || 0)); app.questXp = 0; }
      tutoSuccess(`${step.ok}${fresh ? ' +40 XP' : ''}`);
      $('#tuto-count').textContent = `${prog.solvedPuzzles().size}/${PUZZLES.length}`;
      return;
    }
    tutoSuccess(step.ok);
    return;
  }
  if (step.puzzle) tuto.fails = (tuto.fails || 0) + 1;
  // Raté : on montre le coup un instant, puis on remet la position de l'étape.
  fx.bad();
  tuto.bad = verdict;
  tutoTool(null);
  tutoStatus(verdict, true);
  renderTuto();
  setTimeout(() => {
    if (tuto.steps[tuto.i] !== step) return;
    tuto.state = tutoStateFor(step);
    tuto.bad = null;
    renderTuto();
    // Après deux essais ratés : on montre le coup en vert.
    if (step.puzzle && tuto.fails >= 2) {
      const k = PUZZLES[tuto.puzzle].ok[0];
      tuto.board.showBest(k.length === 3 ? { type: 'wall', r: k[0], c: k[1], o: k[2] } : { type: 'move', r: k[0], c: k[1] });
      tutoStatus('Indice : le bon coup est montré en vert');
    }
  }, 1300);
}
$('#tuto-h').addEventListener('click', () => tutoTool(tuto.board.tool === 'h' ? null : 'h'));
$('#tuto-v').addEventListener('click', () => tutoTool(tuto.board.tool === 'v' ? null : 'v'));
$('#tuto-next').addEventListener('click', () => {
  if (tuto.kind === 'puzzle') { startPuzzle(nextPuzzle(tuto.puzzle)); return; }
  if (tuto.i < tuto.steps.length - 1) { tuto.i++; loadTutoStep(); return; }
  // Fin : le tutoriel est réussi, place à une vraie partie contre le Novice.
  if (prog.finishTutorial()) { prog.addXp(40); toast('Tutoriel terminé : +40 XP'); }
  app.online = null;
  app.bots = [null, 400];
  history.replaceState({ screen: 'home' }, '', location.pathname);
  startGame(newGame({ mode: 'classic', names: [playerName(), botName(400)] }));
});
$('#tuto-card').addEventListener('click', () => startTutorial());
$('#rules-tuto').addEventListener('click', () => { $('#rules').close(); startTutorial(); });

// ---------- Compte ou invité ----------
const acct = { user: null };
prog.onSaved((k) => cloud.changed(k));
let welcomeMode = null, welcomeBoard = null;

function showWelcome(mode = null) {
  welcomeMode = mode;
  show('welcome', false);
  history.replaceState({ screen: 'welcome' }, '', location.pathname);
  renderWelcome();
}
function renderWelcome() {
  welcomeBoard ||= new Board($('#welcome-board'));
  if (homeDemo) welcomeBoard.render(colorize(homeDemo, 0));
  $('#welcome-choice').hidden = !!welcomeMode;
  $('#welcome-form').hidden = !welcomeMode;
  $('#welcome-error').hidden = true;
  if (!welcomeMode) return;
  const up = welcomeMode === 'up';
  $('#welcome-title').textContent = up ? 'Créer un compte' : 'Se connecter';
  $('#welcome-submit').textContent = up ? 'Créer mon compte' : 'Se connecter';
  $('#welcome-pass').autocomplete = up ? 'new-password' : 'current-password';
  $('#welcome-note').hidden = !up;
  $('#welcome-name').focus();
}
function enterHome() {
  show('home', false);
  history.replaceState({ screen: 'home' }, '', location.pathname);
}
$$('[data-welcome]').forEach((b) => b.addEventListener('click', () => { welcomeMode = b.dataset.welcome; renderWelcome(); }));
$('#welcome-back').addEventListener('click', () => {
  // Un invité qui voulait créer son compte revient à l'accueil du jeu.
  if (store.get('guest', false)) enterHome(); else { welcomeMode = null; renderWelcome(); }
});
$('#welcome-guest').addEventListener('click', () => { store.set('guest', true); enterHome(); if (!prog.tutorialDone()) startTutorial(); });
$('#welcome-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('#welcome-name').value.trim(), pass = $('#welcome-pass').value, up = welcomeMode === 'up';
  const err = $('#welcome-error');
  err.hidden = true;
  $('#welcome-submit').disabled = true;
  try {
    const user = up ? await ranked.signUp(name, pass) : await ranked.signIn(name, pass);
    $('#welcome-pass').value = '';
    await enterAccount(user);
    enterHome();
    if (up && !prog.tutorialDone()) startTutorial();
    toast(up ? `Bienvenue ${user.username} !` : `Content de te revoir, ${user.username}`);
  } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  $('#welcome-submit').disabled = false;
});

// Connecté : on récupère la sauvegarde du compte et on la fusionne avec ce téléphone.
async function enterAccount(user) {
  acct.user = user;
  rk.user = user;
  store.set('guest', false);
  try { await cloud.start(user.id); } catch { toast('Sauvegarde en ligne indisponible pour le moment'); }
  prog.setAdmin(await ranked.isAdmin(user.id).catch(() => false));
  applyLook();
  if (!$('#home').hidden) renderHome();
  renderAccountButton();
}
async function logout() {
  stopSearch();
  try { await cloud.push(); } catch { /* hors ligne */ }
  cloud.stop();
  await ranked.signOut().catch(() => {});
  acct.user = null;
  rk.user = null;
  cloud.clearLocal();
  prog.setAdmin(false);
  store.set('guest', false);
  applyLook();
  $('#account').open && $('#account').close();
  renderAccountButton();
  showWelcome();
}
function renderAccountButton() {
  $('#account-dot').hidden = !!acct.user;
  $('#account-btn').setAttribute('aria-label', acct.user ? `Mon compte (${acct.user.username})` : 'Jouer en invité : créer un compte');
}
$('#account-btn').addEventListener('click', () => {
  const u = acct.user;
  $('#account-in').hidden = !u;
  $('#account-guest').hidden = !!u;
  if (u) {
    const lvl = prog.levelOf(prog.xp()).lvl, t = prog.tierOf(u.elo);
    $('#acc-initial').textContent = u.username[0].toUpperCase();
    $('#acc-name').textContent = u.username;
    $('#acc-sub').textContent = `Niveau ${lvl} · ${u.elo} Elo · ${t.name}`;
  }
  $('#acc-admin').hidden = !(u && prog.isAdminAccount());
  $('#acc-admin-toggle').checked = prog.isAdmin();
  $('#account').showModal();
});
$$('[data-acc]').forEach((b) => b.addEventListener('click', () => { $('#account').close(); showWelcome(b.dataset.acc); }));
$('#acc-out').addEventListener('click', logout);
$('#acc-admin-toggle').addEventListener('change', (e) => {
  prog.setAdminUnlock(e.target.checked);
  store.set('seenUnlocks', prog.unlockedList());
  applyLook();
  renderHome();
  toast(e.target.checked ? 'Tout est débloqué' : 'Déblocages normaux');
});

// Lien d'invitation : ?join=CODE
const joinParam = new URLSearchParams(location.search).get('join');
if (joinParam) {
  resetOnline();
  $('#join-code').value = joinParam.toUpperCase().slice(0, 5);
  show('online');
  history.replaceState({ screen: 'online' }, '', location.pathname);
  ($('#my-name').value ? $('#join-btn') : $('#my-name')).focus();
}

// ---------- Démarrage ----------
// Première visite : écran de bienvenue (invité ou compte). Ensuite on arrive directement à l'accueil.
renderAccountButton();
if (!ranked.hasSession()) prog.setAdmin(false);
if (!ranked.hasSession() && !store.get('guest', false) && !joinParam) showWelcome();
if (ranked.hasSession()) {
  ranked.me().then((u) => {
    if (u) enterAccount(u);
    else if (!store.get('guest', false) && !joinParam) showWelcome();
  }).catch(() => { /* hors ligne : on joue avec la copie du téléphone */ });
}
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
