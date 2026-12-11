// Rendu SVG du plateau (un vrai plateau en bois) et gestion du pointeur.
const NS = 'http://www.w3.org/2000/svg';
const CELL = 10, GAP = 3.2, PAD = 4.8, PITCH = CELL + GAP;
const pos = (i) => PAD + i * PITCH;

function el(tag, attrs = {}, parent) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
}

// Mélange une couleur hexadécimale avec du blanc (t > 0) ou du noir (t < 0).
export function shade(hex, t) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(t > 0 ? v + (255 - v) * t : v * (1 + t)));
  return '#' + ch.map((v) => v.toString(16).padStart(2, '0')).join('');
}

// Dégradés et filtres partagés par tous les plateaux de la page.
let defs, boardCount = 0;
function sharedDefs() {
  if (defs) return defs;
  const holder = el('svg', { width: 0, height: 0, 'aria-hidden': 'true', style: 'position:absolute' });
  document.body.prepend(holder);
  defs = el('defs', {}, holder);
  defs.innerHTML = `
    <linearGradient id="bk-maple" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#dcb278"/><stop offset=".55" stop-color="#cf9f62"/><stop offset="1" stop-color="#bf8c51"/>
    </linearGradient>
    <linearGradient id="bk-walnut-h" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#7a5232"/><stop offset=".45" stop-color="#5a3a22"/><stop offset="1" stop-color="#3b2414"/>
    </linearGradient>
    <linearGradient id="bk-walnut-v" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#7a5232"/><stop offset=".45" stop-color="#5a3a22"/><stop offset="1" stop-color="#3b2414"/>
    </linearGradient>
    <filter id="bk-grain" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB">
      <feTurbulence type="fractalNoise" baseFrequency="0.012 0.42" numOctaves="3" seed="11"/>
      <feColorMatrix values="0 0 0 0 .32  0 0 0 0 .17  0 0 0 0 .05  1.4 0 0 0 -.55"/>
    </filter>
    <filter id="bk-carve" x="-5%" y="-5%" width="110%" height="110%">
      <feOffset dx=".45" dy=".6"/><feGaussianBlur stdDeviation=".45" result="b"/>
      <feComposite operator="out" in="SourceGraphic" in2="b" result="inv"/>
      <feFlood flood-color="#2a1507" flood-opacity=".75"/><feComposite operator="in" in2="inv"/>
      <feComposite operator="over" in2="SourceGraphic"/>
    </filter>
    <filter id="bk-slab" x="-10%" y="-10%" width="120%" height="125%">
      <feDropShadow dx="0" dy="1.6" stdDeviation="1.8" flood-color="#000" flood-opacity=".55"/>
    </filter>
    <filter id="bk-lift" x="-50%" y="-50%" width="200%" height="200%">
      <feDropShadow dx=".25" dy=".55" stdDeviation=".35" flood-color="#1a0d04" flood-opacity=".6"/>
    </filter>
    <filter id="bk-tile" x="-10%" y="-10%" width="120%" height="130%">
      <feDropShadow dx="0" dy=".5" stdDeviation=".4" flood-color="#000" flood-opacity=".55"/>
    </filter>
    <filter id="bk-soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation=".6"/></filter>
    <linearGradient id="bk-fade-g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset=".45" stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </linearGradient>
    <mask id="bk-fade-top" maskContentUnits="objectBoundingBox"><rect width="1" height="1" fill="url(#bk-fade-g)"/></mask>
    <mask id="bk-fade-bottom" maskContentUnits="objectBoundingBox"><rect width="1" height="1" fill="url(#bk-fade-g)" transform="translate(0 1) scale(1 -1)"/></mask>`;
  return defs;
}

export const GOLD = '#F2C94C';
const BADGE = { '★': 'perfect', '!!': 'good', '!': 'good', '?!': 'meh', '?': 'bad', '??': 'bad' };

// Couleur d'une ligne d'arrivée : unie, ou passant d'un joueur à l'autre s'ils la partagent.
export function goalFill(colors) {
  if (colors.length === 1) return colors[0];
  const id = 'bk-goal-' + colors.map((c) => c.slice(1)).join('-');
  if (!document.getElementById(id)) {
    const g = el('linearGradient', { id, x1: '0', y1: '0', x2: '1', y2: '0' }, sharedDefs());
    colors.forEach((c, i) => {
      el('stop', { offset: String(i / colors.length + 0.08), 'stop-color': c }, g);
      el('stop', { offset: String((i + 1) / colors.length - 0.08), 'stop-color': c }, g);
    });
  }
  return `url(#${id})`;
}

// Style choisi dans l'Atelier : bois du plateau, bois des murs, finition des pions.
let finish = 'laque';
export function setSkin({ board, cell, grain, tex, tint, walls, finish: f }) {
  const d = sharedDefs();
  if (tex) {
    const turb = d.querySelector('#bk-grain feTurbulence');
    turb.setAttribute('baseFrequency', tex.freq);
    turb.setAttribute('numOctaves', tex.oct);
    d.querySelector('#bk-grain feColorMatrix').setAttribute('values', tex.matrix);
    document.documentElement.style.setProperty('--bk-blend', tex.blend);
  }
  document.documentElement.style.setProperty('--theme-tint', tint || 'transparent');
  const paint = (id, cols) => d.querySelectorAll(`#${id} stop`).forEach((st, i) => st.setAttribute('stop-color', cols[i]));
  if (board) paint('bk-maple', board);
  if (walls) { paint('bk-walnut-h', walls); paint('bk-walnut-v', walls); }
  const root = document.documentElement.style;
  if (cell) root.setProperty('--bk-cell', cell);
  if (grain !== undefined) root.setProperty('--bk-grain', grain);
  if (f) {
    finish = f;
    document.documentElement.dataset.finish = f;
  }
}

// Dégradé d'un pion, créé une fois par couleur et par finition.
const FINISH_STOPS = {
  laque: [[0, 0.42], [0.5, 0], [1, -0.38]],
  mat: [[0, 0.14], [0.6, 0], [1, -0.22]],
  metal: [[0, 0.75], [0.3, 0.1], [0.55, -0.4], [0.8, 0.05], [1, -0.5]],
};
function lacquer(color) {
  const id = `bk-lq-${finish}-${color.slice(1)}`;
  if (!document.getElementById(id)) {
    const g = el('radialGradient', { id, cx: '.36', cy: '.32', r: '.78' }, sharedDefs());
    for (const [o, t] of FINISH_STOPS[finish]) el('stop', { offset: String(o), 'stop-color': t ? shade(color, t) : color }, g);
  }
  return `url(#${id})`;
}

function wallRect(w) {
  return w.o === 'h'
    ? { x: pos(w.c) + 0.2, y: pos(w.r) + CELL - 0.15, width: 2 * CELL + GAP - 0.4, height: GAP + 0.3 }
    : { x: pos(w.c) + CELL - 0.15, y: pos(w.r) + 0.2, width: GAP + 0.3, height: 2 * CELL + GAP - 0.4 };
}

// Dégradé d'un mur peint de la couleur du joueur, éclairé par le haut (ou la gauche).
function wallFill(color, o) {
  const id = `bk-wf-${o}-${color.slice(1)}`;
  if (!document.getElementById(id)) {
    const g = el('linearGradient', { id, x1: '0', y1: '0', x2: o === 'h' ? '0' : '1', y2: o === 'h' ? '1' : '0' }, sharedDefs());
    for (const [off, t] of [[0, 0.35], [0.45, 0], [1, -0.4]]) el('stop', { offset: String(off), 'stop-color': t ? shade(color, t) : color }, g);
  }
  return `url(#${id})`;
}

// Un mur : bloc dans la matière choisie à l'Atelier, avec une large bande de la couleur
// de celui qui l'a posé sur presque toute sa longueur.
function drawWall(parent, w, color, cls = '') {
  const r = wallRect(w);
  const g = el('g', { class: 'bk-wall ' + cls }, parent);
  el('rect', { ...r, rx: 0.8, fill: `url(#bk-walnut-${w.o})`, filter: 'url(#bk-lift)' }, g);
  el('rect', { x: r.x + 0.25, y: r.y + 0.2, width: r.width - 0.5, height: r.height - 0.4, rx: 0.5, fill: 'none', stroke: 'rgba(255,220,180,.16)', 'stroke-width': 0.2 }, g);
  if (color) {
    const end = 1.6, th = (w.o === 'h' ? r.height : r.width) * 0.5;
    const band = w.o === 'h'
      ? { x: r.x + end, y: r.y + (r.height - th) / 2, width: r.width - 2 * end, height: th }
      : { x: r.x + (r.width - th) / 2, y: r.y + end, width: th, height: r.height - 2 * end };
    el('rect', { ...band, rx: th / 2, fill: wallFill(color, w.o), stroke: shade(color, -0.5), 'stroke-width': 0.15 }, g);
  }
  return g;
}

// Contour d'un pion de rayon R selon sa forme (centré sur 0,0, pointe en haut).
const f2 = (n) => n.toFixed(2);
function polar(R, n, rf, rot = -Math.PI / 2) {
  const pts = [];
  for (let i = 0; i < n; i++) { const a = rot + (i / n) * Math.PI * 2, r = R * rf(i, a); pts.push(`${f2(r * Math.cos(a))} ${f2(r * Math.sin(a))}`); }
  return 'M' + pts.join('L') + 'Z';
}
export function shapePath(shape, R) {
  switch (shape) {
    case 'carre': { const h = R * 0.86, k = R * 0.32;
      return `M${f2(-h + k)} ${f2(-h)}H${f2(h - k)}Q${f2(h)} ${f2(-h)} ${f2(h)} ${f2(-h + k)}V${f2(h - k)}Q${f2(h)} ${f2(h)} ${f2(h - k)} ${f2(h)}H${f2(-h + k)}Q${f2(-h)} ${f2(h)} ${f2(-h)} ${f2(h - k)}V${f2(-h + k)}Q${f2(-h)} ${f2(-h)} ${f2(-h + k)} ${f2(-h)}Z`; }
    case 'hexa': return polar(R * 1.04, 6, () => 1, -Math.PI / 2);
    case 'losange': return polar(R * 1.14, 4, () => 1);
    case 'etoile': return polar(R * 1.16, 10, (i) => (i % 2 ? 0.52 : 1));
    case 'soleil': return polar(R * 1.08, 24, (i) => (i % 2 ? 0.8 : 1));
    case 'fleur': return polar(R, 72, (i, a) => 0.82 + 0.18 * Math.cos(6 * (a + Math.PI / 2)));
    case 'couronne': { const s = R * 1.02;
      return `M${f2(-s)} ${f2(s * 0.75)}L${f2(-s)} ${f2(-s * 0.55)}L${f2(-s * 0.5)} ${f2(-s * 0.05)}L0 ${f2(-s * 0.85)}L${f2(s * 0.5)} ${f2(-s * 0.05)}L${f2(s)} ${f2(-s * 0.55)}L${f2(s)} ${f2(s * 0.75)}Z`; }
    case 'coeur': { const s = R * 1.12, p = (x, y) => `${f2(x * s)} ${f2(y * s + s * 0.05)}`;
      return `M${p(0, 0.82)}C${p(-1.05, 0.1)} ${p(-0.95, -0.88)} ${p(-0.48, -0.88)}C${p(-0.2, -0.88)} ${p(0, -0.66)} ${p(0, -0.46)}C${p(0, -0.66)} ${p(0.2, -0.88)} ${p(0.48, -0.88)}C${p(0.95, -0.88)} ${p(1.05, 0.1)} ${p(0, 0.82)}Z`; }
    case 'goutte': { const s = R * 1.05, p = (x, y) => `${f2(x * s)} ${f2(y * s + s * 0.12)}`;
      return `M${p(0, -1.05)}C${p(0.35, -0.55)} ${p(0.82, -0.2)} ${p(0.82, 0.25)}A${f2(0.82 * s)} ${f2(0.82 * s)} 0 0 1 ${p(-0.82, 0.25)}C${p(-0.82, -0.2)} ${p(-0.35, -0.55)} ${p(0, -1.05)}Z`; }
    default: return `M${f2(-R)} 0A${f2(R)} ${f2(R)} 0 1 0 ${f2(R)} 0A${f2(R)} ${f2(R)} 0 1 0 ${f2(-R)} 0Z`;
  }
}

// Un pion en bois tourné et laqué, vu de dessus.
function drawPawn(parent, color) {
  const outer = el('g', { class: 'bk-pawn' }, parent);
  el('circle', { r: 4.85, class: 'bk-win-ring' }, outer);
  const g = el('g', { class: 'bk-pawn-in' }, outer);
  el('circle', { r: 4.85, class: 'bk-turn-ring' }, g);
  el('path', { transform: 'translate(.5 .9)', fill: '#140a03', opacity: 0.45, filter: 'url(#bk-soft)', class: 'bk-pawn-shadow' }, g);
  const body = el('g', { class: 'bk-pawn-body' }, g);
  el('path', { stroke: shade(color, -0.5), 'stroke-width': 0.25, 'stroke-linejoin': 'round' }, body);
  el('path', { fill: 'none', stroke: shade(color, -0.45), 'stroke-width': 0.3, opacity: 0.55, 'stroke-linejoin': 'round' }, body);
  el('path', { 'stroke-linejoin': 'round' }, body);
  el('ellipse', { cx: -1.15, cy: -1.35, rx: 1.25, ry: 0.7, fill: '#fff', opacity: 0.42, transform: 'rotate(-32 -1.15 -1.35)', class: 'bk-gloss' }, g);
  return outer;
}

function setPawnColor(g, color, shape = 'rond') {
  if (g.dataset.shape !== shape) {
    g.dataset.shape = shape;
    const [b, gr, k] = g.querySelectorAll('.bk-pawn-body path');
    g.querySelector('.bk-pawn-shadow').setAttribute('d', shapePath(shape, 4.05));
    b.setAttribute('d', shapePath(shape, 4));
    gr.setAttribute('d', shapePath(shape, 2.75));
    k.setAttribute('d', shapePath(shape, 2.2));
  }
  if (g.dataset.color === color + finish) return;
  g.dataset.color = color + finish;
  const [base, groove, knob] = g.querySelectorAll('.bk-pawn-body path');
  base.setAttribute('fill', lacquer(color));
  base.setAttribute('stroke', shade(color, -0.5));
  groove.setAttribute('stroke', shade(color, -0.45));
  knob.setAttribute('fill', lacquer(color));
}

// Un pion seul dans un <svg viewBox="-6 -6 12 12"> (écran de victoire).
export function paintPawn(svg, color, shape) {
  sharedDefs();
  svg.innerHTML = '';
  setPawnColor(drawPawn(svg, color), color, shape);
}

export class Board {
  constructor(svg, { onMove, onWall, onHint } = {}) {
    this.svg = svg;
    this.cb = { onMove, onWall, onHint };
    this.size = 0;
    this.rotation = 0;
    this.tool = null; // null = avancer ; 'h' ou 'v' = mur horizontal / vertical (vu à l'écran)
    this.ghost = null;
    this.interactive = false;
    sharedDefs();
    svg.addEventListener('pointermove', (e) => this.#hover(e));
    svg.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') this.#setGhost(null); });
    svg.addEventListener('pointerdown', (e) => { this.lastType = e.pointerType; });
    svg.addEventListener('click', (e) => this.#click(e));
  }

  #build(size) {
    this.size = size;
    const total = 2 * PAD + size * CELL + (size - 1) * GAP;
    this.total = total;
    // Seulement les cases : pas de plateau autour, on recadre au ras des cases.
    const m = PAD - 1;
    this.svg.setAttribute('viewBox', `${m} ${m} ${total - 2 * m} ${total - 2 * m}`);
    this.svg.innerHTML = '';
    this.root = el('g', { class: 'bk-root' }, this.svg);
    const clipId = 'bk-tiles-' + (++boardCount);
    const clip = el('clipPath', { id: clipId }, el('defs', {}, this.root));
    const tiles = el('g', { filter: 'url(#bk-tile)' }, this.root);
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
      const a = { x: pos(c), y: pos(r), width: CELL, height: CELL, rx: 1.3 };
      el('rect', { ...a, fill: 'url(#bk-maple)', class: 'bk-tile' }, tiles);
      el('rect', a, clip);
    }
    // Le motif du thème (fil du bois, étoiles, vagues…) ne recouvre que les cases.
    el('rect', { x: 0, y: 0, width: total, height: total, filter: 'url(#bk-grain)', opacity: 0.4, class: 'bk-grain', 'clip-path': `url(#${clipId})` }, this.root);
    const bevel = el('g', { class: 'bk-bevel' }, this.root);
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
      el('rect', { x: pos(c) + 0.2, y: pos(r) + 0.2, width: CELL - 0.4, height: CELL - 0.4, rx: 1.1 }, bevel);
    }
    this.gGoals = el('g', {}, this.root);
    this.gHints = el('g', { class: 'bk-hints' }, this.root);
    this.gTrail = el('g', {}, this.root);
    this.gWalls = el('g', {}, this.root);
    this.gGhost = el('g', {}, this.root);
    this.gPawns = el('g', {}, this.root);
    this.gBadge = el('g', { class: 'bk-badges' }, this.root);
    this.pawns = [];
    this.goalKey = null;
    this.trail = null;
    this.wallCount = undefined;
  }

  // Pastille de qualité d'un coup (!!, !, ?!, ?, ??) au coin de la case jouée ou au centre du mur.
  // Une pastille par joueur : elle reste jusqu'à son coup suivant.
  setBadge(seat, action, kind) {
    if (!this.gBadge) return; // plateau pas encore dessiné
    this.gBadge.querySelector(`[data-seat="${seat}"]`)?.remove();
    if (!action || !kind) return;
    const wall = action.type === 'wall';
    const x = pos(action.c) + (wall ? CELL + GAP / 2 : CELL / 2), y = pos(action.r) + (wall ? CELL + GAP / 2 : CELL / 2);
    const g = el('g', { class: `bk-badge bk-badge-${BADGE[kind]}`, 'data-seat': seat }, this.gBadge);
    // Toujours en haut à droite de la case vue à l'écran, même plateau retourné.
    g.style.transform = `translate(${x}px, ${y}px) rotate(${-this.rotation}deg)${wall ? '' : ' translate(4.4px, -4.4px)'}`;
    const inner = el('g', { class: 'bk-badge-in' }, g);
    el('circle', { r: 2.5 }, inner);
    const t = el('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central', y: 0.1 }, inner);
    t.textContent = kind;
  }

  clearBadges() { if (this.gBadge) this.gBadge.innerHTML = ''; }

  // Revue de partie : montre le meilleur coup (mur fantôme vert ou case entourée).
  showBest(action) {
    if (!this.gGhost) return;
    this.gGhost.innerHTML = '';
    if (!action) return;
    if (action.type === 'wall') { drawWall(this.gGhost, action, '#3fae4f', 'bk-best'); return; }
    el('circle', { cx: pos(action.c) + CELL / 2, cy: pos(action.r) + CELL / 2, r: CELL / 2 - 0.9, class: 'bk-best-cell' }, this.gGhost);
  }

  setRotation(deg) {
    this.rotation = ((deg % 360) + 360) % 360;
  }

  // Les orientations du plateau tourné d'un quart de tour sont inversées.
  #boardOrient(o) { return this.rotation % 180 ? (o === 'h' ? 'v' : 'h') : o; }

  setTool(tool) {
    const keep = this.ghost && tool;
    this.tool = tool || null;
    if (keep) this.#setGhost({ r: this.ghost.r, c: this.ghost.c, o: this.#boardOrient(tool) });
    else this.#setGhost(null);
    this.#drawHints();
  }

  // Arrivées : une bande peinte sur le bord du plateau, ou une case incrustée au centre.
  #drawGoals(players) {
    const key = JSON.stringify(players.map((p) => [p.goal, p.color]));
    if (key === this.goalKey) return;
    this.goalKey = key;
    this.gGoals.innerHTML = '';
    const groups = new Map();
    players.forEach((p) => {
      const k = JSON.stringify(p.goal);
      if (!groups.has(k)) groups.set(k, { goal: p.goal, colors: [] });
      groups.get(k).colors.push(p.color);
    });
    const last = this.size - 1;
    for (const { goal, colors } of groups.values()) {
      if (goal.type === 'row') {
        // Les cases de la ligne d'arrivée, légèrement teintées de la couleur du joueur
        // (en jaune quand plusieurs joueurs visent la même ligne, comme en Course).
        const fill = colors.length > 1 ? GOLD : colors[0];
        for (let c = 0; c < this.size; c++) {
          el('rect', { x: pos(c), y: pos(goal.row), width: CELL, height: CELL, rx: 1.3, fill, class: 'bk-goal-tint' }, this.gGoals);
        }
      } else {
        const x = pos(goal.c), y = pos(goal.r);
        el('rect', { x, y, width: CELL, height: CELL, rx: 1.1, fill: '#5b3a20', filter: 'url(#bk-carve)' }, this.gGoals);
        el('circle', { cx: x + CELL / 2, cy: y + CELL / 2, r: 3.3, fill: 'none', stroke: '#d4ad63', 'stroke-width': 0.55 }, this.gGoals);
        el('circle', { cx: x + CELL / 2, cy: y + CELL / 2, r: 0.7, fill: '#d4ad63' }, this.gGoals);
      }
    }
  }

  render(state, { interactive = false, moves } = {}) {
    if (state.size !== this.size) this.#build(state.size);
    this.state = state; this.moves = moves || []; this.interactive = interactive;
    const t = this.total / 2;
    this.root.setAttribute('transform', `rotate(${this.rotation} ${t} ${t})`);
    this.#drawGoals(state.players);

    this.gWalls.innerHTML = '';
    for (const w of state.walls) {
      const isLast = state.last && state.last.type === 'wall' && state.last.r === w.r && state.last.c === w.c && state.last.o === w.o;
      // p = -1 : mur posé d'avance (défi du jour), sans couleur de joueur.
      drawWall(this.gWalls, w, state.players[w.p]?.color, isLast ? 'bk-wall--new' : '');
    }
    const wallKey = state.walls.length;
    if (this.wallCount !== undefined && wallKey > this.wallCount) {
      this.svg.classList.remove('is-thud'); void this.svg.getBoundingClientRect(); this.svg.classList.add('is-thud');
    }
    this.wallCount = wallKey;

    // Trace du dernier déplacement : un petit cercle là d'où le pion est parti.
    this.gTrail.innerHTML = '';
    // Pions (éléments persistants pour animer les déplacements)
    state.players.forEach((p, i) => {
      const fresh = !this.pawns[i];
      const g = this.pawns[i] ||= drawPawn(this.gPawns, p.color);
      setPawnColor(g, p.color, p.shape);
      const prev = g.dataset.at ? g.dataset.at.split(',').map(Number) : null;
      g.dataset.at = `${p.r},${p.c}`;
      if (!fresh && prev && (prev[0] !== p.r || prev[1] !== p.c)) {
        this.trail = { i, r: prev[0], c: prev[1] };
        const far = Math.abs(prev[0] - p.r) + Math.abs(prev[1] - p.c) > 1;
        const body = g.querySelector('.bk-pawn-in');
        body.classList.remove('is-hop', 'is-step'); void body.getBoundingClientRect();
        body.classList.add(far ? 'is-hop' : 'is-step');
      }
      g.classList.toggle('is-win', state.winner === i);
      // Le pion tourne à l'inverse du plateau : la lumière vient toujours d'en haut à gauche.
      g.style.transform = `translate(${pos(p.c) + CELL / 2}px, ${pos(p.r) + CELL / 2}px) rotate(${-this.rotation}deg)`;
      g.classList.toggle('is-turn', interactive && state.winner === null && state.turn === i);
    });
    if (this.trail && state.last?.type === 'move' && state.last.by === this.trail.i && state.ply > 0) {
      const { r, c } = this.trail;
      el('circle', { cx: pos(c) + CELL / 2, cy: pos(r) + CELL / 2, r: 1.5, fill: 'none', stroke: this.state.players[this.trail.i].color, 'stroke-width': 0.45, class: 'bk-trail' }, this.gTrail);
    }
    this.pawns.slice(state.players.length).forEach((g) => g.remove());
    this.pawns.length = state.players.length;

    if (!interactive) this.#setGhost(null);
    this.#drawHints();
  }

  #drawHints() {
    if (!this.gHints) return;
    this.gHints.innerHTML = '';
    if (!this.interactive) return;
    this.gHints.classList.toggle('is-dim', !!this.tool);
    const color = this.state.players[this.state.turn].color;
    for (const m of this.moves) {
      const g = el('g', { class: 'bk-hint' }, this.gHints);
      el('rect', { x: pos(m.c), y: pos(m.r), width: CELL, height: CELL, fill: 'transparent' }, g);
      el('circle', { cx: pos(m.c) + CELL / 2, cy: pos(m.r) + CELL / 2, r: 1.7, fill: color, stroke: 'rgba(40,18,4,.55)', 'stroke-width': 0.3 }, g);
    }
  }

  #local(e) {
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(this.root.getScreenCTM().inverse());
    return { x: pt.x, y: pt.y };
  }

  #cellAt({ x, y }) {
    const c = Math.floor((x - PAD) / PITCH), r = Math.floor((y - PAD) / PITCH);
    if (r < 0 || c < 0 || r >= this.size || c >= this.size) return null;
    return { r, c };
  }

  #wallAt({ x, y }) {
    const n = this.size - 2;
    const clamp = (v) => Math.max(0, Math.min(n, v));
    const c = clamp(Math.round((x - PAD - CELL - GAP / 2) / PITCH));
    const r = clamp(Math.round((y - PAD - CELL - GAP / 2) / PITCH));
    return { r, c, o: this.#boardOrient(this.tool) };
  }

  // Case de déplacement possible sous le pointeur. Avec un mur choisi, seul le cœur
  // de la case compte, pour que les bords restent libres pour viser un mur.
  #moveAt(p) {
    const cell = this.#cellAt(p);
    if (!cell || !this.moves.some((m) => m.r === cell.r && m.c === cell.c)) return null;
    if (!this.tool) return cell;
    const fx = (p.x - pos(cell.c)) / CELL, fy = (p.y - pos(cell.r)) / CELL;
    return fx > 0.25 && fx < 0.75 && fy > 0.25 && fy < 0.75 ? cell : null;
  }

  #setGhost(w) {
    this.ghost = w;
    if (!this.gGhost) return;
    this.gGhost.innerHTML = '';
    if (!w) { this.cb.onHint?.(null); return; }
    const why = this.cb.onWall(w, true);
    w.problem = why;
    drawWall(this.gGhost, w, why ? null : this.state.players[this.state.turn].color, 'bk-ghost' + (why ? ' bk-ghost--bad' : ''));
    this.cb.onHint?.(w);
  }

  #hover(e) {
    if (!this.interactive || !this.tool || e.pointerType !== 'mouse') return;
    const p = this.#local(e);
    if (this.#moveAt(p)) { this.#setGhost(null); return; }
    const w = this.#wallAt(p);
    if (!this.ghost || w.r !== this.ghost.r || w.c !== this.ghost.c || w.o !== this.ghost.o) this.#setGhost(w);
  }

  #click(e) {
    if (!this.interactive) return;
    const p = this.#local(e);
    const cell = this.#moveAt(p);
    if (cell) { this.cb.onMove(cell); return; }
    if (!this.tool) return;
    const type = this.lastType || e.pointerType || 'mouse';
    const w = this.#wallAt(p);
    const same = this.ghost && w.r === this.ghost.r && w.c === this.ghost.c && w.o === this.ghost.o;
    // Souris : un clic pose. Tactile : 1er toucher = aperçu, 2e toucher au même endroit = pose.
    if ((type === 'mouse' || same) && !(this.ghost && this.ghost.problem && same)) {
      if (type === 'mouse') this.#setGhost(w);
      if (!this.ghost.problem) this.confirm();
    } else {
      this.#setGhost(w);
    }
  }

  confirm() {
    if (!this.ghost || this.ghost.problem) return false;
    const w = { r: this.ghost.r, c: this.ghost.c, o: this.ghost.o };
    this.#setGhost(null);
    this.cb.onWall(w, false);
    return true;
  }

  // Pour le clavier : déplace l'aperçu du mur.
  nudgeGhost(dr, dc) {
    const n = this.size - 2;
    const g = this.ghost || { r: Math.floor(n / 2), c: Math.floor(n / 2), o: this.#boardOrient(this.tool || 'h') };
    // Les flèches suivent l'écran, pas le plateau tourné.
    const rot = this.rotation;
    let [r, c] = [dr, dc];
    if (rot === 90) [r, c] = [-dc, dr];
    else if (rot === 180) [r, c] = [-dr, -dc];
    else if (rot === 270) [r, c] = [dc, -dr];
    this.#setGhost({ r: Math.max(0, Math.min(n, g.r + r)), c: Math.max(0, Math.min(n, g.c + c)), o: g.o });
  }
}
