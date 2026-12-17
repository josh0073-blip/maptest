-- Cloud sync schema for the Farmers Market Vendor Map (Supabase / Postgres).
-- Already applied to the project; kept here so it can be recreated.
-- Anyone can READ map_slots. Writes only go through save_slot(), which checks the edit passphrase.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.map_slots (
  slot text primary key check (slot in ('saturday','sunday','other')),
  data jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text
);

create table if not exists public.edit_key (
  id int primary key default 1 check (id = 1),
  hash text not null,
  failed_attempts int not null default 0,
  locked_until timestamptz
);

alter table public.map_slots enable row level security;
alter table public.edit_key enable row level security;

drop policy if exists "anyone can read map slots" on public.map_slots;
create policy "anyone can read map slots" on public.map_slots for select to anon, authenticated using (true);

revoke all on public.edit_key from anon, authenticated;
revoke insert, update, delete on public.map_slots from anon, authenticated;
grant select on public.map_slots to anon, authenticated;

create or replace function public.private_check_key(p_key text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare r public.edit_key%rowtype;
begin
  select * into r from public.edit_key where id = 1 for update;
  if not found then return 'no_key'; end if;
  if r.locked_until is not null and r.locked_until > now() then return 'locked'; end if;
  if r.hash = crypt(coalesce(p_key, ''), r.hash) then
    update public.edit_key set failed_attempts = 0, locked_until = null where id = 1;
    return 'ok';
  end if;
  if r.failed_attempts + 1 >= 8 then
    update public.edit_key set failed_attempts = 0, locked_until = now() + interval '15 minutes' where id = 1;
  else
    update public.edit_key set failed_attempts = r.failed_attempts + 1 where id = 1;
  end if;
  return 'bad_key';
end $$;
revoke all on function public.private_check_key(text) from public, anon, authenticated;

create or replace function public.has_edit_key() returns boolean
language sql security definer set search_path = public as $$
  select exists (select 1 from public.edit_key where id = 1)
$$;

create or replace function public.claim_edit_key(p_new text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if p_new is null or length(p_new) < 6 then return jsonb_build_object('ok', false, 'error', 'too_short'); end if;
  if exists (select 1 from public.edit_key where id = 1) then return jsonb_build_object('ok', false, 'error', 'already_set'); end if;
  insert into public.edit_key (id, hash) values (1, crypt(p_new, gen_salt('bf')));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.check_edit_key(p_key text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare s text;
begin
  s := public.private_check_key(p_key);
  return jsonb_build_object('ok', s = 'ok', 'error', case when s = 'ok' then null else s end);
end $$;

create or replace function public.change_edit_key(p_old text, p_new text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare s text;
begin
  if p_new is null or length(p_new) < 6 then return jsonb_build_object('ok', false, 'error', 'too_short'); end if;
  s := public.private_check_key(p_old);
  if s <> 'ok' then return jsonb_build_object('ok', false, 'error', s); end if;
  update public.edit_key set hash = crypt(p_new, gen_salt('bf')) where id = 1;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.save_slot(p_key text, p_slot text, p_data jsonb, p_base timestamptz default null, p_force boolean default false, p_device text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare s text; cur timestamptz; stamp timestamptz := now();
begin
  s := public.private_check_key(p_key);
  if s <> 'ok' then return jsonb_build_object('ok', false, 'error', s); end if;
  if p_slot not in ('saturday','sunday','other') then return jsonb_build_object('ok', false, 'error', 'bad_slot'); end if;
  if p_data is null or length(p_data::text) > 8000000 then return jsonb_build_object('ok', false, 'error', 'too_large'); end if;
  select updated_at into cur from public.map_slots where slot = p_slot for update;
  if found and not p_force and (p_base is null or p_base <> cur) then
    return jsonb_build_object('ok', false, 'error', 'conflict', 'updated_at', cur);
  end if;
  insert into public.map_slots (slot, data, updated_at, updated_by) values (p_slot, p_data, stamp, p_device)
  on conflict (slot) do update set data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  return jsonb_build_object('ok', true, 'updated_at', stamp);
end $$;

grant execute on function public.has_edit_key() to anon, authenticated;
grant execute on function public.claim_edit_key(text) to anon, authenticated;
grant execute on function public.check_edit_key(text) to anon, authenticated;
grant execute on function public.change_edit_key(text, text) to anon, authenticated;
grant execute on function public.save_slot(text, text, jsonb, timestamptz, boolean, text) to anon, authenticated;
