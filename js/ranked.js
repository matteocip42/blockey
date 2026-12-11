// Mode classé : comptes, recherche d'adversaire et parties jouées via Supabase.
// Le serveur vérifie chaque coup et tient les pendules ; la page ne fait qu'afficher.
import { SUPABASE_URL, SUPABASE_KEY, EMAIL_DOMAIN } from './config.js';

export const rankedReady = () => Boolean(SUPABASE_URL && SUPABASE_KEY);

let clientPromise = null;
export function client() {
  clientPromise ??= import('https://esm.sh/@supabase/supabase-js@2.49.4').then(({ createClient }) =>
    createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, storageKey: 'blockey.auth' } }));
  return clientPromise;
}

const PSEUDO = /^[A-Za-z0-9_-]{3,16}$/;
const emailOf = (pseudo) => `${pseudo.toLowerCase()}@${EMAIL_DOMAIN}`;

// Messages d'erreur du serveur, en clair.
function human(err) {
  const m = err?.message || String(err);
  if (/Invalid login credentials/i.test(m)) return 'Pseudo ou mot de passe incorrect';
  if (/already registered|already been registered/i.test(m)) return 'Ce pseudo est déjà pris';
  if (/Password should be at least/i.test(m)) return 'Le mot de passe doit faire au moins 6 caractères';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Pas de connexion au serveur';
  if (/rate limit/i.test(m)) return 'Trop d’essais, réessaie dans quelques minutes';
  return m;
}
async function call(fn, args) {
  const sb = await client();
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw new Error(human(error));
  return data;
}

export async function me() {
  const sb = await client();
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return null;
  const { data, error } = await sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
  if (error) throw new Error(human(error));
  return data;
}

export async function signUp(pseudo, password) {
  if (!PSEUDO.test(pseudo)) throw new Error('Pseudo : 3 à 16 lettres, chiffres, - ou _');
  if (password.length < 6) throw new Error('Le mot de passe doit faire au moins 6 caractères');
  if (!(await call('username_free', { name: pseudo }))) throw new Error('Ce pseudo est déjà pris');
  const sb = await client();
  const { data, error } = await sb.auth.signUp({ email: emailOf(pseudo), password, options: { data: { username: pseudo } } });
  if (error) throw new Error(human(error));
  if (!data.session) throw new Error('Compte créé, mais la connexion directe est désactivée sur le serveur');
  return me();
}

export async function signIn(pseudo, password) {
  if (!PSEUDO.test(pseudo)) throw new Error('Pseudo ou mot de passe incorrect');
  const sb = await client();
  const { error } = await sb.auth.signInWithPassword({ email: emailOf(pseudo), password });
  if (error) throw new Error(human(error));
  return me();
}

// Vrai si le compte connecté figure dans la liste des admins (lisible seulement par lui-même).
export async function isAdmin(uid) {
  const sb = await client();
  const { data, error } = await sb.from('admins').select('user_id').eq('user_id', uid).maybeSingle();
  if (error) return false;
  return !!data;
}

// Vrai s'il reste une session enregistrée sur ce téléphone (sans appel réseau).
export const hasSession = () => { try { return !!localStorage.getItem('blockey.auth'); } catch { return false; } };

export async function signOut() { await (await client()).auth.signOut(); }

export async function leaderboard(limit = 20) {
  const sb = await client();
  const { data, error } = await sb.from('profiles').select('id, username, elo, games, wins')
    .gt('games', 0).order('elo', { ascending: false }).limit(limit);
  if (error) throw new Error(human(error));
  return data;
}

export const currentGame = () => call('my_game');

// Cherche un adversaire jusqu'à en trouver un (ou jusqu'à cancel()).
export function search(onFound, onError) {
  let stop = false, timer = null;
  const tick = async () => {
    if (stop) return;
    try {
      const gid = await call('find_match');
      if (stop) return;
      if (gid) { onFound(gid); return; }
    } catch (err) { if (!stop) onError(err); return; }
    timer = setTimeout(tick, 2000);
  };
  tick();
  return async () => {
    stop = true;
    clearTimeout(timer);
    try { await call('leave_queue'); } catch { /* déjà parti */ }
  };
}

// Une partie classée en cours, suivie en direct.
export class RankedGame {
  constructor(gid, onUpdate) {
    this.id = gid;
    this.onUpdate = onUpdate;
    this.row = null;
    this.receivedAt = 0; // heure locale de la dernière mise à jour, pour faire tourner les pendules
    this.offset = 0;     // décalage entre l'heure du serveur et la nôtre
  }

  async open() {
    const sb = await client();
    const { data: { session } } = await sb.auth.getSession();
    this.uid = session?.user.id;
    this.#take(await call('get_game', { gid: this.id }));
    this.channel = sb.channel('game-' + this.id)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'games', filter: `id=eq.${this.id}` },
        (msg) => this.#take(msg.new))
      .on('broadcast', { event: 'emote' }, ({ payload }) => this.onEmote?.(payload))
      .subscribe();
    // Filet de sécurité si le direct décroche : on relit la partie de temps en temps.
    this.poll = setInterval(() => { if (this.row?.status === 'playing') this.refresh(); }, 4000);
    return this;
  }

  get seat() { return this.row.p0 === this.uid ? 0 : 1; }

  #take(row) {
    if (!row) return;
    // On ignore une version plus ancienne que celle qu'on a déjà.
    if (this.row && (row.state.ply < this.row.state.ply || (row.state.ply === this.row.state.ply && row.status === 'playing' && this.row.status !== 'playing'))) return;
    if (row.now) this.offset = Date.parse(row.now) - Date.now();
    this.row = row;
    this.receivedAt = Date.now();
    this.onUpdate(row);
  }

  // Temps restant (ms) de chaque joueur, à l'instant.
  clocks() {
    const r = this.row;
    if (!r) return [0, 0];
    const c = [...r.clock];
    if (r.status === 'playing') {
      const since = Date.now() + this.offset - Date.parse(r.moved_at);
      c[r.state.turn] -= Math.max(0, since);
    }
    return c;
  }

  sendEmote(e) { this.channel?.send({ type: 'broadcast', event: 'emote', payload: { seat: this.seat, e } }); }

  async refresh() { try { this.#take(await call('get_game', { gid: this.id })); } catch { /* réseau */ } }
  async play(action) { this.#take(await call('play_move', { gid: this.id, action })); }
  async resign() { this.#take(await call('resign', { gid: this.id })); }
  async claimTimeout() { this.#take(await call('claim_timeout', { gid: this.id })); }

  async close() {
    clearInterval(this.poll);
    if (this.channel) (await client()).removeChannel(this.channel);
  }
}
