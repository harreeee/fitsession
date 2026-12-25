-- Document centre: what FxA has learned with its clients, as articles or PDF files.
--
-- Additive; needs 20261225100000_v32_m1_foundation (view and edit rights per client).
--   audience library : every active client can read it
--   audience shared  : only staff, and the clients it was sent to
-- Nutrition coaches and admins run the library. PTs add documents and send them to their own
-- clients; publishing to everyone stays with the nutrition team.

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  topic text not null check (topic in ('nutrition', 'meal_prep', 'training', 'recovery', 'mindset', 'other')),
  language text not null default 'en' check (language in ('vi', 'en')),
  summary text check (summary is null or char_length(summary) <= 500),
  body text check (body is null or char_length(body) <= 20000),
  -- What worked in practice at FxA. Shown to clients: no names or personal details.
  experience text check (experience is null or char_length(experience) <= 2000),
  source text check (source is null or char_length(source) <= 300),
  file_path text unique check (file_path is null or file_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.pdf$'),
  file_name text check (file_name is null or char_length(file_name) <= 200),
  file_size integer check (file_size is null or file_size between 1 and 20971520),
  audience text not null default 'shared' check (audience in ('library', 'shared')),
  status text not null default 'active' check (status in ('active', 'archived')),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (file_path is not null or char_length(btrim(coalesce(body, ''))) > 0),
  check ((file_path is null) = (file_name is null))
);
create index if not exists documents_status_idx on public.documents (status, audience, updated_at desc);

create table if not exists public.document_shares (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  message text check (message is null or char_length(message) <= 500),
  sent_by uuid references public.profiles(id) on delete set null,
  sent_at timestamptz not null default now(),
  opened_at timestamptz,
  unique (document_id, client_id)
);
create index if not exists document_shares_client_idx on public.document_shares (client_id, sent_at desc);

create or replace function fxa_private.document_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null then
    new.updated_by := auth.uid();
    if tg_op = 'INSERT' then
      new.created_by := auth.uid();
    else
      new.created_by := old.created_by;
      new.created_at := old.created_at;
    end if;
    -- A document can only point at a file its editor uploaded.
    if new.file_path is not null and (tg_op = 'INSERT' or new.file_path is distinct from old.file_path)
      and split_part(new.file_path, '/', 1) <> auth.uid()::text then
      raise exception 'Upload the file again.';
    end if;
  end if;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;
drop trigger if exists documents_guard on public.documents;
create trigger documents_guard before insert or update on public.documents for each row execute function fxa_private.document_guard();
revoke all on function fxa_private.document_guard() from public, anon, authenticated;

alter table public.documents enable row level security;
alter table public.document_shares enable row level security;

drop policy if exists document_shares_read on public.document_shares;
drop policy if exists document_shares_undo on public.document_shares;
create policy document_shares_read on public.document_shares for select to authenticated
  using (public.fxa_is_own_client(client_id) or public.fxa_can_view_client(client_id));
-- Sent to the wrong person: the sender or an admin takes it back.
create policy document_shares_undo on public.document_shares for delete to authenticated
  using ((select public.current_user_role()) = 'admin'
    or (sent_by = auth.uid() and (select public.current_user_role()) in ('trainer', 'nutrition_coach')));

drop policy if exists documents_read on public.documents;
drop policy if exists documents_insert on public.documents;
drop policy if exists documents_update on public.documents;
create policy documents_read on public.documents for select to authenticated
  using ((select public.current_user_role()) in ('admin', 'manager', 'trainer', 'nutrition_coach')
    or (status = 'active' and (select public.current_user_role()) = 'client'
      and (audience = 'library' or exists (
        select 1 from public.document_shares s where s.document_id = documents.id and public.fxa_is_own_client(s.client_id)))));
create policy documents_insert on public.documents for insert to authenticated
  with check ((select public.current_user_role()) in ('admin', 'nutrition_coach')
    or ((select public.current_user_role()) = 'trainer' and audience = 'shared'));
create policy documents_update on public.documents for update to authenticated
  using ((select public.current_user_role()) in ('admin', 'nutrition_coach')
    or ((select public.current_user_role()) = 'trainer' and created_by = auth.uid() and audience = 'shared'))
  with check ((select public.current_user_role()) in ('admin', 'nutrition_coach')
    or ((select public.current_user_role()) = 'trainer' and created_by = auth.uid() and audience = 'shared'));

revoke all on public.documents, public.document_shares from anon, authenticated;
grant select, insert, update on public.documents to authenticated;
grant select, delete on public.document_shares to authenticated;
grant all on public.documents, public.document_shares to service_role;

-- Sends to clients the caller coaches (admins: any client). Sending again marks it as new.
create or replace function public.send_document(p_document_id uuid, p_client_ids uuid[], p_message text default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  v_ids uuid[] := array(select distinct x from unnest(p_client_ids) x where x is not null);
  v_count integer;
begin
  if coalesce(array_length(v_ids, 1), 0) not between 1 and 200 then
    raise exception 'Choose between 1 and 200 clients.';
  end if;
  if not exists (select 1 from public.documents d where d.id = p_document_id and d.status = 'active') then
    raise exception 'This document is not available.';
  end if;
  if exists (select 1 from unnest(v_ids) x where not public.fxa_can_coach_client(x)) then
    raise exception 'You are not assigned to every selected client.';
  end if;
  insert into public.document_shares (document_id, client_id, message, sent_by)
    select p_document_id, x, nullif(btrim(p_message), ''), v_uid from unnest(v_ids) x
    join public.clients c on c.id = x
  on conflict (document_id, client_id) do update
    set message = excluded.message, sent_by = excluded.sent_by, sent_at = now(), opened_at = null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- The client opened a document that was sent to them.
create or replace function public.mark_document_opened(p_document_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.document_shares s set opened_at = now()
  where s.document_id = p_document_id and s.opened_at is null and public.fxa_is_own_client(s.client_id);
$$;
revoke all on function public.send_document(uuid, uuid[], text), public.mark_document_opened(uuid) from public, anon;
grant execute on function public.send_document(uuid, uuid[], text), public.mark_document_opened(uuid) to authenticated, service_role;

-- Private PDF bucket: <uploader id>/<random>.pdf, 20 MB each. Skipped where storage is absent.
do $do$
begin
  if to_regclass('storage.buckets') is null then
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('documents', 'documents', false, 20971520, array['application/pdf'])
  on conflict (id) do nothing;
  if exists (select 1 from storage.buckets where id = 'documents' and public) then
    raise exception 'The documents bucket must be private.';
  end if;

  execute $p$drop policy if exists "Staff upload documents" on storage.objects$p$;
  execute $p$create policy "Staff upload documents" on storage.objects for insert to authenticated
    with check (bucket_id = 'documents' and (storage.foldername(name))[1] = auth.uid()::text
      and (select public.current_user_role()) in ('admin', 'trainer', 'nutrition_coach'))$p$;
  -- Row level security on documents decides: a client finds a row only for what they may read.
  execute $p$drop policy if exists "Readers open documents" on storage.objects$p$;
  execute $p$create policy "Readers open documents" on storage.objects for select to authenticated
    using (bucket_id = 'documents' and (
      exists (select 1 from public.documents d where d.file_path = objects.name)
      or ((storage.foldername(name))[1] = auth.uid()::text
        and (select public.current_user_role()) in ('admin', 'trainer', 'nutrition_coach'))))$p$;
  -- Only files no document uses any more (a failed or replaced upload).
  execute $p$drop policy if exists "Staff remove unused documents" on storage.objects$p$;
  execute $p$create policy "Staff remove unused documents" on storage.objects for delete to authenticated
    using (bucket_id = 'documents'
      and (select public.current_user_role()) in ('admin', 'trainer', 'nutrition_coach')
      and ((storage.foldername(name))[1] = auth.uid()::text or (select public.current_user_role()) in ('admin', 'nutrition_coach'))
      and not exists (select 1 from public.documents d where d.file_path = objects.name))$p$;
end
$do$;

-- First articles, from the FxA meal plan sheet. They start as 'shared' and unsent, so only
-- staff see them until a nutrition coach publishes them. Cooking temperatures: Health Canada.
insert into public.documents (id, title, topic, language, summary, body, source, audience)
values
('a1000000-0000-4000-8000-000000000001', 'Cách cân, nấu và trữ món ăn', 'meal_prep', 'vi', 'Cân sống hay chín, đong dầu, nhiệt độ nấu an toàn và cách nấu sẵn cho cả tuần.', 'Cân đúng trạng thái
(sống) là cân trước khi nấu, (chín) là cân sau khi nấu. Thịt nấu xong thường nhẹ đi khoảng 1/4.

Đong dầu bằng thìa
Đừng rót thẳng từ chai. Mỗi 5 g dầu (1 thìa cà phê) là khoảng 45 kcal.

Cách nấu nên ưu tiên
Luộc, hấp, áp chảo ít dầu, nướng hoặc nồi chiên không dầu. Hạn chế chiên ngập dầu; bỏ da và mỡ thừa.

Nêm nhạt
Bớt nước mắm, nước tương, hạt nêm; tăng vị bằng chanh, tỏi, gừng, sả, tiêu. Để nước sốt riêng và tính calo. Ăn phở, bún, canh thì chừa lại nước vì nhiều muối.

Nấu chín kỹ (đo ở giữa miếng thịt)
• Gia cầm cắt miếng hoặc xay: 74°C. Nguyên con: 82°C
• Thịt bò, heo, cừu xay: 71°C
• Thịt heo: 71°C
• Bít tết bò: ít nhất 63°C (tái vừa)
• Cá: 70°C. Tôm, cua, nghêu, sò: 74°C
• Món trứng: 74°C

Nấu sẵn
Cất tủ lạnh trong vòng 2 giờ, dùng trong 3–4 ngày, hâm lại tới 74°C. Để thịt sống riêng với đồ ăn ngay.', 'FxA meal plan; Health Canada safe cooking temperatures', 'shared'),
('a1000000-0000-4000-8000-000000000002', 'How to weigh, cook and store your food', 'meal_prep', 'en', 'Raw or cooked weight, measuring oil, safe cooking temperatures and prepping ahead.', 'Weigh it in the right state
(raw) means before cooking, (cooked) means after. Meat usually loses about a quarter of its weight when cooked.

Measure oil with a spoon
Do not pour from the bottle. Every 5 g of oil (1 teaspoon) is about 45 kcal.

Better ways to cook
Boil, steam, pan-fry with little oil, grill or air-fry. Keep deep-fried food for now and then; remove skin and visible fat.

Go light on salt
Use less fish sauce, soy sauce and seasoning powder. Add flavour with lime, garlic, ginger, lemongrass and pepper. Keep sauces on the side and count them. With pho, bun and soups, leave some broth: it holds a lot of salt.

Cook it through (measure in the thickest part)
• Poultry pieces or ground poultry: 74°C. Whole bird: 82°C
• Ground beef, pork or lamb: 71°C
• Pork: 71°C
• Beef steak: at least 63°C (medium-rare)
• Fish: 70°C. Shrimp, crab, clams, mussels: 74°C
• Egg dishes: 74°C

Meal prep
Refrigerate within 2 hours, eat within 3–4 days, reheat to 74°C. Keep raw meat away from ready-to-eat food.', 'FxA meal plan; Health Canada safe cooking temperatures', 'shared'),
('a1000000-0000-4000-8000-000000000003', 'Bảng đổi món cùng calo', 'nutrition', 'vi', 'Hết ức gà? Đổi sang tôm, cá hay đậu hũ mà vẫn giữ calo của bữa ăn.', 'Mỗi dòng là 1 phần. Bạn có thể đổi các món trong cùng một nhóm: calo tương đương, còn đạm, tinh bột và béo có thể khác nhau.

TINH BỘT, khoảng 125 kcal mỗi dòng
• Cơm trắng (chín): 95 g
• Cơm gạo lứt (chín): 110 g
• Bún / bánh phở (chín): 115 g
• Gạo nếp (khô): 34 g
• Bánh tráng khô: 34 g
• Khoai lang luộc bỏ vỏ: 165 g
• Khoai tây (sống): 160 g
• Khoai môn (chín): 90 g
• Bắp ngọt (sống): 145 g
• Yến mạch khô: 33 g
• Bánh mì nguyên cám: 50 g
• Bánh mì Việt Nam: 45 g
• Chuối: 140 g
• Táo: 225 g
• Xoài: 210 g

ĐẠM, khoảng 130 kcal mỗi dòng
• Ức gà bỏ da (sống): 120 g
• Đùi gà bỏ da (sống): 110 g
• Cá, trung bình (sống): 105 g
• Cá hồi tự nhiên (sống): 90 g
• Cá rô phi (sống): 135 g
• Cá ngừ hộp ngâm nước: 110 g
• Tôm (sống): 155 g
• Mực (sống): 140 g
• Thịt bò 10% mỡ (sống): 75 g
• Thăn nội heo (sống): 120 g
• Trứng gà nguyên quả (sống): 90 g
• Lòng trắng trứng: 250 g
• Đậu phụ non: 220 g
• Đậu nành Nhật (edamame) luộc: 105 g
• Sữa chua Hy Lạp không béo: 220 g

CHẤT BÉO, khoảng 35 kcal mỗi dòng
• Dầu ô liu: 4 g
• Dầu mè: 4 g
• Dầu hạt cải: 4 g
• Dầu đậu phộng: 4 g
• Quả bơ: 22 g
• Hạt macca: 5 g
• Hạt óc chó: 5 g
• Hạt điều: 6 g
• Hạnh nhân: 6 g
• Đậu phộng (lạc): 6 g
• Bơ đậu phộng: 6 g
• Bơ hạnh nhân: 5 g
• Hạt chia: 7 g
• Phô mai cheddar: 9 g
• Bơ động vật (bơ lạt): 5 g', 'FxA meal plan', 'shared'),
('a1000000-0000-4000-8000-000000000004', 'Same-calorie food swaps', 'nutrition', 'en', 'Out of chicken? Switch to shrimp, fish or tofu and keep the calories of the meal.', 'Each line is one portion. Swap foods within the same group: the calories are about equal, but protein, carbs and fat can differ.

CARBS, about 125 kcal per line
• White rice (cooked): 95 g
• Brown rice (cooked): 110 g
• Rice noodles (cooked): 115 g
• Sticky rice (dry): 34 g
• Rice paper (dry): 34 g
• Sweet potato, boiled, peeled: 165 g
• Potato (raw): 160 g
• Taro (cooked): 90 g
• Sweet corn (raw): 145 g
• Oats (dry): 33 g
• Whole-wheat bread: 50 g
• Vietnamese baguette: 45 g
• Banana: 140 g
• Apple: 225 g
• Mango: 210 g

PROTEIN, about 130 kcal per line
• Chicken breast, skinless (raw): 120 g
• Chicken thigh, skinless (raw): 110 g
• Fish, average (raw): 105 g
• Wild salmon (raw): 90 g
• Tilapia (raw): 135 g
• Canned tuna in water: 110 g
• Shrimp (raw): 155 g
• Squid (raw): 140 g
• Beef, 10% fat (raw): 75 g
• Pork tenderloin (raw): 120 g
• Whole egg (raw): 90 g
• Egg white: 250 g
• Soft tofu: 220 g
• Edamame, boiled: 105 g
• Greek yogurt, nonfat: 220 g

FATS, about 35 kcal per line
• Olive oil: 4 g
• Sesame oil: 4 g
• Canola oil: 4 g
• Peanut oil: 4 g
• Avocado: 22 g
• Macadamia nuts: 5 g
• Walnuts: 5 g
• Cashews: 6 g
• Almonds: 6 g
• Peanuts: 6 g
• Peanut butter: 6 g
• Almond butter: 5 g
• Chia seeds: 7 g
• Cheddar cheese: 9 g
• Butter: 5 g', 'FxA meal plan', 'shared')
on conflict (id) do nothing;
