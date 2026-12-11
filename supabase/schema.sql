-- Blockey : comptes, file d'attente et parties classées.
-- À coller en entier dans Supabase > SQL Editor, puis « Run ». On peut le relancer sans risque.
--
-- Tout se décide ici, côté serveur : chaque coup est vérifié avec les mêmes règles que js/engine.js,
-- les pendules sont tenues par la base et l'Elo n'est modifiable que par ces fonctions.
-- Le classé se joue en Face à face, 5 minutes par joueur + 3 secondes par coup.

-- ---------- Tables ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  username text not null,
  elo int not null default 1200,
  games int not null default 0,
  wins int not null default 0,
  created_at timestamptz not null default now(),
  constraint username_format check (username ~ '^[A-Za-z0-9_-]{3,16}$')
);
create unique index if not exists profiles_username_lower on public.profiles (lower(username));
create index if not exists profiles_elo on public.profiles (elo desc) where games > 0;

create table if not exists public.queue (
  user_id uuid primary key references public.profiles on delete cascade,
  elo int not null,
  joined_at timestamptz not null default now(),
  seen_at timestamptz not null default now()
);

create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  p0 uuid not null references public.profiles on delete cascade,
  p1 uuid not null references public.profiles on delete cascade,
  state jsonb not null,
  status text not null default 'playing',
  winner int,
  reason text,
  clock int[] not null default array[300000, 300000],
  moved_at timestamptz not null default now(),
  elo_before int[] not null,
  elo_delta int[],
  created_at timestamptz not null default now(),
  ended_at timestamptz
);
create index if not exists games_p0_playing on public.games (p0) where status = 'playing';
create index if not exists games_p1_playing on public.games (p1) where status = 'playing';

alter table public.profiles enable row level security;
alter table public.queue enable row level security;
alter table public.games enable row level security;
drop policy if exists "profils lisibles" on public.profiles;
create policy "profils lisibles" on public.profiles for select using (true);
drop policy if exists "parties lisibles" on public.games;
create policy "parties lisibles" on public.games for select using (true);
-- Aucune politique d'écriture : on ne modifie rien directement, seulement via les fonctions ci-dessous.

-- Les changements de partie sont envoyés en direct aux joueurs.
do $$ begin
  alter publication supabase_realtime add table public.games;
exception when duplicate_object then null; end $$;

-- ---------- Création du profil à l'inscription ----------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, username) values (new.id, new.raw_user_meta_data->>'username');
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.username_free(name text) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from profiles where lower(username) = lower(name));
$$;

-- ---------- Règles (copie de js/engine.js) ----------
create or replace function public.bk_walls(s jsonb) returns text[]
language sql immutable as $$
  select coalesce(array_agg((w->>'o') || (w->>'r') || ',' || (w->>'c')), '{}')
  from jsonb_array_elements(s->'walls') w;
$$;

create or replace function public.bk_blocked(ws text[], r1 int, c1 int, r2 int, c2 int) returns boolean
language plpgsql immutable as $$
begin
  if r2 = r1 + 1 then return ('h' || r1 || ',' || c1) = any(ws) or ('h' || r1 || ',' || (c1 - 1)) = any(ws); end if;
  if r2 = r1 - 1 then return ('h' || r2 || ',' || c1) = any(ws) or ('h' || r2 || ',' || (c1 - 1)) = any(ws); end if;
  if c2 = c1 + 1 then return ('v' || r1 || ',' || c1) = any(ws) or ('v' || (r1 - 1) || ',' || c1) = any(ws); end if;
  if c2 = c1 - 1 then return ('v' || r1 || ',' || c2) = any(ws) or ('v' || (r1 - 1) || ',' || c2) = any(ws); end if;
  return true;
end $$;

create or replace function public.bk_at_goal(goal jsonb, r int, c int) returns boolean
language sql immutable as $$
  select case when goal->>'type' = 'row' then r = (goal->>'row')::int
              else r = (goal->>'r')::int and c = (goal->>'c')::int end;
$$;

-- Longueur du plus court chemin vers l'objectif (pions ignorés), -1 si impossible.
create or replace function public.bk_dist(ws text[], n int, r0 int, c0 int, goal jsonb) returns int
language plpgsql immutable as $$
declare
  seen boolean[] := array_fill(false, array[n * n]);
  q int[] := array[r0 * n + c0];
  dq int[] := array[0];
  dr int[] := array[-1, 1, 0, 0];
  dc int[] := array[0, 0, -1, 1];
  h int := 1; cur int; r int; c int; nr int; nc int; d int; k int;
begin
  seen[r0 * n + c0 + 1] := true;
  while h <= array_length(q, 1) loop
    cur := q[h]; d := dq[h]; h := h + 1;
    r := cur / n; c := cur % n;
    if public.bk_at_goal(goal, r, c) then return d; end if;
    for k in 1..4 loop
      nr := r + dr[k]; nc := c + dc[k];
      if nr < 0 or nc < 0 or nr >= n or nc >= n then continue; end if;
      if seen[nr * n + nc + 1] or public.bk_blocked(ws, r, c, nr, nc) then continue; end if;
      seen[nr * n + nc + 1] := true;
      q := q || (nr * n + nc);
      dq := dq || (d + 1);
    end loop;
  end loop;
  return -1;
end $$;

create or replace function public.bk_taken(s jsonb, i int, r int, c int) returns boolean
language sql immutable as $$
  select exists (
    select 1 from jsonb_array_elements(s->'players') with ordinality p(v, k)
    where k - 1 <> i and (v->>'r')::int = r and (v->>'c')::int = c);
$$;

-- Le joueur i peut-il aller en (tr, tc) ? Pas simple, saut tout droit, ou en diagonale si le saut est bloqué.
create or replace function public.bk_can_move(s jsonb, i int, tr int, tc int) returns boolean
language plpgsql immutable as $$
declare
  n int := (s->>'size')::int;
  ws text[] := public.bk_walls(s);
  mr int := (s->'players'->i->>'r')::int;
  mc int := (s->'players'->i->>'c')::int;
  dr int[] := array[-1, 1, 0, 0];
  dc int[] := array[0, 0, -1, 1];
  pr int[]; pc int[];
  k int; j int; r int; c int; jr int; jc int; sr int; sc int;
begin
  if tr is null or tc is null then return false; end if;
  for k in 1..4 loop
    r := mr + dr[k]; c := mc + dc[k];
    if r < 0 or c < 0 or r >= n or c >= n or public.bk_blocked(ws, mr, mc, r, c) then continue; end if;
    if not public.bk_taken(s, i, r, c) then
      if r = tr and c = tc then return true; end if;
      continue;
    end if;
    jr := r + dr[k]; jc := c + dc[k];
    if jr >= 0 and jc >= 0 and jr < n and jc < n
       and not public.bk_blocked(ws, r, c, jr, jc) and not public.bk_taken(s, i, jr, jc) then
      if jr = tr and jc = tc then return true; end if;
      continue;
    end if;
    if dr[k] <> 0 then pr := array[0, 0]; pc := array[-1, 1]; else pr := array[-1, 1]; pc := array[0, 0]; end if;
    for j in 1..2 loop
      sr := r + pr[j]; sc := c + pc[j];
      if sr = tr and sc = tc and sr >= 0 and sc >= 0 and sr < n and sc < n
         and not public.bk_blocked(ws, r, c, sr, sc) and not public.bk_taken(s, i, sr, sc) then
        return true;
      end if;
    end loop;
  end loop;
  return false;
end $$;

-- null si le mur est autorisé, sinon la raison.
create or replace function public.bk_wall_problem(s jsonb, i int, r int, c int, o text) returns text
language plpgsql immutable as $$
declare
  n int := (s->>'size')::int;
  ws text[] := public.bk_walls(s);
  p jsonb;
begin
  if (s->'players'->i->>'walls')::int <= 0 then return 'Plus de murs disponibles'; end if;
  if r is null or c is null or r < 0 or c < 0 or r > n - 2 or c > n - 2 then return 'Hors du plateau'; end if;
  if ('h' || r || ',' || c) = any(ws) or ('v' || r || ',' || c) = any(ws) then return 'Un mur croise déjà cet endroit'; end if;
  if o = 'h' and (('h' || r || ',' || (c - 1)) = any(ws) or ('h' || r || ',' || (c + 1)) = any(ws)) then return 'Chevauche un autre mur'; end if;
  if o = 'v' and (('v' || (r - 1) || ',' || c) = any(ws) or ('v' || (r + 1) || ',' || c) = any(ws)) then return 'Chevauche un autre mur'; end if;
  ws := ws || (o || r || ',' || c);
  for p in select * from jsonb_array_elements(s->'players') loop
    if public.bk_dist(ws, n, (p->>'r')::int, (p->>'c')::int, p->'goal') < 0 then
      return 'Ce mur enfermerait ' || (p->>'name');
    end if;
  end loop;
  return null;
end $$;

-- ---------- Parties ----------
create or replace function public.bk_game(gid uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(g) || jsonb_build_object('now', clock_timestamp()) from games g where g.id = gid;
$$;

create or replace function public.get_game(gid uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select public.bk_game(gid);
$$;

-- Termine la partie et met à jour l'Elo des deux joueurs. Réservée aux autres fonctions.
create or replace function public.bk_finish(gid uuid, w int, why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  g games; a profiles; b profiles;
  ea float; s0 float; ka int; kb int; d0 int; d1 int;
begin
  select * into g from games where id = gid for update;
  if g.status <> 'playing' then return public.bk_game(gid); end if;
  select * into a from profiles where id = g.p0 for update;
  select * into b from profiles where id = g.p1 for update;
  ea := 1 / (1 + power(10, (b.elo - a.elo) / 400.0));
  s0 := case when w = 0 then 1 else 0 end;
  ka := case when a.games < 10 then 48 else 32 end;   -- les nouveaux bougent plus vite
  kb := case when b.games < 10 then 48 else 32 end;
  d0 := round(ka * (s0 - ea));
  d1 := round(kb * ((1 - s0) - (1 - ea)));
  update profiles set elo = greatest(100, elo + d0), games = games + 1, wins = wins + (w = 0)::int where id = a.id;
  update profiles set elo = greatest(100, elo + d1), games = games + 1, wins = wins + (w = 1)::int where id = b.id;
  update games set status = 'done', winner = w, reason = why, ended_at = now(),
    elo_delta = array[d0, d1], state = jsonb_set(state, '{winner}', to_jsonb(w))
  where id = gid;
  return public.bk_game(gid);
end $$;
revoke execute on function public.bk_finish(uuid, int, text) from public, anon, authenticated;

create or replace function public.play_move(gid uuid, action jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  g games; s jsonb; me int; n int; r int; c int; o text; why text;
  uid uuid := auth.uid();
  t timestamptz := clock_timestamp();
  clk int[]; left_ms int;
begin
  select * into g from games where id = gid for update;
  if not found then raise exception 'Partie introuvable'; end if;
  if g.status <> 'playing' then raise exception 'La partie est terminée'; end if;
  s := g.state;
  me := (s->>'turn')::int;
  n := (s->>'size')::int;
  if uid is distinct from (case when me = 0 then g.p0 else g.p1 end) then raise exception 'Ce n’est pas ton tour'; end if;

  clk := g.clock;
  left_ms := clk[me + 1] - (extract(epoch from (t - g.moved_at)) * 1000)::int;
  if left_ms <= 0 then return public.bk_finish(gid, 1 - me, 'time'); end if;

  r := (action->>'r')::int;
  c := (action->>'c')::int;
  if action->>'type' = 'move' then
    if not public.bk_can_move(s, me, r, c) then raise exception 'Déplacement impossible'; end if;
    s := jsonb_set(s, array['players', me::text, 'r'], to_jsonb(r));
    s := jsonb_set(s, array['players', me::text, 'c'], to_jsonb(c));
    s := jsonb_set(s, '{last}', jsonb_build_object('type', 'move', 'r', r, 'c', c, 'by', me));
  elsif action->>'type' = 'wall' then
    o := case when action->>'o' = 'v' then 'v' else 'h' end;
    why := public.bk_wall_problem(s, me, r, c, o);
    if why is not null then raise exception '%', why; end if;
    s := jsonb_set(s, '{walls}', (s->'walls') || jsonb_build_array(jsonb_build_object('r', r, 'c', c, 'o', o, 'p', me)));
    s := jsonb_set(s, array['players', me::text, 'walls'], to_jsonb((s->'players'->me->>'walls')::int - 1));
    s := jsonb_set(s, '{last}', jsonb_build_object('type', 'wall', 'r', r, 'c', c, 'o', o, 'by', me));
  else
    raise exception 'Action inconnue';
  end if;

  s := jsonb_set(s, '{ply}', to_jsonb((s->>'ply')::int + 1));
  clk[me + 1] := left_ms + 3000;
  if action->>'type' = 'move' and public.bk_at_goal(s->'players'->me->'goal', r, c) then
    update games set state = s, clock = clk, moved_at = t where id = gid;
    return public.bk_finish(gid, me, 'goal');
  end if;
  s := jsonb_set(s, '{turn}', to_jsonb(1 - me));
  update games set state = s, clock = clk, moved_at = t where id = gid;
  return public.bk_game(gid);
end $$;

create or replace function public.resign(gid uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g games;
begin
  select * into g from games where id = gid;
  if auth.uid() = g.p0 then return public.bk_finish(gid, 1, 'resign'); end if;
  if auth.uid() = g.p1 then return public.bk_finish(gid, 0, 'resign'); end if;
  raise exception 'Tu ne joues pas cette partie';
end $$;

-- Un joueur réclame la victoire quand la pendule de celui qui doit jouer est tombée.
create or replace function public.claim_timeout(gid uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g games; me int;
begin
  select * into g from games where id = gid for update;
  if not found then raise exception 'Partie introuvable'; end if;
  if auth.uid() is distinct from g.p0 and auth.uid() is distinct from g.p1 then raise exception 'Tu ne joues pas cette partie'; end if;
  if g.status = 'playing' then
    me := (g.state->>'turn')::int;
    if g.clock[me + 1] - (extract(epoch from (clock_timestamp() - g.moved_at)) * 1000)::int <= 0 then
      return public.bk_finish(gid, 1 - me, 'time');
    end if;
  end if;
  return public.bk_game(gid);
end $$;

create or replace function public.my_game() returns uuid
language sql stable security definer set search_path = public as $$
  select id from games where status = 'playing' and (p0 = auth.uid() or p1 = auth.uid())
  order by created_at desc limit 1;
$$;

-- Appelée toutes les 2 secondes pendant la recherche : renvoie la partie dès qu'un adversaire est trouvé.
create or replace function public.find_match() returns uuid
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid(); gid uuid; me profiles; opp queue; them profiles; a profiles; b profiles;
begin
  if uid is null then raise exception 'Connecte-toi pour jouer en classé'; end if;
  perform pg_advisory_xact_lock(4242);   -- une seule mise en relation à la fois
  gid := public.my_game();
  if gid is not null then delete from queue where user_id = uid; return gid; end if;
  select * into me from profiles where id = uid;
  delete from queue where seen_at < now() - interval '15 seconds';
  -- L'adversaire le plus proche en Elo ; l'écart toléré grandit avec l'attente.
  select * into opp from queue q
  where q.user_id <> uid
    and abs(q.elo - me.elo) <= 200 + 20 * extract(epoch from now() - q.joined_at)
  order by abs(q.elo - me.elo) limit 1;
  if found then
    delete from queue where user_id in (uid, opp.user_id);
    select * into them from profiles where id = opp.user_id;
    if random() < 0.5 then a := me; b := them; else a := them; b := me; end if;
    insert into games (p0, p1, elo_before, state) values (a.id, b.id, array[a.elo, b.elo], jsonb_build_object(
      'mode', 'classic', 'size', 9, 'walls', '[]'::jsonb, 'turn', 0, 'winner', 'null'::jsonb, 'ply', 0, 'last', 'null'::jsonb,
      'players', jsonb_build_array(
        jsonb_build_object('r', 8, 'c', 4, 'start', jsonb_build_object('r', 8, 'c', 4), 'goal', jsonb_build_object('type', 'row', 'row', 0),
          'name', a.username, 'color', '#D2553F', 'walls', 10),
        jsonb_build_object('r', 0, 'c', 4, 'start', jsonb_build_object('r', 0, 'c', 4), 'goal', jsonb_build_object('type', 'row', 'row', 8),
          'name', b.username, 'color', '#3C7DC2', 'walls', 10))))
    returning id into gid;
    return gid;
  end if;
  insert into queue (user_id, elo) values (uid, me.elo)
  on conflict (user_id) do update set seen_at = now(), elo = excluded.elo;
  return null;
end $$;

create or replace function public.leave_queue() returns void
language sql security definer set search_path = public as $$
  delete from queue where user_id = auth.uid();
$$;

-- ---------- Droits d'accès de l'API ----------
-- Lecture seule des profils et des parties ; tout le reste passe par les fonctions.
grant usage on schema public to anon, authenticated;
grant select on public.profiles, public.games to anon, authenticated;
revoke insert, update, delete on public.profiles, public.games, public.queue from anon, authenticated;
grant execute on function public.username_free(text), public.get_game(uuid) to anon, authenticated;
revoke execute on function public.play_move(uuid, jsonb), public.resign(uuid), public.claim_timeout(uuid),
  public.my_game(), public.find_match(), public.leave_queue() from public, anon;
revoke execute on function public.bk_finish(uuid, int, text) from public, anon, authenticated;
grant execute on function public.play_move(uuid, jsonb), public.resign(uuid), public.claim_timeout(uuid),
  public.my_game(), public.find_match(), public.leave_queue() to authenticated;

-- ---------- Sauvegarde de la progression (niveau, parcours, défi du jour, Atelier) ----------
create table if not exists public.progress (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.progress enable row level security;
drop policy if exists "progress_select_own" on public.progress;
drop policy if exists "progress_insert_own" on public.progress;
drop policy if exists "progress_update_own" on public.progress;
create policy "progress_select_own" on public.progress for select to authenticated using (auth.uid() = user_id);
create policy "progress_insert_own" on public.progress for insert to authenticated with check (auth.uid() = user_id);
create policy "progress_update_own" on public.progress for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
revoke all on public.progress from public, anon;
grant select, insert, update on public.progress to authenticated;

-- ---------- Comptes admin (ajoutés à la main depuis le tableau de bord) ----------
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.admins enable row level security;
drop policy if exists "admins_select_own" on public.admins;
create policy "admins_select_own" on public.admins for select to authenticated using (auth.uid() = user_id);
revoke all on public.admins from public, anon;
grant select on public.admins to authenticated;
-- Pour rendre un compte admin :
-- insert into public.admins (user_id) select id from public.profiles where username = 'TON_PSEUDO';
-- ---------- Amis et défis directs ----------
create table if not exists public.friends (
  user_id uuid not null references public.profiles(id) on delete cascade,   -- celui qui demande
  friend_id uuid not null references public.profiles(id) on delete cascade, -- celui qui reçoit
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  primary key (user_id, friend_id),
  check (user_id <> friend_id)
);
alter table public.friends enable row level security;
drop policy if exists "amis_lire" on public.friends;
create policy "amis_lire" on public.friends for select to authenticated using (auth.uid() in (user_id, friend_id));
drop policy if exists "amis_demander" on public.friends;
create policy "amis_demander" on public.friends for insert to authenticated with check (user_id = auth.uid() and status = 'pending');
drop policy if exists "amis_accepter" on public.friends;
create policy "amis_accepter" on public.friends for update to authenticated using (friend_id = auth.uid()) with check (friend_id = auth.uid() and status = 'accepted');
drop policy if exists "amis_retirer" on public.friends;
create policy "amis_retirer" on public.friends for delete to authenticated using (auth.uid() in (user_id, friend_id));
revoke all on public.friends from public, anon;
grant select, insert, update, delete on public.friends to authenticated;

create table if not exists public.challenges (
  id uuid primary key default gen_random_uuid(),
  from_id uuid not null references public.profiles(id) on delete cascade,
  to_id uuid not null references public.profiles(id) on delete cascade,
  code text not null check (code ~ '^[A-Z0-9]{5}$'),
  created_at timestamptz not null default now()
);
alter table public.challenges enable row level security;
drop policy if exists "defis_lire" on public.challenges;
create policy "defis_lire" on public.challenges for select to authenticated using (auth.uid() in (from_id, to_id));
drop policy if exists "defis_lancer" on public.challenges;
create policy "defis_lancer" on public.challenges for insert to authenticated with check (
  from_id = auth.uid() and exists (
    select 1 from public.friends f where f.status = 'accepted'
      and ((f.user_id = from_id and f.friend_id = to_id) or (f.user_id = to_id and f.friend_id = from_id))));
drop policy if exists "defis_retirer" on public.challenges;
create policy "defis_retirer" on public.challenges for delete to authenticated using (auth.uid() in (from_id, to_id));
revoke all on public.challenges from public, anon;
grant select, insert, delete on public.challenges to authenticated;
