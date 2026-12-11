// Amis et défis directs (comptes Blockey). Tout passe par Supabase, protégé par les règles d'accès des tables.
import { client } from './ranked.js';

async function me() {
  const sb = await client();
  const { data: { session } } = await sb.auth.getSession();
  if (!session) throw new Error('Connecte-toi pour avoir des amis');
  return { sb, uid: session.user.id };
}
async function names(sb, ids) {
  if (!ids.length) return {};
  const { data } = await sb.from('profiles').select('id, username').in('id', ids);
  return Object.fromEntries((data || []).map((p) => [p.id, p.username]));
}

// Amis acceptés, demandes reçues et demandes envoyées.
export async function list() {
  const { sb, uid } = await me();
  const { data, error } = await sb.from('friends').select('user_id, friend_id, status');
  if (error) throw error;
  const other = (r) => (r.user_id === uid ? r.friend_id : r.user_id);
  const nm = await names(sb, [...new Set((data || []).map(other))]);
  const row = (r) => ({ id: other(r), username: nm[other(r)] || '?' });
  const byName = (a, b) => a.username.localeCompare(b.username);
  return {
    friends: data.filter((r) => r.status === 'accepted').map(row).sort(byName),
    incoming: data.filter((r) => r.status === 'pending' && r.friend_id === uid).map(row),
    outgoing: data.filter((r) => r.status === 'pending' && r.user_id === uid).map(row),
  };
}

export async function request(pseudo) {
  const { sb, uid } = await me();
  const clean = String(pseudo || '').trim();
  if (!clean) throw new Error('Écris le pseudo de ton ami');
  // ilike sans joker = égalité sans tenir compte des majuscules.
  const { data: found } = await sb.from('profiles').select('id, username').ilike('username', clean.replace(/[\\%_]/g, (c) => '\\' + c)).maybeSingle();
  if (!found) throw new Error(`Aucun joueur ne s’appelle « ${clean} »`);
  if (found.id === uid) throw new Error('C’est toi !');
  // Il m'a déjà demandé : j'accepte directement.
  const { data: back } = await sb.from('friends').select('status').eq('user_id', found.id).eq('friend_id', uid).maybeSingle();
  if (back) { await accept(found.id); return { username: found.username, accepted: true }; }
  const { error } = await sb.from('friends').insert({ user_id: uid, friend_id: found.id });
  if (error) throw new Error(error.code === '23505' ? 'Demande déjà envoyée' : 'Demande impossible pour le moment');
  return { username: found.username, accepted: false };
}

export async function accept(id) {
  const { sb, uid } = await me();
  const { error } = await sb.from('friends').update({ status: 'accepted' }).eq('user_id', id).eq('friend_id', uid);
  if (error) throw error;
}

export async function remove(id) {
  const { sb, uid } = await me();
  await sb.from('friends').delete().eq('user_id', uid).eq('friend_id', id);
  await sb.from('friends').delete().eq('user_id', id).eq('friend_id', uid);
}

// Défi : on envoie à l'ami le code de la salle qu'on vient d'ouvrir.
export async function challenge(id, code) {
  const { sb, uid } = await me();
  const { error } = await sb.from('challenges').insert({ from_id: uid, to_id: id, code });
  if (error) throw new Error('Défi impossible : vous devez être amis');
}

// Défis reçus de moins de 10 minutes.
export async function incoming() {
  const { sb, uid } = await me();
  const since = new Date(Date.now() - 10 * 60e3).toISOString();
  const { data, error } = await sb.from('challenges').select('id, from_id, code, created_at').eq('to_id', uid).gt('created_at', since).order('created_at');
  if (error) throw error;
  const nm = await names(sb, [...new Set(data.map((c) => c.from_id))]);
  return data.map((c) => ({ ...c, username: nm[c.from_id] || 'Un ami' }));
}

export async function dismiss(id) { const { sb } = await me(); await sb.from('challenges').delete().eq('id', id); }
// Mes défis envoyés : on les retire quand la partie commence ou qu'on quitte la salle.
export async function clearSent() {
  try { const { sb, uid } = await me(); await sb.from('challenges').delete().eq('from_id', uid); } catch { /* hors ligne */ }
}
