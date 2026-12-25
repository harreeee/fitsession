// Test database at the state of production after V3.2 milestone 1. Synthetic data only.
const fs = require('node:fs');
const crypto = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');

const read = (f) => fs.readFileSync(f, 'utf8');
const M = 'supabase/migrations/';
const id = () => crypto.randomUUID();

exports.read = read;
exports.M = M;
/** Client A belongs to ptA and ncA; client B to nobody. `gone` is a deactivated coach. */
exports.withFoundation = async () => {
  const u = { admin: id(), manager: id(), ptA: id(), ptB: id(), ncA: id(), ncB: id(), clientA: id(), clientB: id(), gone: id() };
  const c = { A: id(), B: id() };
  const db = new PGlite();
  await db.exec(read('tests/base-schema.sql'));
  await db.exec("create or replace function auth.jwt() returns jsonb language sql stable as $$select '{}'::jsonb$$;");
  await db.exec(read(M + '20260907202306_core_booking_repair.sql'));
  await db.exec("create or replace function public.current_user_role() returns text language sql stable security definer set search_path='' as $$select role from public.profiles where id=auth.uid()$$;");
  // Reproduces the production state that the migration must repair.
  await db.exec(`
    alter table profiles add column if not exists phone text;
    alter table profiles enable row level security;
    create policy "Authenticated users can read basic profiles" on profiles for select to authenticated using (true);
    create policy "Authenticated users can read profiles" on profiles for select to authenticated using (true);
    create policy profiles_select_own on profiles for select to authenticated using (id = auth.uid());
    create policy admin_manager_can_read_profiles on profiles for select to authenticated using (public.current_user_role() in ('admin','manager'));
    create policy profiles_update_own on profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
    grant select, update on profiles to authenticated;
    grant all on all tables in schema public to anon;
    create table nutrition_client_status(client_id uuid primary key, next_follow_at timestamptz, nutrition_coach_id uuid);
    create table nutrition_follow_logs(id uuid primary key default gen_random_uuid(), follow_date date);
    create function public.staff_update_client_note(p_client_id uuid, p_client_note text) returns void language plpgsql security definer set search_path=public as $f$
    begin if public.current_user_role() not in ('admin','trainer','nutrition_coach') then raise exception 'Not allowed'; end if;
      update clients set client_note=p_client_note where id=p_client_id; end $f$;
    create function public.convert_lead_to_client(p_lead_id uuid) returns uuid language plpgsql security definer set search_path=public as $f$
    declare v_role text; v_id uuid; begin
      select role into v_role from profiles where id=auth.uid();
      if v_role not in ('admin', 'manager') then raise exception 'You do not have permission to convert leads.'; end if;
      insert into clients(full_name,qr_token) select full_name, gen_random_uuid()::text from leads where id=p_lead_id returning id into v_id; return v_id; end $f$;
    create function public.rotate_staff_checkin_code(p_label text) returns text language plpgsql security definer set search_path=public as $f$
    declare v_role text; begin select role into v_role from profiles where id=auth.uid();
      if v_role <> 'admin' then raise exception 'Only Admin can rotate the daily work QR code.'; end if; return p_label; end $f$;
  `);
  await db.exec(read('tests/production-policies.sql'));
  await db.exec(read(M + '20261223120000_workout_library.sql'));
  await db.exec(read(M + '20261223140000_progress_tracking.sql'));
  await db.exec(read(M + '20261223160000_meal_logging.sql'));
  await db.exec(`
    create schema if not exists storage;
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner_id text);
    alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql immutable as $f$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $f$;
    grant usage on schema storage to authenticated, anon;
    grant select, insert, update, delete on storage.objects to authenticated;
  `);
  await db.exec(read(M + '20261225090000_v32_m1_hotfix.sql'));
  await db.exec(read(M + '20261225100000_v32_m1_foundation.sql'));
  const roles = { admin: 'admin', manager: 'manager', ptA: 'trainer', ptB: 'trainer', ncA: 'nutrition_coach', ncB: 'nutrition_coach', clientA: 'client', clientB: 'client', gone: 'deactivated' };
  for (const [k, v] of Object.entries(u)) await db.query('insert into profiles(id,role,full_name,email) values($1,$2,$3,$4)', [v, roles[k], k, `${k}@example.test`]);
  await db.query("insert into clients(id,profile_id,full_name,qr_token,assigned_trainer_id,assigned_nutrition_coach_id) values($1,$2,'A','qa',$3,$4),($5,$6,'B','qb',null,null)", [c.A, u.clientA, u.ptA, u.ncA, c.B, u.clientB]);
  const as = async (who) => {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [who ? u[who] : '']);
    if (who) await db.exec('set role authenticated');
  };
  const rows = async (q, p = []) => (await db.query(q, p)).rows;
  return { db, u, c, as, rows };
};
