-- Food library: pick a food, enter the amount, and the nutrients are filled in.
--
-- Additive and safe with the live app. Meals keep the numbers they were saved with, so a
-- later correction here never changes a logged meal.
--   active : clients can pick it
--   review : waits for a nutrition coach or admin (the calculated Vietnamese dishes)
--   hidden : no longer offered
-- guidance marks foods to eat more often or less often.
-- Clients can ask for a missing food (food_requests).
-- Single foods come from USDA SR28 (public domain); see scripts/food-library.

create or replace function fxa_private.valid_portions(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p) = 'array' and jsonb_array_length(p) <= 6 and not exists (
    select 1 from jsonb_array_elements(p) x
    where jsonb_typeof(x) <> 'object' or jsonb_typeof(x -> 'amount') is distinct from 'number'
      or (x ->> 'amount')::numeric <= 0 or (x ->> 'amount')::numeric > 5000
      or char_length(btrim(coalesce(x ->> 'vi', ''))) not between 1 and 40
      or char_length(btrim(coalesce(x ->> 'en', ''))) not between 1 and 40
  );
$$;

create table if not exists public.foods (
  id uuid primary key default gen_random_uuid(),
  name_vi text not null check (char_length(btrim(name_vi)) between 1 and 120),
  name_en text not null check (char_length(btrim(name_en)) between 1 and 120),
  category text not null check (category in ('grains', 'protein', 'dairy', 'fruit', 'vegetables', 'fats', 'sauces', 'sweets', 'drinks', 'meals')),
  food_state text check (food_state in ('raw', 'cooked')),
  base_unit text not null default 'g' check (base_unit in ('g', 'ml')),
  -- Per 100 g or 100 ml.
  kcal numeric(6, 1) not null check (kcal between 0 and 950),
  protein_g numeric(5, 1) not null check (protein_g between 0 and 100),
  carbs_g numeric(5, 1) not null check (carbs_g between 0 and 100),
  fat_g numeric(5, 1) not null check (fat_g between 0 and 100),
  portions jsonb not null default '[]'::jsonb check (fxa_private.valid_portions(portions)),
  source text not null default 'studio' check (source in ('usda', 'estimate', 'studio')),
  source_ref text check (source_ref is null or char_length(source_ref) <= 400),
  status text not null default 'active' check (status in ('active', 'review', 'hidden')),
  -- General advice from the nutrition coaches, the same for every client.
  guidance text check (guidance in ('prefer', 'limit')),
  guidance_note_vi text check (guidance_note_vi is null or char_length(btrim(guidance_note_vi)) between 1 and 200),
  guidance_note_en text check (guidance_note_en is null or char_length(btrim(guidance_note_en)) between 1 and 200),
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (protein_g + carbs_g + fat_g <= 105)
);
create unique index if not exists foods_name_vi_unique on public.foods (lower(btrim(name_vi)));

create or replace function fxa_private.food_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null then
    new.updated_by := auth.uid();
    if tg_op = 'INSERT' then
      new.source := 'studio';
      new.source_ref := null;
    elsif (new.kcal, new.protein_g, new.carbs_g, new.fat_g) is distinct from (old.kcal, old.protein_g, old.carbs_g, old.fat_g) then
      new.source := 'studio'; -- the numbers are no longer the published ones
    else
      new.source := old.source;
      new.source_ref := old.source_ref;
    end if;
  end if;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;
drop trigger if exists foods_guard on public.foods;
create trigger foods_guard before insert or update on public.foods for each row execute function fxa_private.food_guard();

alter table public.foods enable row level security;
drop policy if exists foods_read on public.foods;
drop policy if exists foods_insert on public.foods;
drop policy if exists foods_update on public.foods;
create policy foods_read on public.foods for select to authenticated
  using ((select public.current_user_role()) in ('admin', 'manager', 'trainer', 'nutrition_coach')
    or (status = 'active' and (select public.current_user_role()) = 'client'));
create policy foods_insert on public.foods for insert to authenticated
  with check ((select public.current_user_role()) in ('admin', 'nutrition_coach'));
create policy foods_update on public.foods for update to authenticated
  using ((select public.current_user_role()) in ('admin', 'nutrition_coach'))
  with check ((select public.current_user_role()) in ('admin', 'nutrition_coach'));
revoke all on public.foods from anon, authenticated;
grant select, insert, update on public.foods to authenticated;
grant all on public.foods to service_role;
revoke all on function fxa_private.valid_portions(jsonb) from public, anon;
grant execute on function fxa_private.valid_portions(jsonb) to authenticated, service_role;
revoke all on function fxa_private.food_guard() from public, anon, authenticated;

-- Foods clients asked for ------------------------------------------------------------------

create table if not exists public.food_requests (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 120),
  note text check (note is null or char_length(note) <= 300),
  status text not null default 'open' check (status in ('open', 'added', 'declined')),
  food_id uuid references public.foods(id) on delete set null,
  reply text check (reply is null or char_length(reply) <= 300),
  handled_by uuid references public.profiles(id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists food_requests_open_unique on public.food_requests (client_id, lower(btrim(name))) where status = 'open';
create index if not exists food_requests_status_idx on public.food_requests (status, created_at);

create or replace function fxa_private.food_request_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.status := 'open';
    new.food_id := null;
    new.reply := null;
    new.handled_by := null;
    new.handled_at := null;
    new.created_at := now();
    perform pg_advisory_xact_lock(hashtextextended('food_request:' || new.client_id::text, 0));
    if (select count(*) from public.food_requests r where r.client_id = new.client_id and r.status = 'open') >= 10 then
      raise exception 'FOOD_REQUEST_LIMIT';
    end if;
  else
    -- Staff answer a request; they do not rewrite it.
    new.client_id := old.client_id;
    new.name := old.name;
    new.note := old.note;
    new.created_at := old.created_at;
    new.handled_by := auth.uid();
    new.handled_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists food_requests_guard on public.food_requests;
create trigger food_requests_guard before insert or update on public.food_requests for each row execute function fxa_private.food_request_guard();
revoke all on function fxa_private.food_request_guard() from public, anon, authenticated;

alter table public.food_requests enable row level security;
drop policy if exists food_requests_read on public.food_requests;
drop policy if exists food_requests_insert on public.food_requests;
drop policy if exists food_requests_update on public.food_requests;
create policy food_requests_read on public.food_requests for select to authenticated
  using (public.fxa_is_own_client(client_id) or public.fxa_can_view_client(client_id));
create policy food_requests_insert on public.food_requests for insert to authenticated
  with check ((select public.current_user_role()) = 'client' and public.fxa_is_own_client(client_id));
create policy food_requests_update on public.food_requests for update to authenticated
  using ((select public.current_user_role()) in ('admin', 'nutrition_coach'))
  with check ((select public.current_user_role()) in ('admin', 'nutrition_coach'));
revoke all on public.food_requests from anon, authenticated;
grant select, insert, update on public.food_requests to authenticated;
grant all on public.food_requests to service_role;

insert into public.foods (name_vi, name_en, category, food_state, base_unit, kcal, protein_g, carbs_g, fat_g, portions, source, source_ref, status, guidance) values
('Cơm trắng', 'White rice', 'grains', 'cooked', 'g', 130.0, 2.7, 28.2, 0.3, '[{"vi": "1 chén", "en": "1 cup", "amount": 158.0}, {"vi": "½ chén", "en": "½ cup", "amount": 79.0}, {"vi": "1½ chén", "en": "1½ cups", "amount": 237.0}]', 'usda', 'USDA SR28 20045: Rice, white, long-grain, regular, enriched, cooked', 'active', null),
('Cơm gạo tròn (kiểu Nhật)', 'Short-grain white rice', 'grains', 'cooked', 'g', 130.0, 2.4, 28.7, 0.2, '[{"vi": "1 chén", "en": "1 cup", "amount": 186.0}]', 'usda', 'USDA SR28 20053: Rice, white, short-grain, enriched, cooked', 'active', null),
('Cơm gạo lứt', 'Brown rice', 'grains', 'cooked', 'g', 123.0, 2.7, 25.6, 1.0, '[{"vi": "1 chén", "en": "1 cup", "amount": 202.0}, {"vi": "½ chén", "en": "½ cup", "amount": 101.0}]', 'usda', 'USDA SR28 20037: Rice, brown, long-grain, cooked', 'active', 'prefer'),
('Cơm nếp (xôi trắng)', 'Sticky rice', 'grains', 'cooked', 'g', 97.0, 2.0, 21.1, 0.2, '[{"vi": "1 chén", "en": "1 cup", "amount": 174.0}]', 'usda', 'USDA SR28 20055: Rice, white, glutinous, unenriched, cooked', 'active', null),
('Bún / bánh phở', 'Rice noodles', 'grains', 'cooked', 'g', 108.0, 1.8, 24.0, 0.2, '[{"vi": "1 chén", "en": "1 cup", "amount": 176.0}]', 'usda', 'USDA SR28 20134: Rice noodles, cooked', 'active', null),
('Miến khô', 'Glass noodles, dry', 'grains', 'raw', 'g', 351.0, 0.2, 86.1, 0.1, '[{"vi": "1 nắm", "en": "1 handful", "amount": 40.0}]', 'usda', 'USDA SR28 16082: Noodles, chinese, cellophane or long rice (mung beans), dehydrated', 'active', null),
('Mì trứng', 'Egg noodles', 'grains', 'cooked', 'g', 138.0, 4.5, 25.2, 2.1, '[{"vi": "1 chén", "en": "1 cup", "amount": 160.0}]', 'usda', 'USDA SR28 20110: Noodles, egg, enriched, cooked', 'active', null),
('Mì Ý (nui, spaghetti)', 'Pasta', 'grains', 'cooked', 'g', 158.0, 5.8, 30.9, 0.9, '[{"vi": "1 chén", "en": "1 cup", "amount": 140.0}]', 'usda', 'USDA SR28 20121: Pasta, cooked, enriched, without added salt', 'active', null),
('Yến mạch khô', 'Oats, dry', 'grains', 'raw', 'g', 379.0, 13.2, 67.7, 6.5, '[{"vi": "½ chén", "en": "½ cup", "amount": 40.0}, {"vi": "⅓ chén", "en": "⅓ cup", "amount": 27.0}]', 'usda', 'USDA SR28 08120: Cereals, oats, regular and quick, not fortified, dry', 'active', 'prefer'),
('Cháo yến mạch (nấu nước)', 'Oatmeal, cooked with water', 'grains', 'cooked', 'g', 71.0, 2.5, 12.0, 1.5, '[{"vi": "1 chén", "en": "1 cup", "amount": 234.0}]', 'usda', 'USDA SR28 08121: Cereals, oats, regular and quick, unenriched, cooked with water (includes boiling and microwaving), without salt', 'active', null),
('Hạt diêm mạch (quinoa)', 'Quinoa', 'grains', 'cooked', 'g', 120.0, 4.4, 21.3, 1.9, '[{"vi": "1 chén", "en": "1 cup", "amount": 185.0}]', 'usda', 'USDA SR28 20137: Quinoa, cooked', 'active', null),
('Couscous', 'Couscous', 'grains', 'cooked', 'g', 112.0, 3.8, 23.2, 0.2, '[{"vi": "1 chén", "en": "1 cup", "amount": 157.0}]', 'usda', 'USDA SR28 20029: Couscous, cooked', 'active', null),
('Bánh mì trắng (lát)', 'White bread', 'grains', null, 'g', 266.0, 8.8, 49.4, 3.3, '[{"vi": "1 lát", "en": "1 slice", "amount": 29.0}, {"vi": "2 lát", "en": "2 slices", "amount": 58.0}]', 'usda', 'USDA SR28 18069: Bread, white, commercially prepared (includes soft bread crumbs)', 'active', null),
('Bánh mì nguyên cám (lát)', 'Whole-wheat bread', 'grains', null, 'g', 252.0, 12.4, 42.7, 3.5, '[{"vi": "1 lát", "en": "1 slice", "amount": 32.0}, {"vi": "2 lát", "en": "2 slices", "amount": 64.0}]', 'usda', 'USDA SR28 18075: Bread, whole-wheat, commercially prepared', 'active', 'prefer'),
('Bánh mì baguette (không nhân)', 'Baguette, plain', 'grains', null, 'g', 272.0, 10.8, 51.9, 2.4, '[{"vi": "½ ổ", "en": "½ loaf", "amount": 60.0}, {"vi": "1 ổ nhỏ", "en": "1 small loaf", "amount": 100.0}]', 'usda', 'USDA SR28 18029: Bread, french or vienna (includes sourdough)', 'active', null),
('Bánh mì bagel', 'Bagel, plain', 'grains', null, 'g', 264.0, 10.6, 52.4, 1.3, '[{"vi": "1 cái vừa", "en": "1 medium", "amount": 105.0}]', 'usda', 'USDA SR28 18001: Bagels, plain, enriched, with calcium propionate (includes onion, poppy, sesame)', 'active', null),
('Bánh tortilla bột mì', 'Flour tortilla', 'grains', null, 'g', 306.0, 8.2, 49.4, 8.0, '[{"vi": "1 cái vừa", "en": "1 medium", "amount": 48.0}, {"vi": "1 cái lớn", "en": "1 large", "amount": 72.0}]', 'usda', 'USDA SR28 18364: Tortillas, ready-to-bake or -fry, flour, refrigerated', 'active', null),
('Bánh sừng bò (croissant)', 'Butter croissant', 'grains', null, 'g', 406.0, 8.2, 45.8, 21.0, '[{"vi": "1 cái vừa", "en": "1 medium", "amount": 57.0}]', 'usda', 'USDA SR28 18239: Croissants, butter', 'active', null),
('Bánh pancake', 'Pancakes, plain', 'grains', 'cooked', 'g', 227.0, 6.4, 28.3, 9.7, '[{"vi": "1 cái", "en": "1 pancake", "amount": 38.0}]', 'usda', 'USDA SR28 18293: Pancakes, plain, prepared from recipe', 'active', null),
('Ngũ cốc corn flakes', 'Corn flakes', 'grains', null, 'g', 357.0, 7.5, 84.1, 0.4, '[{"vi": "1 chén", "en": "1 cup", "amount": 28.0}]', 'usda', 'USDA SR28 08020: Cereals ready-to-eat, KELLOGG, KELLOGG''S Corn Flakes', 'active', null),
('Granola', 'Granola', 'grains', null, 'g', 489.0, 13.7, 53.9, 24.3, '[{"vi": "½ chén", "en": "½ cup", "amount": 61.0}]', 'usda', 'USDA SR28 08037: Cereals ready-to-eat, granola, homemade', 'active', null),
('Khoai tây luộc', 'Boiled potato', 'grains', 'cooked', 'g', 86.0, 1.7, 20.0, 0.1, '[{"vi": "1 củ vừa", "en": "1 medium", "amount": 167.0}]', 'usda', 'USDA SR28 11367: Potatoes, boiled, cooked without skin, flesh, without salt', 'active', 'prefer'),
('Khoai lang nướng', 'Baked sweet potato', 'grains', 'cooked', 'g', 90.0, 2.0, 20.7, 0.1, '[{"vi": "1 củ vừa", "en": "1 medium", "amount": 114.0}]', 'usda', 'USDA SR28 11508: Sweet potato, cooked, baked in skin, flesh, without salt', 'active', null),
('Khoai lang luộc', 'Boiled sweet potato', 'grains', 'cooked', 'g', 76.0, 1.4, 17.7, 0.1, '[{"vi": "1 củ vừa", "en": "1 medium", "amount": 151.0}]', 'usda', 'USDA SR28 11510: Sweet potato, cooked, boiled, without skin', 'active', 'prefer'),
('Khoai môn', 'Taro', 'grains', 'cooked', 'g', 142.0, 0.5, 34.6, 0.1, '[{"vi": "1 chén", "en": "1 cup", "amount": 132.0}]', 'usda', 'USDA SR28 11519: Taro, cooked, without salt', 'active', 'prefer'),
('Bắp luộc', 'Corn on the cob', 'grains', 'cooked', 'g', 96.0, 3.4, 21.0, 1.5, '[{"vi": "1 trái vừa", "en": "1 medium ear", "amount": 103.0}, {"vi": "1 chén hạt", "en": "1 cup kernels", "amount": 149.0}]', 'usda', 'USDA SR28 11168: Corn, sweet, yellow, cooked, boiled, drained, without salt', 'active', 'prefer'),
('Ức gà (không da)', 'Chicken breast, skinless', 'protein', 'cooked', 'g', 165.0, 31.0, 0.0, 3.6, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}, {"vi": "150 g", "en": "150 g", "amount": 150.0}, {"vi": "½ ức", "en": "½ breast", "amount": 86.0}]', 'usda', 'USDA SR28 05064: Chicken, broilers or fryers, breast, meat only, cooked, roasted', 'active', 'prefer'),
('Ức gà (có da)', 'Chicken breast, with skin', 'protein', 'cooked', 'g', 197.0, 29.8, 0.0, 7.8, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}, {"vi": "150 g", "en": "150 g", "amount": 150.0}]', 'usda', 'USDA SR28 05060: Chicken, broilers or fryers, breast, meat and skin, cooked, roasted', 'active', null),
('Đùi gà (không da)', 'Chicken thigh, skinless', 'protein', 'cooked', 'g', 179.0, 24.8, 0.0, 8.2, '[{"vi": "1 cái", "en": "1 thigh", "amount": 116.0}, {"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 05098: Chicken, broilers or fryers, thigh, meat only, cooked, roasted', 'active', 'prefer'),
('Đùi gà (có da)', 'Chicken thigh, with skin', 'protein', 'cooked', 'g', 232.0, 23.3, 0.0, 14.7, '[{"vi": "1 cái", "en": "1 thigh", "amount": 137.0}, {"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 05094: Chicken, broilers or fryers, thigh, meat and skin, cooked, roasted', 'active', null),
('Tỏi gà (có da)', 'Chicken drumstick, with skin', 'protein', 'cooked', 'g', 191.0, 23.4, 0.0, 10.2, '[{"vi": "1 cái", "en": "1 drumstick", "amount": 105.0}]', 'usda', 'USDA SR28 05069: Chicken, broilers or fryers, drumstick, meat and skin, cooked, roasted', 'active', null),
('Cánh gà', 'Chicken wing', 'protein', 'cooked', 'g', 254.0, 23.8, 0.0, 16.9, '[{"vi": "1 cái", "en": "1 wing", "amount": 85.0}]', 'usda', 'USDA SR28 05103: Chicken, broilers or fryers, wing, meat and skin, cooked, roasted', 'active', null),
('Gà xay', 'Ground chicken', 'protein', 'cooked', 'g', 189.0, 23.3, 0.0, 10.9, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 05333: Chicken, ground, crumbles, cooked, pan-browned', 'active', null),
('Ức gà tây', 'Turkey breast', 'protein', 'cooked', 'g', 147.0, 30.1, 0.0, 2.1, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 05220: Turkey, breast, from whole bird, meat only, roasted', 'active', null),
('Gà tây xay', 'Ground turkey', 'protein', 'cooked', 'g', 203.0, 27.4, 0.0, 10.4, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 05306: Ground turkey, cooked', 'active', null),
('Thịt vịt (có da)', 'Duck, with skin', 'protein', 'cooked', 'g', 337.0, 19.0, 0.0, 28.4, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 05140: Duck, domesticated, meat and skin, cooked, roasted', 'active', null),
('Thịt vịt (không da)', 'Duck, skinless', 'protein', 'cooked', 'g', 201.0, 23.5, 0.0, 11.2, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 05142: Duck, domesticated, meat only, cooked, roasted', 'active', null),
('Bò xay 90% nạc', 'Ground beef, 90% lean', 'protein', 'cooked', 'g', 217.0, 26.1, 0.0, 11.8, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}, {"vi": "1 miếng", "en": "1 patty", "amount": 85.0}]', 'usda', 'USDA SR28 23563: Beef, ground, 90% lean meat / 10% fat, patty, cooked, broiled', 'active', null),
('Bò xay 80% nạc', 'Ground beef, 80% lean', 'protein', 'cooked', 'g', 270.0, 25.8, 0.0, 17.8, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}, {"vi": "1 miếng", "en": "1 patty", "amount": 85.0}]', 'usda', 'USDA SR28 23573: Beef, ground, 80% lean meat / 20% fat, patty, cooked, broiled', 'active', null),
('Bò bít tết (thăn ngoại)', 'Sirloin steak', 'protein', 'cooked', 'g', 219.0, 29.0, 0.0, 10.5, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}, {"vi": "200 g", "en": "200 g", "amount": 200.0}]', 'usda', 'USDA SR28 13452: Beef, top sirloin, steak, separable lean and fat, trimmed to 0" fat, choice, cooked, broiled', 'active', null),
('Thịt bò nạm (flank)', 'Flank steak', 'protein', 'cooked', 'g', 202.0, 27.6, 0.0, 9.3, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 13067: Beef, flank, steak, separable lean and fat, trimmed to 0" fat, choice, cooked, broiled', 'active', null),
('Bắp bò', 'Beef shank, lean', 'protein', 'cooked', 'g', 201.0, 33.7, 0.0, 6.4, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 13228: Beef, shank crosscuts, separable lean only, trimmed to 1/4" fat, choice, cooked, simmered', 'active', null),
('Sườn bò', 'Beef short ribs', 'protein', 'cooked', 'g', 471.0, 21.6, 0.0, 42.0, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 13148: Beef, rib, shortribs, separable lean and fat, choice, cooked, braised', 'active', null),
('Thăn heo nạc', 'Pork tenderloin', 'protein', 'cooked', 'g', 143.0, 26.2, 0.0, 3.5, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 10061: Pork, fresh, loin, tenderloin, separable lean only, cooked, roasted', 'active', 'prefer'),
('Sườn heo cốt lết', 'Pork chop', 'protein', 'cooked', 'g', 231.0, 23.7, 0.0, 14.3, '[{"vi": "1 miếng", "en": "1 chop", "amount": 120.0}, {"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 10030: Pork, fresh, loin, blade (chops), bone-in, separable lean and fat, cooked, broiled', 'active', null),
('Thịt đùi heo nạc', 'Pork leg, lean', 'protein', 'cooked', 'g', 211.0, 29.4, 0.0, 9.4, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 10011: Pork, fresh, leg (ham), whole, separable lean only, cooked, roasted', 'active', null),
('Thịt vai heo', 'Pork shoulder', 'protein', 'cooked', 'g', 267.0, 25.1, 0.0, 17.7, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 10081: Pork, fresh, shoulder, (Boston butt), blade (steaks), separable lean and fat, cooked, braised', 'active', null),
('Thịt heo xay', 'Ground pork', 'protein', 'cooked', 'g', 297.0, 25.7, 0.0, 20.8, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 10220: Pork, fresh, ground, cooked', 'active', null),
('Sườn non heo', 'Pork spareribs', 'protein', 'cooked', 'g', 397.0, 29.1, 0.0, 30.3, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 10089: Pork, fresh, spareribs, separable lean and fat, cooked, braised', 'active', null),
('Thịt ba chỉ (cân lúc sống)', 'Pork belly (raw weight)', 'protein', 'raw', 'g', 518.0, 9.3, 0.0, 53.0, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 10005: Pork, fresh, belly, raw', 'active', null),
('Thịt xông khói', 'Bacon', 'protein', 'cooked', 'g', 468.0, 33.9, 1.7, 35.1, '[{"vi": "1 lát", "en": "1 slice", "amount": 11.5}, {"vi": "3 lát", "en": "3 slices", "amount": 34.5}]', 'usda', 'USDA SR28 10862: Pork, cured, bacon, pre-sliced, cooked, pan-fried', 'active', 'limit'),
('Giăm bông lát', 'Sliced ham', 'protein', null, 'g', 163.0, 16.6, 3.8, 8.6, '[{"vi": "1 lát", "en": "1 slice", "amount": 28.0}]', 'usda', 'USDA SR28 07029: Ham, sliced, regular (approximately 11% fat)', 'active', null),
('Xúc xích bò', 'Beef hot dog sausage', 'protein', 'cooked', 'g', 322.0, 11.7, 2.7, 29.4, '[{"vi": "1 cây", "en": "1 sausage", "amount": 48.0}]', 'usda', 'USDA SR28 07945: Frankfurter, beef, heated', 'active', 'limit'),
('Đùi cừu nạc', 'Lamb leg, lean', 'protein', 'cooked', 'g', 180.0, 28.2, 0.0, 6.7, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 17018: Lamb, domestic, leg, shank half, separable lean only, trimmed to 1/4" fat, choice, cooked, roasted', 'active', null),
('Cá hồi', 'Salmon', 'protein', 'cooked', 'g', 206.0, 22.1, 0.0, 12.3, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}, {"vi": "½ phi lê", "en": "½ fillet", "amount": 178.0}]', 'usda', 'USDA SR28 15237: Fish, salmon, Atlantic, farmed, cooked, dry heat', 'active', 'prefer'),
('Cá ngừ hộp (ngâm nước)', 'Canned tuna in water', 'protein', null, 'g', 86.0, 19.4, 0.0, 1.0, '[{"vi": "1 hộp", "en": "1 can", "amount": 165.0}, {"vi": "½ hộp", "en": "½ can", "amount": 83.0}]', 'usda', 'USDA SR28 15121: Fish, tuna, light, canned in water, drained solids', 'active', 'prefer'),
('Cá tuyết', 'Cod', 'protein', 'cooked', 'g', 105.0, 22.8, 0.0, 0.9, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 15016: Fish, cod, Atlantic, cooked, dry heat', 'active', null),
('Cá rô phi', 'Tilapia', 'protein', 'cooked', 'g', 128.0, 26.1, 0.0, 2.6, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 15262: Fish, tilapia, cooked, dry heat', 'active', 'prefer'),
('Cá catfish (da trơn)', 'Catfish', 'protein', 'cooked', 'g', 144.0, 18.4, 0.0, 7.2, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 15235: Fish, catfish, channel, farmed, cooked, dry heat', 'active', null),
('Cá thu', 'Mackerel', 'protein', 'cooked', 'g', 262.0, 23.9, 0.0, 17.8, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 15047: Fish, mackerel, Atlantic, cooked, dry heat', 'active', null),
('Cá mòi hộp (ngâm dầu)', 'Canned sardines in oil', 'protein', null, 'g', 208.0, 24.6, 0.0, 11.4, '[{"vi": "1 hộp", "en": "1 can", "amount": 92.0}]', 'usda', 'USDA SR28 15088: Fish, sardine, Atlantic, canned in oil, drained solids with bone', 'active', null),
('Cá hồng (snapper)', 'Snapper', 'protein', 'cooked', 'g', 128.0, 26.3, 0.0, 1.7, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 15102: Fish, snapper, mixed species, cooked, dry heat', 'active', null),
('Cá hồi vân (trout)', 'Rainbow trout', 'protein', 'cooked', 'g', 168.0, 23.8, 0.0, 7.4, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 15241: Fish, trout, rainbow, farmed, cooked, dry heat', 'active', null),
('Tôm', 'Shrimp', 'protein', 'cooked', 'g', 119.0, 22.8, 1.5, 1.7, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}, {"vi": "4 con lớn", "en": "4 large", "amount": 22.0}]', 'usda', 'USDA SR28 15151: Crustaceans, shrimp, mixed species, cooked, moist heat (may have been previously frozen)', 'active', 'prefer'),
('Thịt cua', 'Crab meat', 'protein', 'cooked', 'g', 83.0, 17.9, 0.0, 0.7, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 15140: Crustaceans, crab, blue, cooked, moist heat', 'active', null),
('Mực chiên', 'Fried squid', 'protein', 'cooked', 'g', 175.0, 17.9, 7.8, 7.5, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 15176: Mollusks, squid, mixed species, cooked, fried', 'active', null),
('Nghêu', 'Clams', 'protein', 'cooked', 'g', 148.0, 25.6, 5.1, 1.9, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 15159: Mollusks, clam, mixed species, cooked, moist heat', 'active', null),
('Trứng gà luộc', 'Boiled egg', 'protein', 'cooked', 'g', 155.0, 12.6, 1.1, 10.6, '[{"vi": "1 quả", "en": "1 egg", "amount": 50.0}, {"vi": "2 quả", "en": "2 eggs", "amount": 100.0}]', 'usda', 'USDA SR28 01129: Egg, whole, cooked, hard-boiled', 'active', 'prefer'),
('Trứng gà chiên', 'Fried egg', 'protein', 'cooked', 'g', 196.0, 13.6, 0.8, 14.8, '[{"vi": "1 quả", "en": "1 egg", "amount": 46.0}, {"vi": "2 quả", "en": "2 eggs", "amount": 92.0}]', 'usda', 'USDA SR28 01128: Egg, whole, cooked, fried', 'active', null),
('Lòng trắng trứng', 'Egg white', 'protein', 'raw', 'g', 52.0, 10.9, 0.7, 0.2, '[{"vi": "1 quả", "en": "1 egg white", "amount": 33.0}, {"vi": "3 quả", "en": "3 egg whites", "amount": 99.0}]', 'usda', 'USDA SR28 01124: Egg, white, raw, fresh', 'active', null),
('Đậu hũ (cứng vừa)', 'Tofu, firm', 'protein', null, 'g', 78.0, 9.0, 2.9, 4.2, '[{"vi": "¼ hộp", "en": "¼ block", "amount": 81.0}]', 'usda', 'USDA SR28 16126: Tofu, firm, prepared with calcium sulfate and magnesium chloride (nigari)', 'active', null),
('Đậu hũ non', 'Soft tofu', 'protein', null, 'g', 61.0, 7.2, 1.2, 3.7, '[{"vi": "1 miếng", "en": "1 piece", "amount": 120.0}]', 'usda', 'USDA SR28 16127: Tofu, soft, prepared with calcium sulfate and magnesium chloride (nigari)', 'active', 'prefer'),
('Đậu hũ chiên', 'Fried tofu', 'protein', 'cooked', 'g', 270.0, 18.8, 8.9, 20.2, '[{"vi": "1 miếng nhỏ", "en": "1 small piece", "amount": 13.0}, {"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 16129: Tofu, fried', 'active', null),
('Tempeh', 'Tempeh', 'protein', 'cooked', 'g', 195.0, 19.9, 7.6, 11.4, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 16174: Tempeh, cooked', 'active', null),
('Đậu nành lông (edamame, hạt)', 'Edamame, shelled', 'protein', 'cooked', 'g', 121.0, 11.9, 8.9, 5.2, '[{"vi": "1 chén", "en": "1 cup", "amount": 155.0}]', 'usda', 'USDA SR28 11212: Edamame, frozen, prepared', 'active', 'prefer'),
('Đậu lăng', 'Lentils', 'protein', 'cooked', 'g', 116.0, 9.0, 20.1, 0.4, '[{"vi": "1 chén", "en": "1 cup", "amount": 198.0}]', 'usda', 'USDA SR28 16070: Lentils, mature seeds, cooked, boiled, without salt', 'active', null),
('Đậu gà', 'Chickpeas', 'protein', 'cooked', 'g', 164.0, 8.9, 27.4, 2.6, '[{"vi": "1 chén", "en": "1 cup", "amount": 164.0}]', 'usda', 'USDA SR28 16057: Chickpeas (garbanzo beans, bengal gram), mature seeds, cooked, boiled, without salt', 'active', null),
('Đậu đen', 'Black beans', 'protein', 'cooked', 'g', 132.0, 8.9, 23.7, 0.5, '[{"vi": "1 chén", "en": "1 cup", "amount": 172.0}]', 'usda', 'USDA SR28 16015: Beans, black, mature seeds, cooked, boiled, without salt', 'active', null),
('Đậu đỏ (kidney)', 'Kidney beans', 'protein', 'cooked', 'g', 127.0, 8.7, 22.8, 0.5, '[{"vi": "1 chén", "en": "1 cup", "amount": 177.0}]', 'usda', 'USDA SR28 16033: Beans, kidney, red, mature seeds, cooked, boiled, without salt', 'active', null),
('Đậu xanh', 'Mung beans', 'protein', 'cooked', 'g', 105.0, 7.0, 19.1, 0.4, '[{"vi": "1 chén", "en": "1 cup", "amount": 202.0}]', 'usda', 'USDA SR28 16081: Mung beans, mature seeds, cooked, boiled, without salt', 'active', null),
('Sữa tươi nguyên kem', 'Whole milk', 'dairy', null, 'ml', 62.9, 3.2, 4.9, 3.4, '[{"vi": "1 ly", "en": "1 cup", "amount": 240.0}]', 'usda', 'USDA SR28 01077: Milk, whole, 3.25% milkfat, with added vitamin D', 'active', null),
('Sữa tươi 2%', '2% milk', 'dairy', null, 'ml', 51.5, 3.4, 4.9, 2.0, '[{"vi": "1 ly", "en": "1 cup", "amount": 240.0}]', 'usda', 'USDA SR28 01079: Milk, reduced fat, fluid, 2% milkfat, with added vitamin A and vitamin D', 'active', null),
('Sữa tươi 1%', '1% milk', 'dairy', null, 'ml', 43.3, 3.5, 5.1, 1.0, '[{"vi": "1 ly", "en": "1 cup", "amount": 240.0}]', 'usda', 'USDA SR28 01082: Milk, lowfat, fluid, 1% milkfat, with added vitamin A and vitamin D', 'active', null),
('Sữa tách béo', 'Skim milk', 'dairy', null, 'ml', 35.2, 3.5, 5.1, 0.1, '[{"vi": "1 ly", "en": "1 cup", "amount": 240.0}]', 'usda', 'USDA SR28 01085: Milk, nonfat, fluid, with added vitamin A and vitamin D (fat free or skim)', 'active', null),
('Sữa đậu nành không đường', 'Unsweetened soy milk', 'dairy', null, 'ml', 33.9, 2.9, 1.8, 1.7, '[{"vi": "1 ly", "en": "1 cup", "amount": 240.0}]', 'usda', 'USDA SR28 16222: Soymilk (all flavors), unsweetened, with added calcium, vitamins A and D', 'active', null),
('Sữa chua nguyên kem không đường', 'Plain whole-milk yogurt', 'dairy', null, 'g', 61.0, 3.5, 4.7, 3.2, '[{"vi": "1 hũ nhỏ", "en": "1 small cup", "amount": 113.0}, {"vi": "1 hũ", "en": "1 container", "amount": 170.0}]', 'usda', 'USDA SR28 01116: Yogurt, plain, whole milk, 8 grams protein per 8 ounce', 'active', null),
('Sữa chua Hy Lạp 0% béo', 'Greek yogurt, nonfat', 'dairy', null, 'g', 59.0, 10.2, 3.6, 0.4, '[{"vi": "1 hũ", "en": "1 container", "amount": 170.0}]', 'usda', 'USDA SR28 01256: Yogurt, Greek, plain, nonfat', 'active', 'prefer'),
('Sữa chua Hy Lạp nguyên kem', 'Greek yogurt, whole milk', 'dairy', null, 'g', 97.0, 9.0, 4.0, 5.0, '[{"vi": "1 hũ", "en": "1 container", "amount": 170.0}]', 'usda', 'USDA SR28 01293: Yogurt, Greek, plain, whole milk', 'active', null),
('Sữa chua trái cây ít béo', 'Low-fat fruit yogurt', 'dairy', null, 'g', 99.0, 4.0, 18.6, 1.1, '[{"vi": "1 hũ", "en": "1 container", "amount": 170.0}]', 'usda', 'USDA SR28 01120: Yogurt, fruit, low fat, 9 grams protein per 8 ounce', 'active', null),
('Phô mai cheddar', 'Cheddar cheese', 'dairy', null, 'g', 404.0, 22.9, 3.1, 33.3, '[{"vi": "1 lát", "en": "1 slice", "amount": 28.0}]', 'usda', 'USDA SR28 01009: Cheese, cheddar', 'active', null),
('Phô mai mozzarella', 'Mozzarella, part-skim', 'dairy', null, 'g', 254.0, 24.3, 2.8, 15.9, '[{"vi": "30 g", "en": "1 oz", "amount": 28.0}]', 'usda', 'USDA SR28 01028: Cheese, mozzarella, part skim milk', 'active', null),
('Phô mai cottage 2%', 'Cottage cheese, 2%', 'dairy', null, 'g', 81.0, 10.4, 4.8, 2.3, '[{"vi": "½ chén", "en": "½ cup", "amount": 113.0}]', 'usda', 'USDA SR28 01015: Cheese, cottage, lowfat, 2% milkfat', 'active', null),
('Phô mai parmesan bào', 'Grated parmesan', 'dairy', null, 'g', 420.0, 28.4, 13.9, 27.8, '[{"vi": "1 thìa canh", "en": "1 tbsp", "amount": 5.0}]', 'usda', 'USDA SR28 01032: Cheese, parmesan, grated', 'active', null),
('Kem phô mai (cream cheese)', 'Cream cheese', 'dairy', null, 'g', 350.0, 6.2, 5.5, 34.4, '[{"vi": "1 thìa canh", "en": "1 tbsp", "amount": 14.5}]', 'usda', 'USDA SR28 01017: Cheese, cream', 'active', null),
('Sữa đặc có đường', 'Sweetened condensed milk', 'dairy', null, 'g', 321.0, 7.9, 54.4, 8.7, '[{"vi": "1 thìa canh", "en": "1 tbsp", "amount": 19.0}, {"vi": "2 thìa canh", "en": "2 tbsp", "amount": 38.0}]', 'usda', 'USDA SR28 01095: Milk, canned, condensed, sweetened', 'active', null),
('Kem vani', 'Vanilla ice cream', 'sweets', null, 'g', 207.0, 3.5, 23.6, 11.0, '[{"vi": "½ chén", "en": "½ cup", "amount": 66.0}]', 'usda', 'USDA SR28 19095: Ice creams, vanilla', 'active', null),
('Chuối', 'Banana', 'fruit', null, 'g', 89.0, 1.1, 22.8, 0.3, '[{"vi": "1 quả vừa", "en": "1 medium", "amount": 118.0}, {"vi": "1 quả nhỏ", "en": "1 small", "amount": 101.0}]', 'usda', 'USDA SR28 09040: Bananas, raw', 'active', 'prefer'),
('Táo', 'Apple', 'fruit', null, 'g', 52.0, 0.3, 13.8, 0.2, '[{"vi": "1 quả vừa", "en": "1 medium", "amount": 182.0}, {"vi": "1 quả nhỏ", "en": "1 small", "amount": 149.0}]', 'usda', 'USDA SR28 09003: Apples, raw, with skin', 'active', 'prefer'),
('Cam', 'Orange', 'fruit', null, 'g', 47.0, 0.9, 11.8, 0.1, '[{"vi": "1 quả", "en": "1 fruit", "amount": 131.0}]', 'usda', 'USDA SR28 09200: Oranges, raw, all commercial varieties', 'active', 'prefer'),
('Quýt', 'Mandarin', 'fruit', null, 'g', 53.0, 0.8, 13.3, 0.3, '[{"vi": "1 quả", "en": "1 fruit", "amount": 88.0}]', 'usda', 'USDA SR28 09218: Tangerines, (mandarin oranges), raw', 'active', null),
('Xoài', 'Mango', 'fruit', null, 'g', 60.0, 0.8, 15.0, 0.4, '[{"vi": "1 chén", "en": "1 cup", "amount": 165.0}]', 'usda', 'USDA SR28 09176: Mangos, raw', 'active', null),
('Đu đủ', 'Papaya', 'fruit', null, 'g', 43.0, 0.5, 10.8, 0.3, '[{"vi": "1 chén", "en": "1 cup", "amount": 145.0}]', 'usda', 'USDA SR28 09226: Papayas, raw', 'active', 'prefer'),
('Thơm (dứa)', 'Pineapple', 'fruit', null, 'g', 50.0, 0.5, 13.1, 0.1, '[{"vi": "1 chén", "en": "1 cup", "amount": 165.0}, {"vi": "1 lát", "en": "1 slice", "amount": 84.0}]', 'usda', 'USDA SR28 09266: Pineapple, raw, all varieties', 'active', null),
('Dưa hấu', 'Watermelon', 'fruit', null, 'g', 30.0, 0.6, 7.5, 0.1, '[{"vi": "1 chén", "en": "1 cup", "amount": 152.0}, {"vi": "1 miếng", "en": "1 wedge", "amount": 286.0}]', 'usda', 'USDA SR28 09326: Watermelon, raw', 'active', null),
('Dưa lưới', 'Cantaloupe', 'fruit', null, 'g', 34.0, 0.8, 8.2, 0.2, '[{"vi": "1 chén", "en": "1 cup", "amount": 160.0}]', 'usda', 'USDA SR28 09181: Melons, cantaloupe, raw', 'active', null),
('Nho', 'Grapes', 'fruit', null, 'g', 69.0, 0.7, 18.1, 0.2, '[{"vi": "1 chén", "en": "1 cup", "amount": 151.0}, {"vi": "10 trái", "en": "10 grapes", "amount": 49.0}]', 'usda', 'USDA SR28 09132: Grapes, red or green (European type, such as Thompson seedless), raw', 'active', null),
('Dâu tây', 'Strawberries', 'fruit', null, 'g', 32.0, 0.7, 7.7, 0.3, '[{"vi": "1 chén", "en": "1 cup", "amount": 144.0}]', 'usda', 'USDA SR28 09316: Strawberries, raw', 'active', 'prefer'),
('Việt quất', 'Blueberries', 'fruit', null, 'g', 57.0, 0.7, 14.5, 0.3, '[{"vi": "1 chén", "en": "1 cup", "amount": 148.0}, {"vi": "½ chén", "en": "½ cup", "amount": 74.0}]', 'usda', 'USDA SR28 09050: Blueberries, raw', 'active', null),
('Mâm xôi', 'Raspberries', 'fruit', null, 'g', 52.0, 1.2, 11.9, 0.7, '[{"vi": "1 chén", "en": "1 cup", "amount": 123.0}]', 'usda', 'USDA SR28 09302: Raspberries, raw', 'active', null),
('Bơ', 'Avocado', 'fruit', null, 'g', 160.0, 2.0, 8.5, 14.7, '[{"vi": "½ quả", "en": "½ avocado", "amount": 100.0}, {"vi": "1 quả", "en": "1 avocado", "amount": 201.0}]', 'usda', 'USDA SR28 09037: Avocados, raw, all commercial varieties', 'active', 'prefer'),
('Ổi', 'Guava', 'fruit', null, 'g', 68.0, 2.5, 14.3, 0.9, '[{"vi": "1 quả nhỏ", "en": "1 small", "amount": 55.0}, {"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 09139: Guavas, common, raw', 'active', 'prefer'),
('Nhãn', 'Longan', 'fruit', null, 'g', 60.0, 1.3, 15.1, 0.1, '[{"vi": "10 trái", "en": "10 fruits", "amount": 32.0}]', 'usda', 'USDA SR28 09172: Longans, raw', 'active', null),
('Vải', 'Lychee', 'fruit', null, 'g', 66.0, 0.8, 16.5, 0.4, '[{"vi": "10 trái", "en": "10 fruits", "amount": 96.0}]', 'usda', 'USDA SR28 09164: Litchis, raw', 'active', null),
('Sầu riêng', 'Durian', 'fruit', null, 'g', 147.0, 1.5, 27.1, 5.3, '[{"vi": "1 múi (100 g)", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 09422: Durian, raw or frozen', 'active', null),
('Mít', 'Jackfruit', 'fruit', null, 'g', 95.0, 1.7, 23.2, 0.6, '[{"vi": "1 chén", "en": "1 cup", "amount": 165.0}]', 'usda', 'USDA SR28 09144: Jackfruit, raw', 'active', null),
('Bưởi', 'Pomelo', 'fruit', null, 'g', 38.0, 0.8, 9.6, 0.0, '[{"vi": "1 chén", "en": "1 cup", "amount": 190.0}]', 'usda', 'USDA SR28 09295: Pummelo, raw', 'active', null),
('Bưởi chùm (grapefruit)', 'Grapefruit', 'fruit', null, 'g', 42.0, 0.8, 10.7, 0.1, '[{"vi": "½ quả", "en": "½ fruit", "amount": 123.0}]', 'usda', 'USDA SR28 09112: Grapefruit, raw, pink and red, all areas', 'active', null),
('Kiwi', 'Kiwi', 'fruit', null, 'g', 61.0, 1.1, 14.7, 0.5, '[{"vi": "1 quả", "en": "1 fruit", "amount": 69.0}]', 'usda', 'USDA SR28 09148: Kiwifruit, green, raw', 'active', null),
('Lê', 'Pear', 'fruit', null, 'g', 57.0, 0.4, 15.2, 0.1, '[{"vi": "1 quả vừa", "en": "1 medium", "amount": 178.0}]', 'usda', 'USDA SR28 09252: Pears, raw', 'active', null),
('Đào', 'Peach', 'fruit', null, 'g', 39.0, 0.9, 9.5, 0.2, '[{"vi": "1 quả vừa", "en": "1 medium", "amount": 150.0}]', 'usda', 'USDA SR28 09236: Peaches, yellow, raw', 'active', null),
('Cherry', 'Cherries', 'fruit', null, 'g', 63.0, 1.1, 16.0, 0.2, '[{"vi": "1 chén", "en": "1 cup", "amount": 154.0}]', 'usda', 'USDA SR28 09070: Cherries, sweet, raw', 'active', null),
('Hồng giòn', 'Persimmon', 'fruit', null, 'g', 70.0, 0.6, 18.6, 0.2, '[{"vi": "1 quả", "en": "1 fruit", "amount": 168.0}]', 'usda', 'USDA SR28 09263: Persimmons, japanese, raw', 'active', null),
('Mận', 'Plum', 'fruit', null, 'g', 46.0, 0.7, 11.4, 0.3, '[{"vi": "1 quả", "en": "1 fruit", "amount": 66.0}]', 'usda', 'USDA SR28 09279: Plums, raw', 'active', null),
('Chà là', 'Medjool dates', 'fruit', null, 'g', 277.0, 1.8, 75.0, 0.1, '[{"vi": "1 quả", "en": "1 date", "amount": 24.0}]', 'usda', 'USDA SR28 09421: Dates, medjool', 'active', null),
('Nho khô', 'Raisins', 'fruit', null, 'g', 299.0, 3.1, 79.2, 0.5, '[{"vi": "1 hộp nhỏ", "en": "1 small box", "amount": 43.0}]', 'usda', 'USDA SR28 09298: Raisins, seedless', 'active', null),
('Bông cải xanh luộc', 'Broccoli, boiled', 'vegetables', 'cooked', 'g', 35.0, 2.4, 7.2, 0.4, '[{"vi": "1 chén", "en": "1 cup", "amount": 156.0}]', 'usda', 'USDA SR28 11091: Broccoli, cooked, boiled, drained, without salt', 'active', 'prefer'),
('Bông cải trắng luộc', 'Cauliflower, boiled', 'vegetables', 'cooked', 'g', 23.0, 1.8, 4.1, 0.5, '[{"vi": "1 chén", "en": "1 cup", "amount": 124.0}]', 'usda', 'USDA SR28 11136: Cauliflower, cooked, boiled, drained, without salt', 'active', null),
('Rau chân vịt luộc', 'Spinach, boiled', 'vegetables', 'cooked', 'g', 23.0, 3.0, 3.8, 0.3, '[{"vi": "1 chén", "en": "1 cup", "amount": 180.0}]', 'usda', 'USDA SR28 11458: Spinach, cooked, boiled, drained, without salt', 'active', null),
('Rau chân vịt sống', 'Spinach, raw', 'vegetables', 'raw', 'g', 23.0, 2.9, 3.6, 0.4, '[{"vi": "1 chén", "en": "1 cup", "amount": 30.0}]', 'usda', 'USDA SR28 11457: Spinach, raw', 'active', null),
('Rau muống luộc', 'Water spinach, boiled', 'vegetables', 'cooked', 'g', 20.0, 2.1, 3.7, 0.2, '[{"vi": "1 chén", "en": "1 cup", "amount": 98.0}]', 'usda', 'USDA SR28 11504: Swamp cabbage (skunk  cabbage), cooked, boiled, drained, without salt', 'active', 'prefer'),
('Cải thìa luộc', 'Bok choy, boiled', 'vegetables', 'cooked', 'g', 12.0, 1.6, 1.8, 0.2, '[{"vi": "1 chén", "en": "1 cup", "amount": 170.0}]', 'usda', 'USDA SR28 11117: Cabbage, chinese (pak-choi), cooked, boiled, drained, without salt', 'active', null),
('Bắp cải sống', 'Cabbage, raw', 'vegetables', 'raw', 'g', 25.0, 1.3, 5.8, 0.1, '[{"vi": "1 chén", "en": "1 cup", "amount": 89.0}]', 'usda', 'USDA SR28 11109: Cabbage, raw', 'active', 'prefer'),
('Kim chi', 'Kimchi', 'vegetables', null, 'g', 15.0, 1.1, 2.4, 0.5, '[{"vi": "½ chén", "en": "½ cup", "amount": 75.0}]', 'usda', 'USDA SR28 11118: Cabbage, kimchi', 'active', null),
('Cà rốt sống', 'Carrot, raw', 'vegetables', 'raw', 'g', 41.0, 0.9, 9.6, 0.2, '[{"vi": "1 củ vừa", "en": "1 medium", "amount": 61.0}]', 'usda', 'USDA SR28 11124: Carrots, raw', 'active', null),
('Cà rốt luộc', 'Carrot, boiled', 'vegetables', 'cooked', 'g', 35.0, 0.8, 8.2, 0.2, '[{"vi": "½ chén", "en": "½ cup", "amount": 78.0}]', 'usda', 'USDA SR28 11125: Carrots, cooked, boiled, drained, without salt', 'active', null),
('Cà chua', 'Tomato', 'vegetables', 'raw', 'g', 18.0, 0.9, 3.9, 0.2, '[{"vi": "1 quả vừa", "en": "1 medium", "amount": 123.0}]', 'usda', 'USDA SR28 11529: Tomatoes, red, ripe, raw, year round average', 'active', 'prefer'),
('Dưa leo', 'Cucumber', 'vegetables', 'raw', 'g', 15.0, 0.7, 3.6, 0.1, '[{"vi": "½ chén", "en": "½ cup", "amount": 52.0}, {"vi": "1 trái", "en": "1 cucumber", "amount": 301.0}]', 'usda', 'USDA SR28 11205: Cucumber, with peel, raw', 'active', 'prefer'),
('Xà lách', 'Leaf lettuce', 'vegetables', 'raw', 'g', 15.0, 1.4, 2.9, 0.1, '[{"vi": "1 chén", "en": "1 cup", "amount": 36.0}]', 'usda', 'USDA SR28 11253: Lettuce, green leaf, raw', 'active', null),
('Ớt chuông đỏ', 'Red bell pepper', 'vegetables', 'raw', 'g', 31.0, 1.0, 6.0, 0.3, '[{"vi": "1 trái vừa", "en": "1 medium", "amount": 119.0}]', 'usda', 'USDA SR28 11821: Peppers, sweet, red, raw', 'active', null),
('Hành tây', 'Onion', 'vegetables', 'raw', 'g', 40.0, 1.1, 9.3, 0.1, '[{"vi": "½ củ", "en": "½ onion", "amount": 55.0}]', 'usda', 'USDA SR28 11282: Onions, raw', 'active', null),
('Nấm trắng', 'White mushrooms', 'vegetables', 'raw', 'g', 22.0, 3.1, 3.3, 0.3, '[{"vi": "1 chén", "en": "1 cup", "amount": 70.0}]', 'usda', 'USDA SR28 11260: Mushrooms, white, raw', 'active', null),
('Đậu que luộc', 'Green beans, boiled', 'vegetables', 'cooked', 'g', 35.0, 1.9, 7.9, 0.3, '[{"vi": "1 chén", "en": "1 cup", "amount": 125.0}]', 'usda', 'USDA SR28 11053: Beans, snap, green, cooked, boiled, drained, without salt', 'active', null),
('Đậu Hà Lan', 'Green peas', 'vegetables', 'cooked', 'g', 84.0, 5.4, 15.6, 0.2, '[{"vi": "½ chén", "en": "½ cup", "amount": 80.0}]', 'usda', 'USDA SR28 11305: Peas, green, cooked, boiled, drained, without salt', 'active', null),
('Măng tây luộc', 'Asparagus, boiled', 'vegetables', 'cooked', 'g', 22.0, 2.4, 4.1, 0.2, '[{"vi": "4 cọng", "en": "4 spears", "amount": 60.0}]', 'usda', 'USDA SR28 11012: Asparagus, cooked, boiled, drained', 'active', null),
('Bí ngòi luộc', 'Zucchini, boiled', 'vegetables', 'cooked', 'g', 15.0, 1.1, 2.7, 0.4, '[{"vi": "1 chén", "en": "1 cup", "amount": 180.0}]', 'usda', 'USDA SR28 11478: Squash, summer, zucchini, includes skin, cooked, boiled, drained, without salt', 'active', null),
('Cà tím luộc', 'Eggplant, boiled', 'vegetables', 'cooked', 'g', 35.0, 0.8, 8.7, 0.2, '[{"vi": "1 chén", "en": "1 cup", "amount": 99.0}]', 'usda', 'USDA SR28 11210: Eggplant, cooked, boiled, drained, without salt', 'active', null),
('Đậu bắp luộc', 'Okra, boiled', 'vegetables', 'cooked', 'g', 22.0, 1.9, 4.5, 0.2, '[{"vi": "½ chén", "en": "½ cup", "amount": 80.0}]', 'usda', 'USDA SR28 11279: Okra, cooked, boiled, drained, without salt', 'active', 'prefer'),
('Khổ qua luộc', 'Bitter melon, boiled', 'vegetables', 'cooked', 'g', 19.0, 0.8, 4.3, 0.2, '[{"vi": "1 chén", "en": "1 cup", "amount": 124.0}]', 'usda', 'USDA SR28 11025: Balsam-pear (bitter gourd), pods, cooked, boiled, drained, without salt', 'active', null),
('Bí đỏ luộc', 'Pumpkin, boiled', 'vegetables', 'cooked', 'g', 20.0, 0.7, 4.9, 0.1, '[{"vi": "1 chén", "en": "1 cup", "amount": 245.0}]', 'usda', 'USDA SR28 11423: Pumpkin, cooked, boiled, drained, without salt', 'active', 'prefer'),
('Giá sống', 'Bean sprouts, raw', 'vegetables', 'raw', 'g', 30.0, 3.0, 5.9, 0.2, '[{"vi": "1 chén", "en": "1 cup", "amount": 104.0}]', 'usda', 'USDA SR28 11043: Mung beans, mature seeds, sprouted, raw', 'active', null),
('Măng luộc', 'Bamboo shoots, boiled', 'vegetables', 'cooked', 'g', 12.0, 1.5, 1.9, 0.2, '[{"vi": "1 chén", "en": "1 cup", "amount": 120.0}]', 'usda', 'USDA SR28 11027: Bamboo shoots, cooked, boiled, drained, without salt', 'active', null),
('Cải xoăn (kale)', 'Kale, raw', 'vegetables', 'raw', 'g', 49.0, 4.3, 8.8, 0.9, '[{"vi": "1 chén", "en": "1 cup", "amount": 67.0}]', 'usda', 'USDA SR28 11233: Kale, raw', 'active', null),
('Cần tây', 'Celery', 'vegetables', 'raw', 'g', 16.0, 0.7, 3.0, 0.2, '[{"vi": "1 cọng", "en": "1 stalk", "amount": 40.0}]', 'usda', 'USDA SR28 11143: Celery, raw', 'active', null),
('Đậu phộng rang', 'Dry-roasted peanuts', 'fats', null, 'g', 587.0, 24.4, 21.3, 49.7, '[{"vi": "1 nắm (28 g)", "en": "1 oz", "amount": 28.0}]', 'usda', 'USDA SR28 16390: Peanuts, all types, dry-roasted, without salt', 'active', null),
('Bơ đậu phộng', 'Peanut butter', 'fats', null, 'g', 598.0, 22.2, 22.3, 51.4, '[{"vi": "1 thìa canh", "en": "1 tbsp", "amount": 16.0}, {"vi": "2 thìa canh", "en": "2 tbsp", "amount": 32.0}]', 'usda', 'USDA SR28 16098: Peanut butter, smooth style, with salt', 'active', null),
('Hạnh nhân', 'Almonds', 'fats', null, 'g', 579.0, 21.1, 21.6, 49.9, '[{"vi": "1 nắm (23 hạt)", "en": "23 almonds", "amount": 28.0}, {"vi": "10 hạt", "en": "10 almonds", "amount": 12.0}]', 'usda', 'USDA SR28 12061: Nuts, almonds', 'active', 'prefer'),
('Hạt điều', 'Cashews', 'fats', null, 'g', 574.0, 15.3, 32.7, 46.4, '[{"vi": "1 nắm (28 g)", "en": "1 oz", "amount": 28.0}]', 'usda', 'USDA SR28 12085: Nuts, cashew nuts, dry roasted, without salt added', 'active', 'prefer'),
('Óc chó', 'Walnuts', 'fats', null, 'g', 654.0, 15.2, 13.7, 65.2, '[{"vi": "1 nắm (14 nửa)", "en": "14 halves", "amount": 28.0}]', 'usda', 'USDA SR28 12155: Nuts, walnuts, english', 'active', 'prefer'),
('Hạt dẻ cười', 'Pistachios', 'fats', null, 'g', 560.0, 20.2, 27.2, 45.3, '[{"vi": "1 nắm (28 g)", "en": "1 oz", "amount": 28.0}]', 'usda', 'USDA SR28 12151: Nuts, pistachio nuts, raw', 'active', null),
('Hạt chia', 'Chia seeds', 'fats', null, 'g', 486.0, 16.5, 42.1, 30.7, '[{"vi": "1 thìa canh", "en": "1 tbsp", "amount": 12.0}]', 'usda', 'USDA SR28 12006: Seeds, chia seeds, dried', 'active', 'prefer'),
('Hạt hướng dương', 'Sunflower seeds', 'fats', null, 'g', 584.0, 20.8, 20.0, 51.5, '[{"vi": "1 nắm (28 g)", "en": "1 oz", "amount": 28.0}]', 'usda', 'USDA SR28 12036: Seeds, sunflower seed kernels, dried', 'active', null),
('Nước cốt dừa (hộp)', 'Canned coconut milk', 'fats', null, 'g', 197.0, 2.0, 2.8, 21.3, '[{"vi": "¼ chén", "en": "¼ cup", "amount": 57.0}]', 'usda', 'USDA SR28 12118: Nuts, coconut milk, canned (liquid expressed from grated meat and water)', 'active', null),
('Dầu ô liu', 'Olive oil', 'fats', null, 'g', 884.0, 0.0, 0.0, 100.0, '[{"vi": "1 thìa cà phê", "en": "1 tsp", "amount": 4.5}, {"vi": "1 thìa canh", "en": "1 tbsp", "amount": 13.5}]', 'usda', 'USDA SR28 04053: Oil, olive, salad or cooking', 'active', 'prefer'),
('Dầu ăn (dầu cải)', 'Canola oil', 'fats', null, 'g', 884.0, 0.0, 0.0, 100.0, '[{"vi": "1 thìa cà phê", "en": "1 tsp", "amount": 4.5}, {"vi": "1 thìa canh", "en": "1 tbsp", "amount": 14.0}]', 'usda', 'USDA SR28 04582: Oil, canola', 'active', null),
('Dầu mè', 'Sesame oil', 'fats', null, 'g', 884.0, 0.0, 0.0, 100.0, '[{"vi": "1 thìa cà phê", "en": "1 tsp", "amount": 4.5}]', 'usda', 'USDA SR28 04058: Oil, sesame, salad or cooking', 'active', null),
('Bơ lạt / bơ mặn', 'Butter', 'fats', null, 'g', 717.0, 0.8, 0.1, 81.1, '[{"vi": "1 thìa cà phê", "en": "1 tsp", "amount": 4.7}, {"vi": "1 thìa canh", "en": "1 tbsp", "amount": 14.2}]', 'usda', 'USDA SR28 01001: Butter, salted', 'active', null),
('Sốt mayonnaise', 'Mayonnaise', 'fats', null, 'g', 680.0, 1.0, 0.6, 74.8, '[{"vi": "1 thìa canh", "en": "1 tbsp", "amount": 13.8}]', 'usda', 'USDA SR28 04025: Salad dressing, mayonnaise, regular', 'active', null),
('Sốt ranch', 'Ranch dressing', 'fats', null, 'g', 430.0, 1.3, 5.9, 44.5, '[{"vi": "1 thìa canh", "en": "1 tbsp", "amount": 15.0}]', 'usda', 'USDA SR28 04639: Salad dressing, ranch dressing, regular', 'active', null),
('Nước mắm', 'Fish sauce', 'sauces', null, 'g', 35.0, 5.1, 3.6, 0.0, '[{"vi": "1 thìa canh", "en": "1 tbsp", "amount": 18.0}]', 'usda', 'USDA SR28 06179: Sauce, fish, ready-to-serve', 'active', null),
('Nước tương', 'Soy sauce', 'sauces', null, 'g', 53.0, 8.1, 4.9, 0.6, '[{"vi": "1 thìa canh", "en": "1 tbsp", "amount": 16.0}]', 'usda', 'USDA SR28 16123: Soy sauce made from soy and wheat (shoyu)', 'active', null),
('Tương đen (hoisin)', 'Hoisin sauce', 'sauces', null, 'g', 220.0, 3.3, 44.1, 3.4, '[{"vi": "1 thìa canh", "en": "1 tbsp", "amount": 16.0}]', 'usda', 'USDA SR28 06175: Sauce, hoisin, ready-to-serve', 'active', null),
('Dầu hào', 'Oyster sauce', 'sauces', null, 'g', 51.0, 1.4, 10.9, 0.2, '[{"vi": "1 thìa canh", "en": "1 tbsp", "amount": 18.0}]', 'usda', 'USDA SR28 06176: Sauce, oyster, ready-to-serve', 'active', null),
('Tương cà', 'Ketchup', 'sauces', null, 'g', 101.0, 1.0, 27.4, 0.1, '[{"vi": "1 thìa canh", "en": "1 tbsp", "amount": 17.0}]', 'usda', 'USDA SR28 11935: Catsup', 'active', null),
('Đường', 'Sugar', 'sauces', null, 'g', 387.0, 0.0, 100.0, 0.0, '[{"vi": "1 thìa cà phê", "en": "1 tsp", "amount": 4.2}, {"vi": "1 thìa canh", "en": "1 tbsp", "amount": 12.6}]', 'usda', 'USDA SR28 19335: Sugars, granulated', 'active', null),
('Mật ong', 'Honey', 'sauces', null, 'g', 304.0, 0.3, 82.4, 0.0, '[{"vi": "1 thìa canh", "en": "1 tbsp", "amount": 21.0}]', 'usda', 'USDA SR28 19296: Honey', 'active', null),
('Sốt hummus', 'Hummus', 'sauces', null, 'g', 166.0, 7.9, 14.3, 9.6, '[{"vi": "2 thìa canh", "en": "2 tbsp", "amount": 30.0}]', 'usda', 'USDA SR28 16158: Hummus, commercial', 'active', null),
('Mứt', 'Jam', 'sweets', null, 'g', 278.0, 0.4, 68.9, 0.1, '[{"vi": "1 thìa canh", "en": "1 tbsp", "amount": 20.0}]', 'usda', 'USDA SR28 19297: Jams and preserves', 'active', null),
('Sô-cô-la đen 70–85%', 'Dark chocolate, 70–85%', 'sweets', null, 'g', 598.0, 7.8, 45.9, 42.6, '[{"vi": "1 ô (10 g)", "en": "1 square", "amount": 10.0}, {"vi": "28 g", "en": "1 oz", "amount": 28.0}]', 'usda', 'USDA SR28 19904: Chocolate, dark, 70-85% cacao solids', 'active', null),
('Sô-cô-la sữa', 'Milk chocolate', 'sweets', null, 'g', 535.0, 7.7, 59.4, 29.7, '[{"vi": "1 thanh", "en": "1 bar", "amount": 44.0}]', 'usda', 'USDA SR28 19120: Candies, milk chocolate', 'active', null),
('Bánh quy sô-cô-la chip', 'Chocolate chip cookie', 'sweets', null, 'g', 492.0, 5.1, 65.4, 24.7, '[{"vi": "1 cái nhỏ", "en": "1 small", "amount": 13.0}, {"vi": "1 cái lớn", "en": "1 large", "amount": 40.0}]', 'usda', 'USDA SR28 18159: Cookies, chocolate chip, commercially prepared, regular, higher fat, enriched', 'active', null),
('Bánh donut', 'Glazed cake doughnut', 'sweets', null, 'g', 426.0, 5.2, 50.8, 22.9, '[{"vi": "1 cái", "en": "1 doughnut", "amount": 45.0}]', 'usda', 'USDA SR28 18250: Doughnuts, cake-type, plain, sugared or glazed', 'active', null),
('Bánh muffin việt quất', 'Blueberry muffin', 'sweets', null, 'g', 375.0, 4.5, 53.0, 16.1, '[{"vi": "1 cái vừa", "en": "1 medium", "amount": 113.0}]', 'usda', 'USDA SR28 18274: Muffins, blueberry, commercially prepared (Includes mini-muffins)', 'active', null),
('Khoai tây chiên lát (chips)', 'Potato chips', 'sweets', null, 'g', 532.0, 6.4, 53.8, 34.0, '[{"vi": "1 gói nhỏ", "en": "1 oz", "amount": 28.0}]', 'usda', 'USDA SR28 19411: Snacks, potato chips, plain, salted', 'active', 'limit'),
('Bắp rang (không dầu)', 'Air-popped popcorn', 'sweets', null, 'g', 387.0, 12.9, 77.8, 4.5, '[{"vi": "3 chén", "en": "3 cups", "amount": 24.0}]', 'usda', 'USDA SR28 19034: Snacks, popcorn, air-popped', 'active', null),
('Cà phê đen không đường', 'Black coffee', 'drinks', null, 'ml', 1.0, 0.1, 0.0, 0.0, '[{"vi": "1 ly", "en": "1 cup", "amount": 240.0}]', 'usda', 'USDA SR28 14209: Beverages, coffee, brewed, prepared with tap water', 'active', null),
('Trà xanh không đường', 'Green tea, unsweetened', 'drinks', null, 'ml', 1.0, 0.2, 0.0, 0.0, '[{"vi": "1 ly", "en": "1 cup", "amount": 240.0}]', 'usda', 'USDA SR28 14278: Beverages, tea, green, brewed, regular', 'active', null),
('Nước ngọt cola', 'Cola', 'drinks', null, 'ml', 43.7, 0.0, 10.8, 0.3, '[{"vi": "1 lon", "en": "1 can", "amount": 355.0}]', 'usda', 'USDA SR28 14148: Beverages, carbonated, cola, regular', 'active', 'limit'),
('Nước cam ép', 'Orange juice', 'drinks', null, 'ml', 47.2, 0.7, 10.9, 0.2, '[{"vi": "1 ly", "en": "1 cup", "amount": 240.0}]', 'usda', 'USDA SR28 09206: Orange juice, raw', 'active', null),
('Nước táo ép', 'Apple juice', 'drinks', null, 'ml', 48.2, 0.1, 11.8, 0.1, '[{"vi": "1 ly", "en": "1 cup", "amount": 240.0}]', 'usda', 'USDA SR28 09016: Apple juice, canned or bottled, unsweetened, without added ascorbic acid', 'active', null),
('Nước dừa tươi', 'Coconut water', 'drinks', null, 'ml', 19.3, 0.7, 3.8, 0.2, '[{"vi": "1 ly", "en": "1 cup", "amount": 240.0}]', 'usda', 'USDA SR28 12119: Nuts, coconut water (liquid from coconuts)', 'active', null),
('Nước tăng lực Red Bull', 'Red Bull', 'drinks', null, 'ml', 44.7, 0.5, 10.6, 0.0, '[{"vi": "1 lon", "en": "1 can", "amount": 250.0}]', 'usda', 'USDA SR28 14154: Beverages, Energy drink, RED BULL', 'active', null),
('Bia', 'Beer, regular', 'drinks', null, 'ml', 43.2, 0.5, 3.6, 0.0, '[{"vi": "1 lon", "en": "1 can", "amount": 355.0}]', 'usda', 'USDA SR28 14003: Alcoholic beverage, beer, regular, all', 'active', 'limit'),
('Bia nhẹ', 'Light beer', 'drinks', null, 'ml', 28.9, 0.2, 1.6, 0.0, '[{"vi": "1 lon", "en": "1 can", "amount": 355.0}]', 'usda', 'USDA SR28 14006: Alcoholic beverage, beer, light', 'active', null),
('Rượu vang đỏ', 'Red wine', 'drinks', null, 'ml', 84.5, 0.1, 2.6, 0.0, '[{"vi": "1 ly", "en": "1 glass (5 oz)", "amount": 148.0}]', 'usda', 'USDA SR28 14096: Alcoholic beverage, wine, table, red', 'active', null),
('Rượu vang trắng', 'White wine', 'drinks', null, 'ml', 81.5, 0.1, 2.6, 0.0, '[{"vi": "1 ly", "en": "1 glass (5 oz)", "amount": 148.0}]', 'usda', 'USDA SR28 14106: Alcoholic beverage, wine, table, white', 'active', null),
('Pizza phô mai', 'Cheese pizza', 'meals', 'cooked', 'g', 266.0, 11.4, 33.3, 9.7, '[{"vi": "1 miếng", "en": "1 slice", "amount": 107.0}, {"vi": "2 miếng", "en": "2 slices", "amount": 214.0}]', 'usda', 'USDA SR28 21299: Fast Food, Pizza Chain, 14" pizza, cheese topping, regular crust', 'active', null),
('Cheeseburger', 'Cheeseburger', 'meals', 'cooked', 'g', 263.0, 13.0, 27.8, 11.8, '[{"vi": "1 cái", "en": "1 burger", "amount": 119.0}]', 'usda', 'USDA SR28 21233: McDONALD''S, Cheeseburger', 'active', null),
('Khoai tây chiên', 'French fries', 'meals', 'cooked', 'g', 323.0, 3.4, 42.6, 15.5, '[{"vi": "1 phần nhỏ", "en": "1 small", "amount": 71.0}, {"vi": "1 phần vừa", "en": "1 medium", "amount": 117.0}]', 'usda', 'USDA SR28 21238: McDONALD''S, french fries', 'active', 'limit'),
('Gà viên chiên (nuggets)', 'Chicken nuggets', 'meals', 'cooked', 'g', 302.0, 15.8, 15.1, 19.8, '[{"vi": "6 miếng", "en": "6 pieces", "amount": 95.0}, {"vi": "10 miếng", "en": "10 pieces", "amount": 159.0}]', 'usda', 'USDA SR28 21309: McDONALD''S, Chicken McNUGGETS', 'active', 'limit'),
('Cơm chiên (không thịt)', 'Fried rice, no meat', 'meals', 'cooked', 'g', 174.0, 4.0, 32.8, 3.0, '[{"vi": "1 chén", "en": "1 cup", "amount": 137.0}, {"vi": "1 dĩa", "en": "1 plate", "amount": 300.0}]', 'usda', 'USDA SR28 36602: Restaurant, Chinese, fried rice, without meat', 'active', null),
('Súp hoành thánh', 'Wonton soup', 'meals', 'cooked', 'g', 32.0, 2.1, 5.2, 0.3, '[{"vi": "1 chén", "en": "1 cup", "amount": 241.0}]', 'usda', 'USDA SR28 27002: Soup, wonton, Chinese restaurant', 'active', null),
('Chả giò heo (egg roll)', 'Pork egg roll', 'meals', 'cooked', 'g', 222.0, 9.9, 29.5, 7.2, '[{"vi": "1 cuốn", "en": "1 roll", "amount": 85.0}]', 'usda', 'USDA SR28 22953: Egg rolls, pork, refrigerated, heated', 'active', null),
('Ức gà bỏ da (sống)', 'Chicken breast, skinless (raw)', 'protein', 'raw', 'g', 120.0, 22.5, 0.0, 2.6, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}, {"vi": "150 g", "en": "150 g", "amount": 150.0}]', 'usda', 'USDA SR28 05062: Chicken, broiler or fryers, breast, skinless, boneless, meat only, raw', 'active', null),
('Đùi gà bỏ da (sống)', 'Chicken thigh, skinless (raw)', 'protein', 'raw', 'g', 121.0, 19.7, 0.0, 4.1, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 05096: Chicken, broilers or fryers, dark meat, thigh, meat only, raw', 'active', null),
('Thịt bò 10% mỡ (sống)', 'Ground beef, 10% fat (raw)', 'protein', 'raw', 'g', 176.0, 20.0, 0.0, 10.0, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 23562: Beef, ground, 90% lean meat / 10% fat, raw', 'active', null),
('Thăn nội heo (sống)', 'Pork tenderloin (raw)', 'protein', 'raw', 'g', 109.0, 20.9, 0.0, 2.2, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 10060: Pork, fresh, loin, tenderloin, separable lean only, raw', 'active', null),
('Thăn heo lẫn mỡ (sống)', 'Pork loin with fat (raw)', 'protein', 'raw', 'g', 198.0, 19.7, 0.0, 12.6, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 10020: Pork, fresh, loin, whole, separable lean and fat, raw', 'active', null),
('Thịt heo xay (sống)', 'Ground pork (raw)', 'protein', 'raw', 'g', 263.0, 16.9, 0.0, 21.2, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 10219: Pork, fresh, ground, raw', 'active', null),
('Cá hồi tự nhiên (sống)', 'Wild salmon (raw)', 'protein', 'raw', 'g', 142.0, 19.8, 0.0, 6.3, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 15076: Fish, salmon, Atlantic, wild, raw', 'active', null),
('Cá rô phi (sống)', 'Tilapia (raw)', 'protein', 'raw', 'g', 96.0, 20.1, 0.0, 1.7, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 15261: Fish, tilapia, raw', 'active', null),
('Cá da trơn nuôi (sống)', 'Farmed catfish (raw)', 'protein', 'raw', 'g', 119.0, 15.2, 0.0, 5.9, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 15234: Fish, catfish, channel, farmed, raw', 'active', null),
('Cá tuyết (sống)', 'Cod (raw)', 'protein', 'raw', 'g', 82.0, 17.8, 0.0, 0.7, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 15015: Fish, cod, Atlantic, raw', 'active', null),
('Tôm (sống)', 'Shrimp (raw)', 'protein', 'raw', 'g', 85.0, 20.1, 0.0, 0.5, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 15270: Crustaceans, shrimp, raw (not previously frozen)', 'active', null),
('Mực (sống)', 'Squid (raw)', 'protein', 'raw', 'g', 92.0, 15.6, 3.1, 1.4, '[{"vi": "100 g", "en": "100 g", "amount": 100.0}]', 'usda', 'USDA SR28 15175: Mollusks, squid, mixed species, raw', 'active', null),
('Trứng gà (sống, không vỏ)', 'Egg (raw, no shell)', 'protein', 'raw', 'g', 143.0, 12.6, 0.7, 9.5, '[{"vi": "1 quả", "en": "1 egg", "amount": 50.0}, {"vi": "2 quả", "en": "2 eggs", "amount": 100.0}]', 'usda', 'USDA SR28 01123: Egg, whole, raw, fresh', 'active', null),
('Gạo trắng (khô)', 'White rice (dry)', 'grains', 'raw', 'g', 365.0, 7.1, 80.0, 0.7, '[{"vi": "½ chén", "en": "½ cup", "amount": 93.0}]', 'usda', 'USDA SR28 20044: Rice, white, long-grain, regular, raw, enriched', 'active', null),
('Gạo nếp (khô)', 'Sticky rice (dry)', 'grains', 'raw', 'g', 370.0, 6.8, 81.7, 0.6, '[{"vi": "½ chén", "en": "½ cup", "amount": 93.0}]', 'usda', 'USDA SR28 20054: Rice, white, glutinous, unenriched, uncooked', 'active', null),
('Khoai tây (sống)', 'Potato (raw)', 'grains', 'raw', 'g', 77.0, 2.0, 17.5, 0.1, '[{"vi": "1 củ vừa", "en": "1 medium", "amount": 213.0}]', 'usda', 'USDA SR28 11352: Potatoes, flesh and skin, raw', 'active', null),
('Bắp ngọt (sống)', 'Sweet corn (raw)', 'grains', 'raw', 'g', 86.0, 3.3, 18.7, 1.4, '[{"vi": "1 trái vừa", "en": "1 medium ear", "amount": 90.0}]', 'usda', 'USDA SR28 11167: Corn, sweet, yellow, raw', 'active', null),
('Hạt macca', 'Macadamia nuts', 'fats', null, 'g', 718.0, 7.9, 13.8, 75.8, '[{"vi": "1 nắm (28 g)", "en": "1 oz", "amount": 28.0}]', 'usda', 'USDA SR28 12131: Nuts, macadamia nuts, raw', 'active', null),
('Bơ hạnh nhân', 'Almond butter', 'fats', null, 'g', 614.0, 21.0, 18.8, 55.5, '[{"vi": "1 thìa canh", "en": "1 tbsp", "amount": 16.0}]', 'usda', 'USDA SR28 12195: Nuts, almond butter, plain, without salt added', 'active', null),
('Dầu đậu phộng', 'Peanut oil', 'fats', null, 'g', 884.0, 0.0, 0.0, 100.0, '[{"vi": "1 thìa cà phê", "en": "1 tsp", "amount": 4.5}]', 'usda', 'USDA SR28 04042: Oil, peanut, salad or cooking', 'active', null),
('Phở bò', 'Beef pho', 'meals', 'cooked', 'g', 63.6, 4.6, 7.3, 1.7, '[{"vi": "1 tô", "en": "1 bowl", "amount": 780}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 20134:200,13067:80,06170:450,04002:5,11282:15,11043:30', 'review', null),
('Phở gà', 'Chicken pho', 'meals', 'cooked', 'g', 57.2, 3.5, 6.8, 1.7, '[{"vi": "1 tô", "en": "1 bowl", "amount": 780}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 20134:200,05098:80,06194:450,04002:5,11282:15,11043:30', 'review', null),
('Bún bò Huế', 'Spicy beef noodle soup (bun bo Hue)', 'meals', 'cooked', 'g', 73.9, 5.6, 7.4, 2.3, '[{"vi": "1 tô", "en": "1 bowl", "amount": 810}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 20134:220,13228:60,10011:40,06170:450,04582:10,11043:30', 'review', null),
('Bún riêu cua', 'Crab noodle soup (bun rieu)', 'meals', 'cooked', 'g', 70.6, 3.8, 7.6, 2.8, '[{"vi": "1 tô", "en": "1 bowl", "amount": 775}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 20134:200,16129:40,15140:40,01129:25,11529:60,04582:10,06170:400', 'review', null),
('Hủ tiếu', 'Pork and shrimp noodle soup (hu tieu)', 'meals', 'cooked', 'g', 71.1, 5.1, 7.1, 2.3, '[{"vi": "1 tô", "en": "1 bowl", "amount": 755}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 20134:200,10220:40,15151:30,10011:30,06170:450,04582:5', 'review', null),
('Bún chả', 'Grilled pork with noodles (bun cha)', 'meals', 'cooked', 'g', 149.5, 9.2, 14.6, 5.7, '[{"vi": "1 phần", "en": "1 serving", "amount": 380}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 20134:180,10081:120,19335:10,06179:20,11253:50', 'review', null),
('Bún thịt nướng chả giò', 'Grilled pork noodle bowl with egg roll', 'meals', 'cooked', 'g', 159.7, 8.4, 17.9, 6.0, '[{"vi": "1 tô", "en": "1 bowl", "amount": 430}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 20134:180,10081:90,22953:60,16390:10,06179:20,19335:10,11253:40,11124:20', 'review', null),
('Cơm tấm sườn trứng', 'Broken rice with pork chop and egg', 'meals', 'cooked', 'g', 159.6, 8.7, 16.6, 6.1, '[{"vi": "1 dĩa", "en": "1 plate", "amount": 489}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 20045:250,10030:120,01128:46,19335:8,04582:5,11205:40,06179:20', 'review', null),
('Cơm gà (đùi có da)', 'Chicken and rice', 'meals', 'cooked', 'g', 157.5, 8.4, 17.3, 5.6, '[{"vi": "1 dĩa", "en": "1 plate", "amount": 415}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 20045:250,05094:120,04582:5,11205:40', 'review', null),
('Bánh mì thịt', 'Vietnamese pork sandwich (banh mi)', 'meals', 'cooked', 'g', 214.3, 12.8, 22.2, 8.1, '[{"vi": "1 ổ", "en": "1 sandwich", "amount": 257}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 18029:100,10011:50,07029:30,07053:15,04025:12,11124:20,11205:30', 'review', null),
('Bánh mì trứng', 'Egg banh mi', 'meals', 'cooked', 'g', 226.2, 10.2, 23.2, 10.2, '[{"vi": "1 ổ", "en": "1 sandwich", "amount": 232}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 18029:100,01128:92,04025:10,11205:30', 'review', null),
('Gỏi cuốn tôm thịt', 'Fresh spring roll', 'meals', 'cooked', 'g', 126.0, 11.0, 14.7, 2.1, '[{"vi": "1 cuốn", "en": "1 roll", "amount": 92}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 20061:10,20134:20,15151:20,10011:15,11253:15,W:12', 'review', null),
('Chả giò (cuốn nhỏ)', 'Fried spring roll, small', 'meals', 'cooked', 'g', 346.1, 13.0, 21.4, 22.9, '[{"vi": "1 cuốn", "en": "1 roll", "amount": 36}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 10220:15,18368:8,04582:5,16082:3,11124:5', 'review', null),
('Bánh xèo', 'Crispy pancake (banh xeo)', 'meals', 'cooked', 'g', 195.8, 8.0, 15.8, 11.3, '[{"vi": "1 cái", "en": "1 pancake", "amount": 345}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 20061:60,12118:40,04582:25,10011:40,15151:40,11043:80,W:60', 'review', null),
('Bánh cuốn thịt', 'Steamed rice rolls with pork', 'meals', 'cooked', 'g', 155.1, 5.7, 18.5, 6.3, '[{"vi": "1 dĩa", "en": "1 plate", "amount": 273}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 20061:60,W:120,10220:40,04582:8,11043:30,06179:15', 'review', null),
('Bánh bao thịt trứng', 'Steamed pork bun', 'meals', 'cooked', 'g', 269.2, 10.7, 36.0, 8.7, '[{"vi": "1 cái", "en": "1 bun", "amount": 139}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 20081:55,10220:30,01129:12,19335:8,04582:4,W:30', 'review', null),
('Mì xào bò', 'Beef stir-fried noodles', 'meals', 'cooked', 'g', 152.0, 8.6, 13.6, 7.0, '[{"vi": "1 dĩa", "en": "1 plate", "amount": 385}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 20110:200,13067:80,11117:80,04582:15,16123:10', 'review', null),
('Thịt kho trứng', 'Braised pork and egg', 'meals', 'cooked', 'g', 156.5, 12.9, 4.8, 9.2, '[{"vi": "1 phần", "en": "1 serving", "amount": 253}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 10081:100,01129:50,19335:8,06179:15,12119:80', 'review', null),
('Cá kho tộ', 'Caramelized braised fish', 'meals', 'cooked', 'g', 161.3, 15.7, 5.9, 8.0, '[{"vi": "1 phần", "en": "1 serving", "amount": 146}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 15235:120,19335:8,06179:15,04582:3', 'review', null),
('Bò kho (không bánh)', 'Beef stew (no bread)', 'meals', 'cooked', 'g', 95.5, 11.4, 2.9, 4.1, '[{"vi": "1 tô", "en": "1 bowl", "amount": 392}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 13228:120,11125:60,06170:200,04582:8,19335:4', 'review', null),
('Cà ri gà', 'Chicken curry', 'meals', 'cooked', 'g', 144.2, 8.2, 4.9, 10.4, '[{"vi": "1 tô", "en": "1 bowl", "amount": 385}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 05094:120,12118:80,11367:80,06194:100,04582:5', 'review', null),
('Bò lúc lắc', 'Shaking beef', 'meals', 'cooked', 'g', 182.7, 17.9, 3.8, 10.3, '[{"vi": "1 phần", "en": "1 serving", "amount": 253}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 13452:150,04582:10,11282:40,11821:40,16123:10,19335:3', 'review', null),
('Canh chua cá', 'Sour fish soup', 'meals', 'cooked', 'g', 37.8, 3.2, 4.2, 1.1, '[{"vi": "1 tô", "en": "1 bowl", "amount": 468}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 15235:60,11529:50,09266:40,11279:30,11043:30,19335:8,06194:250', 'review', null),
('Canh rau thịt bằm', 'Greens and pork soup', 'meals', 'cooked', 'g', 30.4, 2.9, 1.1, 1.7, '[{"vi": "1 chén", "en": "1 bowl", "amount": 280}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 11458:60,10220:20,06194:200', 'review', null),
('Rau muống xào tỏi', 'Water spinach with garlic', 'meals', 'cooked', 'g', 75.1, 2.2, 4.3, 6.1, '[{"vi": "1 dĩa", "en": "1 plate", "amount": 170}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 11504:150,04582:10,11215:5,06179:5', 'review', null),
('Đậu hũ sốt cà', 'Tofu in tomato sauce', 'meals', 'cooked', 'g', 183.8, 11.0, 7.9, 13.6, '[{"vi": "1 phần", "en": "1 serving", "amount": 216}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 16129:120,11529:80,04582:5,19335:3,06179:8', 'review', null),
('Trứng chiên thịt', 'Vietnamese pork omelette', 'meals', 'cooked', 'g', 236.8, 16.2, 0.6, 18.3, '[{"vi": "1 phần", "en": "1 serving", "amount": 125}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 01128:92,10220:30,04582:3', 'review', null),
('Gỏi gà bắp cải', 'Chicken cabbage salad', 'meals', 'cooked', 'g', 100.9, 11.7, 7.6, 2.8, '[{"vi": "1 dĩa", "en": "1 plate", "amount": 251}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 05064:80,11109:120,11124:20,16390:8,19335:8,06179:15', 'review', null),
('Cháo gà', 'Chicken congee', 'meals', 'cooked', 'g', 56.9, 5.0, 7.3, 0.6, '[{"vi": "1 tô", "en": "1 bowl", "amount": 480}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 20045:120,05064:60,06194:300', 'review', null),
('Xôi đậu xanh', 'Sticky rice with mung bean', 'meals', 'cooked', 'g', 118.0, 2.8, 20.3, 2.8, '[{"vi": "1 phần", "en": "1 serving", "amount": 241}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 20055:180,16081:40,12118:15,04582:3,19335:3', 'review', null),
('Chè đậu xanh', 'Sweet mung bean soup', 'meals', 'cooked', 'g', 102.3, 3.0, 17.6, 2.7, '[{"vi": "1 chén", "en": "1 bowl", "amount": 255}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 16081:100,19335:25,12118:30,W:100', 'review', null),
('Cà phê sữa đá', 'Vietnamese iced milk coffee', 'meals', 'cooked', 'g', 81.0, 2.1, 13.6, 2.2, '[{"vi": "1 ly (chưa tính đá)", "en": "1 glass (without ice)", "amount": 160}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 14209:120,01095:40', 'review', null),
('Bạc xỉu', 'White coffee (bac xiu)', 'meals', 'cooked', 'g', 92.8, 3.3, 12.4, 3.5, '[{"vi": "1 ly (chưa tính đá)", "en": "1 glass (without ice)", "amount": 170}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 14209:40,01095:30,01077:100', 'review', null),
('Trà sữa trân châu', 'Milk tea with pearls', 'meals', 'cooked', 'g', 55.1, 0.5, 12.3, 0.5, '[{"vi": "1 ly (chưa tính đá)", "en": "1 cup (without ice)", "amount": 500}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 14355:300,01077:80,19335:30,20068:30,W:60', 'review', 'limit'),
('Sinh tố bơ', 'Avocado smoothie', 'meals', 'cooked', 'g', 146.6, 3.2, 13.2, 9.9, '[{"vi": "1 ly (chưa tính đá)", "en": "1 glass (without ice)", "amount": 230}]', 'estimate', 'Calculated from USDA SR28 ingredients (g): 09037:120,01095:30,01077:80', 'review', null),
('Phở bò (phần FxA)', 'Beef pho (FxA portion)', 'meals', 'cooked', 'g', 57.9, 4.2, 7.2, 1.3, '[{"vi": "1 phần", "en": "1 serving", "amount": 542}]', 'studio', 'FxA meal plan: Bún / bánh phở (chín) 125 g; Thịt bò 10% mỡ (sống) 70 g; Nước dùng bò 280 g; Giá đỗ 40 g; Hành tây 20 g; Nước mắm 7 g', 'active', null),
('Tôm tỏi, cơm gạo lứt (phần FxA)', 'Garlic shrimp with brown rice (FxA portion)', 'meals', 'cooked', 'g', 95.8, 9.6, 8.7, 3.3, '[{"vi": "1 phần", "en": "1 serving", "amount": 335}]', 'studio', 'FxA meal plan: Tôm tỏi (chín) 105 g; Trứng gà luộc 20 g; Cơm gạo lứt (chín) 80 g; Dâu tây 30 g; Bông cải xanh 50 g; Giá đỗ 50 g', 'active', null),
('Bánh mì trứng ốp la (phần FxA)', 'Fried egg banh mi (FxA portion)', 'meals', 'cooked', 'g', 134.9, 7.3, 14.7, 5.2, '[{"vi": "1 phần", "en": "1 serving", "amount": 232}]', 'studio', 'FxA meal plan: Bánh mì Việt Nam 55 g; Trứng gà nguyên quả (sống) 80 g; Dưa chuột 65 g; Cà rốt 25 g; Dầu hạt cải 3 g; Nước tương 4 g', 'active', null),
('Cơm cá kho tộ, rau muống luộc (phần FxA)', 'Braised fish, rice and water spinach (FxA portion)', 'meals', 'cooked', 'g', 94.4, 6.5, 12.1, 1.8, '[{"vi": "1 phần", "en": "1 serving", "amount": 338}]', 'studio', 'FxA meal plan: Cơm trắng (chín) 110 g; Cá da trơn nuôi (sống) 105 g; Rau muống 110 g; Nước mắm 9 g; Đường trắng 4 g', 'active', null),
('Cơm tấm sườn nướng (phần FxA)', 'Grilled pork chop with broken rice (FxA portion)', 'meals', 'cooked', 'g', 114.9, 7.6, 13.8, 2.9, '[{"vi": "1 phần", "en": "1 serving", "amount": 276}]', 'studio', 'FxA meal plan: Cơm trắng (chín) 105 g; Cốt lết heo nướng (chín) 60 g; Dưa chuột 70 g; Cà rốt 30 g; Nước mắm 8 g; Đường trắng 3 g', 'active', null),
('Bún chả (phần FxA)', 'Grilled pork with noodles (FxA portion)', 'meals', 'cooked', 'g', 102.6, 6.1, 11.9, 3.2, '[{"vi": "1 phần", "en": "1 serving", "amount": 310}]', 'studio', 'FxA meal plan: Bún / bánh phở (chín) 110 g; Thăn heo lẫn mỡ (sống) 80 g; Rau lá trộn salad 75 g; Cà rốt 30 g; Nước mắm 11 g; Đường trắng 4 g', 'active', null),
('Canh chua cá, cơm trắng (phần FxA)', 'Sour fish soup with rice (FxA portion)', 'meals', 'cooked', 'g', 83.6, 6.3, 10.6, 1.8, '[{"vi": "1 phần", "en": "1 serving", "amount": 379}]', 'studio', 'FxA meal plan: Cơm trắng (chín) 95 g; Cá, trung bình (sống) 110 g; Cà chua 75 g; Dứa (thơm) 45 g; Đậu bắp 45 g; Nước mắm 9 g', 'active', null),
('Tôm rim, canh bí đỏ, cơm (phần FxA)', 'Braised shrimp, pumpkin soup and rice (FxA portion)', 'meals', 'cooked', 'g', 84.7, 7.0, 11.0, 1.3, '[{"vi": "1 phần", "en": "1 serving", "amount": 372}]', 'studio', 'FxA meal plan: Cơm trắng (chín) 95 g; Tôm (sống) 110 g; Bí ngô (bí đỏ) 150 g; Dầu hạt cải 4 g; Nước mắm 9 g; Đường trắng 4 g', 'active', null),
('Gỏi gà bắp cải, cơm trắng (phần FxA)', 'Chicken cabbage salad with rice (FxA portion)', 'meals', 'cooked', 'g', 90.0, 8.3, 10.5, 1.7, '[{"vi": "1 phần", "en": "1 serving", "amount": 351}]', 'studio', 'FxA meal plan: Cơm trắng (chín) 90 g; Ức gà bỏ da (sống) 95 g; Bắp cải 120 g; Cà rốt 30 g; Đậu phộng (lạc) 8 g; Nước mắm 8 g', 'active', null)
on conflict do nothing;
