// Sauvegarde en ligne de la progression d'un compte : niveau, parcours, défi du jour, stats, Atelier.
// Le téléphone garde une copie ; à la connexion on fusionne les deux en gardant le meilleur de chacun.
import { client } from './ranked.js';

export const KEYS = ['xp', 'campaign', 'daily', 'stats', 'look', 'tutorial', 'quests', 'puzzles'];
let uid = null, timer = null, quiet = false;

const read = (k) => { try { return JSON.parse(localStorage.getItem('blockey.' + k)); } catch { return null; } };
const write = (k, v) => { try { v == null ? localStorage.removeItem('blockey.' + k) : localStorage.setItem('blockey.' + k, JSON.stringify(v)); } catch { /* privé */ } };
const localData = () => Object.fromEntries(KEYS.map((k) => [k, read(k)]));

// Efface la progression de ce téléphone (à la déconnexion).
export function clearLocal() {
  for (const k of [...KEYS, 'seenUnlocks']) localStorage.removeItem('blockey.' + k);
}

// Fusion : le plus haut niveau, les meilleures étoiles, la série la plus récente, le style du compte.
function merge(a = {}, b = {}) {
  const camp = { ...(a.campaign || {}) };
  for (const [k, v] of Object.entries(b.campaign || {})) camp[k] = Math.max(camp[k] || 0, v);
  const da = a.daily, db = b.daily;
  const daily = da || db ? {
    ...(!da ? db : !db ? da : (db.last || '') > (da.last || '') ? db : da),
    best: Math.max(da?.best || 0, db?.best || 0),
    done: { ...(da?.done || {}), ...(db?.done || {}) },
  } : null;
  return {
    xp: Math.max(a.xp || 0, b.xp || 0),
    campaign: camp,
    daily,
    stats: { played: Math.max(a.stats?.played || 0, b.stats?.played || 0), won: Math.max(a.stats?.won || 0, b.stats?.won || 0) },
    look: b.look || a.look || null,
    tutorial: a.tutorial || b.tutorial || null,
    quests: mergeQuests(a.quests, b.quests),
    puzzles: [...new Set([...(a.puzzles || []), ...(b.puzzles || [])])].sort((x, y) => x - y),
  };
}
function mergeQuests(a, b) {
  if (!a || !b) return a || b || null;
  if (a.day !== b.day) return a.day > b.day ? a : b;
  const n = { ...a.n };
  for (const [k, v] of Object.entries(b.n || {})) n[k] = Math.max(n[k] || 0, v);
  return { day: a.day, n };
}

// Connexion : récupère la sauvegarde du compte, la fusionne avec ce téléphone, renvoie le tout en ligne.
export async function start(userId) {
  uid = userId;
  const sb = await client();
  const { data, error } = await sb.from('progress').select('data').eq('user_id', uid).maybeSingle();
  if (error) throw error;
  const merged = merge(localData(), data?.data || {});
  quiet = true;
  for (const k of KEYS) write(k, merged[k]);
  quiet = false;
  await push();
}

export function stop() { uid = null; clearTimeout(timer); timer = null; }

// Appelée à chaque sauvegarde locale : on envoie peu après, en regroupant les changements.
export function changed(key) {
  if (!uid || quiet || !KEYS.includes(key)) return;
  clearTimeout(timer);
  timer = setTimeout(push, 1500);
}

export async function push() {
  clearTimeout(timer);
  timer = null;
  if (!uid) return;
  const sb = await client();
  const { error } = await sb.from('progress').upsert({ user_id: uid, data: localData(), updated_at: new Date().toISOString() });
  if (error) throw error;
}

// Envoie ce qui reste avant que l'appli passe en arrière-plan.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && timer) push().catch(() => {});
});
