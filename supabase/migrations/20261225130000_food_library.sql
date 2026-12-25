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

-- Seed, one food per line, made by scripts/food-library/build.py. Fields:
-- Vietnamese|English|category|state|unit (empty: g)|kcal|protein|carbs|fat|portions vi~en=amount;...|source|reference|guidance
-- Calculated dishes (estimate) start in review.
insert into public.foods (name_vi, name_en, category, food_state, base_unit, kcal, protein_g, carbs_g, fat_g, portions, source, source_ref, status, guidance)
select f[1], f[2], f[3], nullif(f[4], ''), coalesce(nullif(f[5], ''), 'g'), f[6]::numeric, f[7]::numeric, f[8]::numeric, f[9]::numeric,
  (select jsonb_agg(jsonb_build_object('vi', split_part(p.v, '~', 1), 'en', split_part(split_part(p.v, '~', 2), '=', 1), 'amount', split_part(p.v, '=', 2)::numeric) order by p.n)
   from unnest(string_to_array(f[10], ';')) with ordinality p(v, n)),
  f[11], f[12], case when f[11] = 'estimate' then 'review' else 'active' end, nullif(f[13], '')
from (select string_to_array(line, '|') as f from unnest(string_to_array(btrim($foods$
Cơm trắng|White rice|grains|cooked||130|2.7|28.2|0.3|1 chén~1 cup=158;½ chén~½ cup=79;1½ chén~1½ cups=237|usda|USDA SR28 20045|
Cơm gạo tròn (kiểu Nhật)|Short-grain white rice|grains|cooked||130|2.4|28.7|0.2|1 chén~1 cup=186|usda|USDA SR28 20053|
Cơm gạo lứt|Brown rice|grains|cooked||123|2.7|25.6|1|1 chén~1 cup=202;½ chén~½ cup=101|usda|USDA SR28 20037|prefer
Cơm nếp (xôi trắng)|Sticky rice|grains|cooked||97|2|21.1|0.2|1 chén~1 cup=174|usda|USDA SR28 20055|
Bún / bánh phở|Rice noodles|grains|cooked||108|1.8|24|0.2|1 chén~1 cup=176|usda|USDA SR28 20134|
Miến khô|Glass noodles, dry|grains|raw||351|0.2|86.1|0.1|1 nắm~1 handful=40|usda|USDA SR28 16082|
Mì trứng|Egg noodles|grains|cooked||138|4.5|25.2|2.1|1 chén~1 cup=160|usda|USDA SR28 20110|
Mì Ý (nui, spaghetti)|Pasta|grains|cooked||158|5.8|30.9|0.9|1 chén~1 cup=140|usda|USDA SR28 20121|
Yến mạch khô|Oats, dry|grains|raw||379|13.2|67.7|6.5|½ chén~½ cup=40;⅓ chén~⅓ cup=27|usda|USDA SR28 08120|prefer
Cháo yến mạch (nấu nước)|Oatmeal, cooked with water|grains|cooked||71|2.5|12|1.5|1 chén~1 cup=234|usda|USDA SR28 08121|
Hạt diêm mạch (quinoa)|Quinoa|grains|cooked||120|4.4|21.3|1.9|1 chén~1 cup=185|usda|USDA SR28 20137|
Couscous|Couscous|grains|cooked||112|3.8|23.2|0.2|1 chén~1 cup=157|usda|USDA SR28 20029|
Bánh mì trắng (lát)|White bread|grains|||266|8.8|49.4|3.3|1 lát~1 slice=29;2 lát~2 slices=58|usda|USDA SR28 18069|
Bánh mì nguyên cám (lát)|Whole-wheat bread|grains|||252|12.4|42.7|3.5|1 lát~1 slice=32;2 lát~2 slices=64|usda|USDA SR28 18075|prefer
Bánh mì baguette (không nhân)|Baguette, plain|grains|||272|10.8|51.9|2.4|½ ổ~½ loaf=60;1 ổ nhỏ~1 small loaf=100|usda|USDA SR28 18029|
Bánh mì bagel|Bagel, plain|grains|||264|10.6|52.4|1.3|1 cái vừa~1 medium=105|usda|USDA SR28 18001|
Bánh tortilla bột mì|Flour tortilla|grains|||306|8.2|49.4|8|1 cái vừa~1 medium=48;1 cái lớn~1 large=72|usda|USDA SR28 18364|
Bánh sừng bò (croissant)|Butter croissant|grains|||406|8.2|45.8|21|1 cái vừa~1 medium=57|usda|USDA SR28 18239|
Bánh pancake|Pancakes, plain|grains|cooked||227|6.4|28.3|9.7|1 cái~1 pancake=38|usda|USDA SR28 18293|
Ngũ cốc corn flakes|Corn flakes|grains|||357|7.5|84.1|0.4|1 chén~1 cup=28|usda|USDA SR28 08020|
Granola|Granola|grains|||489|13.7|53.9|24.3|½ chén~½ cup=61|usda|USDA SR28 08037|
Khoai tây luộc|Boiled potato|grains|cooked||86|1.7|20|0.1|1 củ vừa~1 medium=167|usda|USDA SR28 11367|prefer
Khoai lang nướng|Baked sweet potato|grains|cooked||90|2|20.7|0.1|1 củ vừa~1 medium=114|usda|USDA SR28 11508|
Khoai lang luộc|Boiled sweet potato|grains|cooked||76|1.4|17.7|0.1|1 củ vừa~1 medium=151|usda|USDA SR28 11510|prefer
Khoai môn|Taro|grains|cooked||142|0.5|34.6|0.1|1 chén~1 cup=132|usda|USDA SR28 11519|prefer
Bắp luộc|Corn on the cob|grains|cooked||96|3.4|21|1.5|1 trái vừa~1 medium ear=103;1 chén hạt~1 cup kernels=149|usda|USDA SR28 11168|prefer
Ức gà (không da)|Chicken breast, skinless|protein|cooked||165|31|0|3.6|100 g~100 g=100;150 g~150 g=150;½ ức~½ breast=86|usda|USDA SR28 05064|prefer
Ức gà (có da)|Chicken breast, with skin|protein|cooked||197|29.8|0|7.8|100 g~100 g=100;150 g~150 g=150|usda|USDA SR28 05060|
Đùi gà (không da)|Chicken thigh, skinless|protein|cooked||179|24.8|0|8.2|1 cái~1 thigh=116;100 g~100 g=100|usda|USDA SR28 05098|prefer
Đùi gà (có da)|Chicken thigh, with skin|protein|cooked||232|23.3|0|14.7|1 cái~1 thigh=137;100 g~100 g=100|usda|USDA SR28 05094|
Tỏi gà (có da)|Chicken drumstick, with skin|protein|cooked||191|23.4|0|10.2|1 cái~1 drumstick=105|usda|USDA SR28 05069|
Cánh gà|Chicken wing|protein|cooked||254|23.8|0|16.9|1 cái~1 wing=85|usda|USDA SR28 05103|
Gà xay|Ground chicken|protein|cooked||189|23.3|0|10.9|100 g~100 g=100|usda|USDA SR28 05333|
Ức gà tây|Turkey breast|protein|cooked||147|30.1|0|2.1|100 g~100 g=100|usda|USDA SR28 05220|
Gà tây xay|Ground turkey|protein|cooked||203|27.4|0|10.4|100 g~100 g=100|usda|USDA SR28 05306|
Thịt vịt (có da)|Duck, with skin|protein|cooked||337|19|0|28.4|100 g~100 g=100|usda|USDA SR28 05140|
Thịt vịt (không da)|Duck, skinless|protein|cooked||201|23.5|0|11.2|100 g~100 g=100|usda|USDA SR28 05142|
Bò xay 90% nạc|Ground beef, 90% lean|protein|cooked||217|26.1|0|11.8|100 g~100 g=100;1 miếng~1 patty=85|usda|USDA SR28 23563|
Bò xay 80% nạc|Ground beef, 80% lean|protein|cooked||270|25.8|0|17.8|100 g~100 g=100;1 miếng~1 patty=85|usda|USDA SR28 23573|
Bò bít tết (thăn ngoại)|Sirloin steak|protein|cooked||219|29|0|10.5|100 g~100 g=100;200 g~200 g=200|usda|USDA SR28 13452|
Thịt bò nạm (flank)|Flank steak|protein|cooked||202|27.6|0|9.3|100 g~100 g=100|usda|USDA SR28 13067|
Bắp bò|Beef shank, lean|protein|cooked||201|33.7|0|6.4|100 g~100 g=100|usda|USDA SR28 13228|
Sườn bò|Beef short ribs|protein|cooked||471|21.6|0|42|100 g~100 g=100|usda|USDA SR28 13148|
Thăn heo nạc|Pork tenderloin|protein|cooked||143|26.2|0|3.5|100 g~100 g=100|usda|USDA SR28 10061|prefer
Sườn heo cốt lết|Pork chop|protein|cooked||231|23.7|0|14.3|1 miếng~1 chop=120;100 g~100 g=100|usda|USDA SR28 10030|
Thịt đùi heo nạc|Pork leg, lean|protein|cooked||211|29.4|0|9.4|100 g~100 g=100|usda|USDA SR28 10011|
Thịt vai heo|Pork shoulder|protein|cooked||267|25.1|0|17.7|100 g~100 g=100|usda|USDA SR28 10081|
Thịt heo xay|Ground pork|protein|cooked||297|25.7|0|20.8|100 g~100 g=100|usda|USDA SR28 10220|
Sườn non heo|Pork spareribs|protein|cooked||397|29.1|0|30.3|100 g~100 g=100|usda|USDA SR28 10089|
Thịt ba chỉ (cân lúc sống)|Pork belly (raw weight)|protein|raw||518|9.3|0|53|100 g~100 g=100|usda|USDA SR28 10005|
Thịt xông khói|Bacon|protein|cooked||468|33.9|1.7|35.1|1 lát~1 slice=11.5;3 lát~3 slices=34.5|usda|USDA SR28 10862|limit
Giăm bông lát|Sliced ham|protein|||163|16.6|3.8|8.6|1 lát~1 slice=28|usda|USDA SR28 07029|
Xúc xích bò|Beef hot dog sausage|protein|cooked||322|11.7|2.7|29.4|1 cây~1 sausage=48|usda|USDA SR28 07945|limit
Đùi cừu nạc|Lamb leg, lean|protein|cooked||180|28.2|0|6.7|100 g~100 g=100|usda|USDA SR28 17018|
Cá hồi|Salmon|protein|cooked||206|22.1|0|12.3|100 g~100 g=100;½ phi lê~½ fillet=178|usda|USDA SR28 15237|prefer
Cá ngừ hộp (ngâm nước)|Canned tuna in water|protein|||86|19.4|0|1|1 hộp~1 can=165;½ hộp~½ can=83|usda|USDA SR28 15121|prefer
Cá tuyết|Cod|protein|cooked||105|22.8|0|0.9|100 g~100 g=100|usda|USDA SR28 15016|
Cá rô phi|Tilapia|protein|cooked||128|26.1|0|2.6|100 g~100 g=100|usda|USDA SR28 15262|prefer
Cá catfish (da trơn)|Catfish|protein|cooked||144|18.4|0|7.2|100 g~100 g=100|usda|USDA SR28 15235|
Cá thu|Mackerel|protein|cooked||262|23.9|0|17.8|100 g~100 g=100|usda|USDA SR28 15047|
Cá mòi hộp (ngâm dầu)|Canned sardines in oil|protein|||208|24.6|0|11.4|1 hộp~1 can=92|usda|USDA SR28 15088|
Cá hồng (snapper)|Snapper|protein|cooked||128|26.3|0|1.7|100 g~100 g=100|usda|USDA SR28 15102|
Cá hồi vân (trout)|Rainbow trout|protein|cooked||168|23.8|0|7.4|100 g~100 g=100|usda|USDA SR28 15241|
Tôm|Shrimp|protein|cooked||119|22.8|1.5|1.7|100 g~100 g=100;4 con lớn~4 large=22|usda|USDA SR28 15151|prefer
Thịt cua|Crab meat|protein|cooked||83|17.9|0|0.7|100 g~100 g=100|usda|USDA SR28 15140|
Mực chiên|Fried squid|protein|cooked||175|17.9|7.8|7.5|100 g~100 g=100|usda|USDA SR28 15176|
Nghêu|Clams|protein|cooked||148|25.6|5.1|1.9|100 g~100 g=100|usda|USDA SR28 15159|
Trứng gà luộc|Boiled egg|protein|cooked||155|12.6|1.1|10.6|1 quả~1 egg=50;2 quả~2 eggs=100|usda|USDA SR28 01129|prefer
Trứng gà chiên|Fried egg|protein|cooked||196|13.6|0.8|14.8|1 quả~1 egg=46;2 quả~2 eggs=92|usda|USDA SR28 01128|
Lòng trắng trứng|Egg white|protein|raw||52|10.9|0.7|0.2|1 quả~1 egg white=33;3 quả~3 egg whites=99|usda|USDA SR28 01124|
Đậu hũ (cứng vừa)|Tofu, firm|protein|||78|9|2.9|4.2|¼ hộp~¼ block=81|usda|USDA SR28 16126|
Đậu hũ non|Soft tofu|protein|||61|7.2|1.2|3.7|1 miếng~1 piece=120|usda|USDA SR28 16127|prefer
Đậu hũ chiên|Fried tofu|protein|cooked||270|18.8|8.9|20.2|1 miếng nhỏ~1 small piece=13;100 g~100 g=100|usda|USDA SR28 16129|
Tempeh|Tempeh|protein|cooked||195|19.9|7.6|11.4|100 g~100 g=100|usda|USDA SR28 16174|
Đậu nành lông (edamame, hạt)|Edamame, shelled|protein|cooked||121|11.9|8.9|5.2|1 chén~1 cup=155|usda|USDA SR28 11212|prefer
Đậu lăng|Lentils|protein|cooked||116|9|20.1|0.4|1 chén~1 cup=198|usda|USDA SR28 16070|
Đậu gà|Chickpeas|protein|cooked||164|8.9|27.4|2.6|1 chén~1 cup=164|usda|USDA SR28 16057|
Đậu đen|Black beans|protein|cooked||132|8.9|23.7|0.5|1 chén~1 cup=172|usda|USDA SR28 16015|
Đậu đỏ (kidney)|Kidney beans|protein|cooked||127|8.7|22.8|0.5|1 chén~1 cup=177|usda|USDA SR28 16033|
Đậu xanh|Mung beans|protein|cooked||105|7|19.1|0.4|1 chén~1 cup=202|usda|USDA SR28 16081|
Sữa tươi nguyên kem|Whole milk|dairy||ml|62.9|3.2|4.9|3.4|1 ly~1 cup=240|usda|USDA SR28 01077|
Sữa tươi 2%|2% milk|dairy||ml|51.5|3.4|4.9|2|1 ly~1 cup=240|usda|USDA SR28 01079|
Sữa tươi 1%|1% milk|dairy||ml|43.3|3.5|5.1|1|1 ly~1 cup=240|usda|USDA SR28 01082|
Sữa tách béo|Skim milk|dairy||ml|35.2|3.5|5.1|0.1|1 ly~1 cup=240|usda|USDA SR28 01085|
Sữa đậu nành không đường|Unsweetened soy milk|dairy||ml|33.9|2.9|1.8|1.7|1 ly~1 cup=240|usda|USDA SR28 16222|
Sữa chua nguyên kem không đường|Plain whole-milk yogurt|dairy|||61|3.5|4.7|3.2|1 hũ nhỏ~1 small cup=113;1 hũ~1 container=170|usda|USDA SR28 01116|
Sữa chua Hy Lạp 0% béo|Greek yogurt, nonfat|dairy|||59|10.2|3.6|0.4|1 hũ~1 container=170|usda|USDA SR28 01256|prefer
Sữa chua Hy Lạp nguyên kem|Greek yogurt, whole milk|dairy|||97|9|4|5|1 hũ~1 container=170|usda|USDA SR28 01293|
Sữa chua trái cây ít béo|Low-fat fruit yogurt|dairy|||99|4|18.6|1.1|1 hũ~1 container=170|usda|USDA SR28 01120|
Phô mai cheddar|Cheddar cheese|dairy|||404|22.9|3.1|33.3|1 lát~1 slice=28|usda|USDA SR28 01009|
Phô mai mozzarella|Mozzarella, part-skim|dairy|||254|24.3|2.8|15.9|30 g~1 oz=28|usda|USDA SR28 01028|
Phô mai cottage 2%|Cottage cheese, 2%|dairy|||81|10.4|4.8|2.3|½ chén~½ cup=113|usda|USDA SR28 01015|
Phô mai parmesan bào|Grated parmesan|dairy|||420|28.4|13.9|27.8|1 thìa canh~1 tbsp=5|usda|USDA SR28 01032|
Kem phô mai (cream cheese)|Cream cheese|dairy|||350|6.2|5.5|34.4|1 thìa canh~1 tbsp=14.5|usda|USDA SR28 01017|
Sữa đặc có đường|Sweetened condensed milk|dairy|||321|7.9|54.4|8.7|1 thìa canh~1 tbsp=19;2 thìa canh~2 tbsp=38|usda|USDA SR28 01095|
Kem vani|Vanilla ice cream|sweets|||207|3.5|23.6|11|½ chén~½ cup=66|usda|USDA SR28 19095|
Chuối|Banana|fruit|||89|1.1|22.8|0.3|1 quả vừa~1 medium=118;1 quả nhỏ~1 small=101|usda|USDA SR28 09040|prefer
Táo|Apple|fruit|||52|0.3|13.8|0.2|1 quả vừa~1 medium=182;1 quả nhỏ~1 small=149|usda|USDA SR28 09003|prefer
Cam|Orange|fruit|||47|0.9|11.8|0.1|1 quả~1 fruit=131|usda|USDA SR28 09200|prefer
Quýt|Mandarin|fruit|||53|0.8|13.3|0.3|1 quả~1 fruit=88|usda|USDA SR28 09218|
Xoài|Mango|fruit|||60|0.8|15|0.4|1 chén~1 cup=165|usda|USDA SR28 09176|
Đu đủ|Papaya|fruit|||43|0.5|10.8|0.3|1 chén~1 cup=145|usda|USDA SR28 09226|prefer
Thơm (dứa)|Pineapple|fruit|||50|0.5|13.1|0.1|1 chén~1 cup=165;1 lát~1 slice=84|usda|USDA SR28 09266|
Dưa hấu|Watermelon|fruit|||30|0.6|7.5|0.1|1 chén~1 cup=152;1 miếng~1 wedge=286|usda|USDA SR28 09326|
Dưa lưới|Cantaloupe|fruit|||34|0.8|8.2|0.2|1 chén~1 cup=160|usda|USDA SR28 09181|
Nho|Grapes|fruit|||69|0.7|18.1|0.2|1 chén~1 cup=151;10 trái~10 grapes=49|usda|USDA SR28 09132|
Dâu tây|Strawberries|fruit|||32|0.7|7.7|0.3|1 chén~1 cup=144|usda|USDA SR28 09316|prefer
Việt quất|Blueberries|fruit|||57|0.7|14.5|0.3|1 chén~1 cup=148;½ chén~½ cup=74|usda|USDA SR28 09050|
Mâm xôi|Raspberries|fruit|||52|1.2|11.9|0.7|1 chén~1 cup=123|usda|USDA SR28 09302|
Bơ|Avocado|fruit|||160|2|8.5|14.7|½ quả~½ avocado=100;1 quả~1 avocado=201|usda|USDA SR28 09037|prefer
Ổi|Guava|fruit|||68|2.5|14.3|0.9|1 quả nhỏ~1 small=55;100 g~100 g=100|usda|USDA SR28 09139|prefer
Nhãn|Longan|fruit|||60|1.3|15.1|0.1|10 trái~10 fruits=32|usda|USDA SR28 09172|
Vải|Lychee|fruit|||66|0.8|16.5|0.4|10 trái~10 fruits=96|usda|USDA SR28 09164|
Sầu riêng|Durian|fruit|||147|1.5|27.1|5.3|1 múi (100 g)~100 g=100|usda|USDA SR28 09422|
Mít|Jackfruit|fruit|||95|1.7|23.2|0.6|1 chén~1 cup=165|usda|USDA SR28 09144|
Bưởi|Pomelo|fruit|||38|0.8|9.6|0|1 chén~1 cup=190|usda|USDA SR28 09295|
Bưởi chùm (grapefruit)|Grapefruit|fruit|||42|0.8|10.7|0.1|½ quả~½ fruit=123|usda|USDA SR28 09112|
Kiwi|Kiwi|fruit|||61|1.1|14.7|0.5|1 quả~1 fruit=69|usda|USDA SR28 09148|
Lê|Pear|fruit|||57|0.4|15.2|0.1|1 quả vừa~1 medium=178|usda|USDA SR28 09252|
Đào|Peach|fruit|||39|0.9|9.5|0.2|1 quả vừa~1 medium=150|usda|USDA SR28 09236|
Cherry|Cherries|fruit|||63|1.1|16|0.2|1 chén~1 cup=154|usda|USDA SR28 09070|
Hồng giòn|Persimmon|fruit|||70|0.6|18.6|0.2|1 quả~1 fruit=168|usda|USDA SR28 09263|
Mận|Plum|fruit|||46|0.7|11.4|0.3|1 quả~1 fruit=66|usda|USDA SR28 09279|
Chà là|Medjool dates|fruit|||277|1.8|75|0.1|1 quả~1 date=24|usda|USDA SR28 09421|
Nho khô|Raisins|fruit|||299|3.1|79.2|0.5|1 hộp nhỏ~1 small box=43|usda|USDA SR28 09298|
Bông cải xanh luộc|Broccoli, boiled|vegetables|cooked||35|2.4|7.2|0.4|1 chén~1 cup=156|usda|USDA SR28 11091|prefer
Bông cải trắng luộc|Cauliflower, boiled|vegetables|cooked||23|1.8|4.1|0.5|1 chén~1 cup=124|usda|USDA SR28 11136|
Rau chân vịt luộc|Spinach, boiled|vegetables|cooked||23|3|3.8|0.3|1 chén~1 cup=180|usda|USDA SR28 11458|
Rau chân vịt sống|Spinach, raw|vegetables|raw||23|2.9|3.6|0.4|1 chén~1 cup=30|usda|USDA SR28 11457|
Rau muống luộc|Water spinach, boiled|vegetables|cooked||20|2.1|3.7|0.2|1 chén~1 cup=98|usda|USDA SR28 11504|prefer
Cải thìa luộc|Bok choy, boiled|vegetables|cooked||12|1.6|1.8|0.2|1 chén~1 cup=170|usda|USDA SR28 11117|
Bắp cải sống|Cabbage, raw|vegetables|raw||25|1.3|5.8|0.1|1 chén~1 cup=89|usda|USDA SR28 11109|prefer
Kim chi|Kimchi|vegetables|||15|1.1|2.4|0.5|½ chén~½ cup=75|usda|USDA SR28 11118|
Cà rốt sống|Carrot, raw|vegetables|raw||41|0.9|9.6|0.2|1 củ vừa~1 medium=61|usda|USDA SR28 11124|
Cà rốt luộc|Carrot, boiled|vegetables|cooked||35|0.8|8.2|0.2|½ chén~½ cup=78|usda|USDA SR28 11125|
Cà chua|Tomato|vegetables|raw||18|0.9|3.9|0.2|1 quả vừa~1 medium=123|usda|USDA SR28 11529|prefer
Dưa leo|Cucumber|vegetables|raw||15|0.7|3.6|0.1|½ chén~½ cup=52;1 trái~1 cucumber=301|usda|USDA SR28 11205|prefer
Xà lách|Leaf lettuce|vegetables|raw||15|1.4|2.9|0.1|1 chén~1 cup=36|usda|USDA SR28 11253|
Ớt chuông đỏ|Red bell pepper|vegetables|raw||31|1|6|0.3|1 trái vừa~1 medium=119|usda|USDA SR28 11821|
Hành tây|Onion|vegetables|raw||40|1.1|9.3|0.1|½ củ~½ onion=55|usda|USDA SR28 11282|
Nấm trắng|White mushrooms|vegetables|raw||22|3.1|3.3|0.3|1 chén~1 cup=70|usda|USDA SR28 11260|
Đậu que luộc|Green beans, boiled|vegetables|cooked||35|1.9|7.9|0.3|1 chén~1 cup=125|usda|USDA SR28 11053|
Đậu Hà Lan|Green peas|vegetables|cooked||84|5.4|15.6|0.2|½ chén~½ cup=80|usda|USDA SR28 11305|
Măng tây luộc|Asparagus, boiled|vegetables|cooked||22|2.4|4.1|0.2|4 cọng~4 spears=60|usda|USDA SR28 11012|
Bí ngòi luộc|Zucchini, boiled|vegetables|cooked||15|1.1|2.7|0.4|1 chén~1 cup=180|usda|USDA SR28 11478|
Cà tím luộc|Eggplant, boiled|vegetables|cooked||35|0.8|8.7|0.2|1 chén~1 cup=99|usda|USDA SR28 11210|
Đậu bắp luộc|Okra, boiled|vegetables|cooked||22|1.9|4.5|0.2|½ chén~½ cup=80|usda|USDA SR28 11279|prefer
Khổ qua luộc|Bitter melon, boiled|vegetables|cooked||19|0.8|4.3|0.2|1 chén~1 cup=124|usda|USDA SR28 11025|
Bí đỏ luộc|Pumpkin, boiled|vegetables|cooked||20|0.7|4.9|0.1|1 chén~1 cup=245|usda|USDA SR28 11423|prefer
Giá sống|Bean sprouts, raw|vegetables|raw||30|3|5.9|0.2|1 chén~1 cup=104|usda|USDA SR28 11043|
Măng luộc|Bamboo shoots, boiled|vegetables|cooked||12|1.5|1.9|0.2|1 chén~1 cup=120|usda|USDA SR28 11027|
Cải xoăn (kale)|Kale, raw|vegetables|raw||49|4.3|8.8|0.9|1 chén~1 cup=67|usda|USDA SR28 11233|
Cần tây|Celery|vegetables|raw||16|0.7|3|0.2|1 cọng~1 stalk=40|usda|USDA SR28 11143|
Đậu phộng rang|Dry-roasted peanuts|fats|||587|24.4|21.3|49.7|1 nắm (28 g)~1 oz=28|usda|USDA SR28 16390|
Bơ đậu phộng|Peanut butter|fats|||598|22.2|22.3|51.4|1 thìa canh~1 tbsp=16;2 thìa canh~2 tbsp=32|usda|USDA SR28 16098|
Hạnh nhân|Almonds|fats|||579|21.1|21.6|49.9|1 nắm (23 hạt)~23 almonds=28;10 hạt~10 almonds=12|usda|USDA SR28 12061|prefer
Hạt điều|Cashews|fats|||574|15.3|32.7|46.4|1 nắm (28 g)~1 oz=28|usda|USDA SR28 12085|prefer
Óc chó|Walnuts|fats|||654|15.2|13.7|65.2|1 nắm (14 nửa)~14 halves=28|usda|USDA SR28 12155|prefer
Hạt dẻ cười|Pistachios|fats|||560|20.2|27.2|45.3|1 nắm (28 g)~1 oz=28|usda|USDA SR28 12151|
Hạt chia|Chia seeds|fats|||486|16.5|42.1|30.7|1 thìa canh~1 tbsp=12|usda|USDA SR28 12006|prefer
Hạt hướng dương|Sunflower seeds|fats|||584|20.8|20|51.5|1 nắm (28 g)~1 oz=28|usda|USDA SR28 12036|
Nước cốt dừa (hộp)|Canned coconut milk|fats|||197|2|2.8|21.3|¼ chén~¼ cup=57|usda|USDA SR28 12118|
Dầu ô liu|Olive oil|fats|||884|0|0|100|1 thìa cà phê~1 tsp=4.5;1 thìa canh~1 tbsp=13.5|usda|USDA SR28 04053|prefer
Dầu ăn (dầu cải)|Canola oil|fats|||884|0|0|100|1 thìa cà phê~1 tsp=4.5;1 thìa canh~1 tbsp=14|usda|USDA SR28 04582|
Dầu mè|Sesame oil|fats|||884|0|0|100|1 thìa cà phê~1 tsp=4.5|usda|USDA SR28 04058|
Bơ lạt / bơ mặn|Butter|fats|||717|0.8|0.1|81.1|1 thìa cà phê~1 tsp=4.7;1 thìa canh~1 tbsp=14.2|usda|USDA SR28 01001|
Sốt mayonnaise|Mayonnaise|fats|||680|1|0.6|74.8|1 thìa canh~1 tbsp=13.8|usda|USDA SR28 04025|
Sốt ranch|Ranch dressing|fats|||430|1.3|5.9|44.5|1 thìa canh~1 tbsp=15|usda|USDA SR28 04639|
Nước mắm|Fish sauce|sauces|||35|5.1|3.6|0|1 thìa canh~1 tbsp=18|usda|USDA SR28 06179|
Nước tương|Soy sauce|sauces|||53|8.1|4.9|0.6|1 thìa canh~1 tbsp=16|usda|USDA SR28 16123|
Tương đen (hoisin)|Hoisin sauce|sauces|||220|3.3|44.1|3.4|1 thìa canh~1 tbsp=16|usda|USDA SR28 06175|
Dầu hào|Oyster sauce|sauces|||51|1.4|10.9|0.2|1 thìa canh~1 tbsp=18|usda|USDA SR28 06176|
Tương cà|Ketchup|sauces|||101|1|27.4|0.1|1 thìa canh~1 tbsp=17|usda|USDA SR28 11935|
Đường|Sugar|sauces|||387|0|100|0|1 thìa cà phê~1 tsp=4.2;1 thìa canh~1 tbsp=12.6|usda|USDA SR28 19335|
Mật ong|Honey|sauces|||304|0.3|82.4|0|1 thìa canh~1 tbsp=21|usda|USDA SR28 19296|
Sốt hummus|Hummus|sauces|||166|7.9|14.3|9.6|2 thìa canh~2 tbsp=30|usda|USDA SR28 16158|
Mứt|Jam|sweets|||278|0.4|68.9|0.1|1 thìa canh~1 tbsp=20|usda|USDA SR28 19297|
Sô-cô-la đen 70–85%|Dark chocolate, 70–85%|sweets|||598|7.8|45.9|42.6|1 ô (10 g)~1 square=10;28 g~1 oz=28|usda|USDA SR28 19904|
Sô-cô-la sữa|Milk chocolate|sweets|||535|7.7|59.4|29.7|1 thanh~1 bar=44|usda|USDA SR28 19120|
Bánh quy sô-cô-la chip|Chocolate chip cookie|sweets|||492|5.1|65.4|24.7|1 cái nhỏ~1 small=13;1 cái lớn~1 large=40|usda|USDA SR28 18159|
Bánh donut|Glazed cake doughnut|sweets|||426|5.2|50.8|22.9|1 cái~1 doughnut=45|usda|USDA SR28 18250|
Bánh muffin việt quất|Blueberry muffin|sweets|||375|4.5|53|16.1|1 cái vừa~1 medium=113|usda|USDA SR28 18274|
Khoai tây chiên lát (chips)|Potato chips|sweets|||532|6.4|53.8|34|1 gói nhỏ~1 oz=28|usda|USDA SR28 19411|limit
Bắp rang (không dầu)|Air-popped popcorn|sweets|||387|12.9|77.8|4.5|3 chén~3 cups=24|usda|USDA SR28 19034|
Cà phê đen không đường|Black coffee|drinks||ml|1|0.1|0|0|1 ly~1 cup=240|usda|USDA SR28 14209|
Trà xanh không đường|Green tea, unsweetened|drinks||ml|1|0.2|0|0|1 ly~1 cup=240|usda|USDA SR28 14278|
Nước ngọt cola|Cola|drinks||ml|43.7|0|10.8|0.3|1 lon~1 can=355|usda|USDA SR28 14148|limit
Nước cam ép|Orange juice|drinks||ml|47.2|0.7|10.9|0.2|1 ly~1 cup=240|usda|USDA SR28 09206|
Nước táo ép|Apple juice|drinks||ml|48.2|0.1|11.8|0.1|1 ly~1 cup=240|usda|USDA SR28 09016|
Nước dừa tươi|Coconut water|drinks||ml|19.3|0.7|3.8|0.2|1 ly~1 cup=240|usda|USDA SR28 12119|
Nước tăng lực Red Bull|Red Bull|drinks||ml|44.7|0.5|10.6|0|1 lon~1 can=250|usda|USDA SR28 14154|
Bia|Beer, regular|drinks||ml|43.2|0.5|3.6|0|1 lon~1 can=355|usda|USDA SR28 14003|limit
Bia nhẹ|Light beer|drinks||ml|28.9|0.2|1.6|0|1 lon~1 can=355|usda|USDA SR28 14006|
Rượu vang đỏ|Red wine|drinks||ml|84.5|0.1|2.6|0|1 ly~1 glass (5 oz)=148|usda|USDA SR28 14096|
Rượu vang trắng|White wine|drinks||ml|81.5|0.1|2.6|0|1 ly~1 glass (5 oz)=148|usda|USDA SR28 14106|
Pizza phô mai|Cheese pizza|meals|cooked||266|11.4|33.3|9.7|1 miếng~1 slice=107;2 miếng~2 slices=214|usda|USDA SR28 21299|
Cheeseburger|Cheeseburger|meals|cooked||263|13|27.8|11.8|1 cái~1 burger=119|usda|USDA SR28 21233|
Khoai tây chiên|French fries|meals|cooked||323|3.4|42.6|15.5|1 phần nhỏ~1 small=71;1 phần vừa~1 medium=117|usda|USDA SR28 21238|limit
Gà viên chiên (nuggets)|Chicken nuggets|meals|cooked||302|15.8|15.1|19.8|6 miếng~6 pieces=95;10 miếng~10 pieces=159|usda|USDA SR28 21309|limit
Cơm chiên (không thịt)|Fried rice, no meat|meals|cooked||174|4|32.8|3|1 chén~1 cup=137;1 dĩa~1 plate=300|usda|USDA SR28 36602|
Súp hoành thánh|Wonton soup|meals|cooked||32|2.1|5.2|0.3|1 chén~1 cup=241|usda|USDA SR28 27002|
Chả giò heo (egg roll)|Pork egg roll|meals|cooked||222|9.9|29.5|7.2|1 cuốn~1 roll=85|usda|USDA SR28 22953|
Ức gà bỏ da (sống)|Chicken breast, skinless (raw)|protein|raw||120|22.5|0|2.6|100 g~100 g=100;150 g~150 g=150|usda|USDA SR28 05062|
Đùi gà bỏ da (sống)|Chicken thigh, skinless (raw)|protein|raw||121|19.7|0|4.1|100 g~100 g=100|usda|USDA SR28 05096|
Thịt bò 10% mỡ (sống)|Ground beef, 10% fat (raw)|protein|raw||176|20|0|10|100 g~100 g=100|usda|USDA SR28 23562|
Thăn nội heo (sống)|Pork tenderloin (raw)|protein|raw||109|20.9|0|2.2|100 g~100 g=100|usda|USDA SR28 10060|
Thăn heo lẫn mỡ (sống)|Pork loin with fat (raw)|protein|raw||198|19.7|0|12.6|100 g~100 g=100|usda|USDA SR28 10020|
Thịt heo xay (sống)|Ground pork (raw)|protein|raw||263|16.9|0|21.2|100 g~100 g=100|usda|USDA SR28 10219|
Cá hồi tự nhiên (sống)|Wild salmon (raw)|protein|raw||142|19.8|0|6.3|100 g~100 g=100|usda|USDA SR28 15076|
Cá rô phi (sống)|Tilapia (raw)|protein|raw||96|20.1|0|1.7|100 g~100 g=100|usda|USDA SR28 15261|
Cá da trơn nuôi (sống)|Farmed catfish (raw)|protein|raw||119|15.2|0|5.9|100 g~100 g=100|usda|USDA SR28 15234|
Cá tuyết (sống)|Cod (raw)|protein|raw||82|17.8|0|0.7|100 g~100 g=100|usda|USDA SR28 15015|
Tôm (sống)|Shrimp (raw)|protein|raw||85|20.1|0|0.5|100 g~100 g=100|usda|USDA SR28 15270|
Mực (sống)|Squid (raw)|protein|raw||92|15.6|3.1|1.4|100 g~100 g=100|usda|USDA SR28 15175|
Trứng gà (sống, không vỏ)|Egg (raw, no shell)|protein|raw||143|12.6|0.7|9.5|1 quả~1 egg=50;2 quả~2 eggs=100|usda|USDA SR28 01123|
Gạo trắng (khô)|White rice (dry)|grains|raw||365|7.1|80|0.7|½ chén~½ cup=93|usda|USDA SR28 20044|
Gạo nếp (khô)|Sticky rice (dry)|grains|raw||370|6.8|81.7|0.6|½ chén~½ cup=93|usda|USDA SR28 20054|
Khoai tây (sống)|Potato (raw)|grains|raw||77|2|17.5|0.1|1 củ vừa~1 medium=213|usda|USDA SR28 11352|
Bắp ngọt (sống)|Sweet corn (raw)|grains|raw||86|3.3|18.7|1.4|1 trái vừa~1 medium ear=90|usda|USDA SR28 11167|
Hạt macca|Macadamia nuts|fats|||718|7.9|13.8|75.8|1 nắm (28 g)~1 oz=28|usda|USDA SR28 12131|
Bơ hạnh nhân|Almond butter|fats|||614|21|18.8|55.5|1 thìa canh~1 tbsp=16|usda|USDA SR28 12195|
Dầu đậu phộng|Peanut oil|fats|||884|0|0|100|1 thìa cà phê~1 tsp=4.5|usda|USDA SR28 04042|
Phở bò|Beef pho|meals|cooked||63.6|4.6|7.3|1.7|1 tô~1 bowl=780|estimate|USDA SR28 ingredients, g: 20134:200,13067:80,06170:450,04002:5,11282:15,11043:30|
Phở gà|Chicken pho|meals|cooked||57.2|3.5|6.8|1.7|1 tô~1 bowl=780|estimate|USDA SR28 ingredients, g: 20134:200,05098:80,06194:450,04002:5,11282:15,11043:30|
Bún bò Huế|Spicy beef noodle soup (bun bo Hue)|meals|cooked||73.9|5.6|7.4|2.3|1 tô~1 bowl=810|estimate|USDA SR28 ingredients, g: 20134:220,13228:60,10011:40,06170:450,04582:10,11043:30|
Bún riêu cua|Crab noodle soup (bun rieu)|meals|cooked||70.6|3.8|7.6|2.8|1 tô~1 bowl=775|estimate|USDA SR28 ingredients, g: 20134:200,16129:40,15140:40,01129:25,11529:60,04582:10,06170:400|
Hủ tiếu|Pork and shrimp noodle soup (hu tieu)|meals|cooked||71.1|5.1|7.1|2.3|1 tô~1 bowl=755|estimate|USDA SR28 ingredients, g: 20134:200,10220:40,15151:30,10011:30,06170:450,04582:5|
Bún chả|Grilled pork with noodles (bun cha)|meals|cooked||149.5|9.2|14.6|5.7|1 phần~1 serving=380|estimate|USDA SR28 ingredients, g: 20134:180,10081:120,19335:10,06179:20,11253:50|
Bún thịt nướng chả giò|Grilled pork noodle bowl with egg roll|meals|cooked||159.7|8.4|17.9|6|1 tô~1 bowl=430|estimate|USDA SR28 ingredients, g: 20134:180,10081:90,22953:60,16390:10,06179:20,19335:10,11253:40,11124:20|
Cơm tấm sườn trứng|Broken rice with pork chop and egg|meals|cooked||159.6|8.7|16.6|6.1|1 dĩa~1 plate=489|estimate|USDA SR28 ingredients, g: 20045:250,10030:120,01128:46,19335:8,04582:5,11205:40,06179:20|
Cơm gà (đùi có da)|Chicken and rice|meals|cooked||157.5|8.4|17.3|5.6|1 dĩa~1 plate=415|estimate|USDA SR28 ingredients, g: 20045:250,05094:120,04582:5,11205:40|
Bánh mì thịt|Vietnamese pork sandwich (banh mi)|meals|cooked||214.3|12.8|22.2|8.1|1 ổ~1 sandwich=257|estimate|USDA SR28 ingredients, g: 18029:100,10011:50,07029:30,07053:15,04025:12,11124:20,11205:30|
Bánh mì trứng|Egg banh mi|meals|cooked||226.2|10.2|23.2|10.2|1 ổ~1 sandwich=232|estimate|USDA SR28 ingredients, g: 18029:100,01128:92,04025:10,11205:30|
Gỏi cuốn tôm thịt|Fresh spring roll|meals|cooked||126|11|14.7|2.1|1 cuốn~1 roll=92|estimate|USDA SR28 ingredients, g: 20061:10,20134:20,15151:20,10011:15,11253:15,W:12|
Chả giò (cuốn nhỏ)|Fried spring roll, small|meals|cooked||346.1|13|21.4|22.9|1 cuốn~1 roll=36|estimate|USDA SR28 ingredients, g: 10220:15,18368:8,04582:5,16082:3,11124:5|
Bánh xèo|Crispy pancake (banh xeo)|meals|cooked||195.8|8|15.8|11.3|1 cái~1 pancake=345|estimate|USDA SR28 ingredients, g: 20061:60,12118:40,04582:25,10011:40,15151:40,11043:80,W:60|
Bánh cuốn thịt|Steamed rice rolls with pork|meals|cooked||155.1|5.7|18.5|6.3|1 dĩa~1 plate=273|estimate|USDA SR28 ingredients, g: 20061:60,W:120,10220:40,04582:8,11043:30,06179:15|
Bánh bao thịt trứng|Steamed pork bun|meals|cooked||269.2|10.7|36|8.7|1 cái~1 bun=139|estimate|USDA SR28 ingredients, g: 20081:55,10220:30,01129:12,19335:8,04582:4,W:30|
Mì xào bò|Beef stir-fried noodles|meals|cooked||152|8.6|13.6|7|1 dĩa~1 plate=385|estimate|USDA SR28 ingredients, g: 20110:200,13067:80,11117:80,04582:15,16123:10|
Thịt kho trứng|Braised pork and egg|meals|cooked||156.5|12.9|4.8|9.2|1 phần~1 serving=253|estimate|USDA SR28 ingredients, g: 10081:100,01129:50,19335:8,06179:15,12119:80|
Cá kho tộ|Caramelized braised fish|meals|cooked||161.3|15.7|5.9|8|1 phần~1 serving=146|estimate|USDA SR28 ingredients, g: 15235:120,19335:8,06179:15,04582:3|
Bò kho (không bánh)|Beef stew (no bread)|meals|cooked||95.5|11.4|2.9|4.1|1 tô~1 bowl=392|estimate|USDA SR28 ingredients, g: 13228:120,11125:60,06170:200,04582:8,19335:4|
Cà ri gà|Chicken curry|meals|cooked||144.2|8.2|4.9|10.4|1 tô~1 bowl=385|estimate|USDA SR28 ingredients, g: 05094:120,12118:80,11367:80,06194:100,04582:5|
Bò lúc lắc|Shaking beef|meals|cooked||182.7|17.9|3.8|10.3|1 phần~1 serving=253|estimate|USDA SR28 ingredients, g: 13452:150,04582:10,11282:40,11821:40,16123:10,19335:3|
Canh chua cá|Sour fish soup|meals|cooked||37.8|3.2|4.2|1.1|1 tô~1 bowl=468|estimate|USDA SR28 ingredients, g: 15235:60,11529:50,09266:40,11279:30,11043:30,19335:8,06194:250|
Canh rau thịt bằm|Greens and pork soup|meals|cooked||30.4|2.9|1.1|1.7|1 chén~1 bowl=280|estimate|USDA SR28 ingredients, g: 11458:60,10220:20,06194:200|
Rau muống xào tỏi|Water spinach with garlic|meals|cooked||75.1|2.2|4.3|6.1|1 dĩa~1 plate=170|estimate|USDA SR28 ingredients, g: 11504:150,04582:10,11215:5,06179:5|
Đậu hũ sốt cà|Tofu in tomato sauce|meals|cooked||183.8|11|7.9|13.6|1 phần~1 serving=216|estimate|USDA SR28 ingredients, g: 16129:120,11529:80,04582:5,19335:3,06179:8|
Trứng chiên thịt|Vietnamese pork omelette|meals|cooked||236.8|16.2|0.6|18.3|1 phần~1 serving=125|estimate|USDA SR28 ingredients, g: 01128:92,10220:30,04582:3|
Gỏi gà bắp cải|Chicken cabbage salad|meals|cooked||100.9|11.7|7.6|2.8|1 dĩa~1 plate=251|estimate|USDA SR28 ingredients, g: 05064:80,11109:120,11124:20,16390:8,19335:8,06179:15|
Cháo gà|Chicken congee|meals|cooked||56.9|5|7.3|0.6|1 tô~1 bowl=480|estimate|USDA SR28 ingredients, g: 20045:120,05064:60,06194:300|
Xôi đậu xanh|Sticky rice with mung bean|meals|cooked||118|2.8|20.3|2.8|1 phần~1 serving=241|estimate|USDA SR28 ingredients, g: 20055:180,16081:40,12118:15,04582:3,19335:3|
Chè đậu xanh|Sweet mung bean soup|meals|cooked||102.3|3|17.6|2.7|1 chén~1 bowl=255|estimate|USDA SR28 ingredients, g: 16081:100,19335:25,12118:30,W:100|
Cà phê sữa đá|Vietnamese iced milk coffee|meals|cooked||81|2.1|13.6|2.2|1 ly (chưa tính đá)~1 glass (without ice)=160|estimate|USDA SR28 ingredients, g: 14209:120,01095:40|
Bạc xỉu|White coffee (bac xiu)|meals|cooked||92.8|3.3|12.4|3.5|1 ly (chưa tính đá)~1 glass (without ice)=170|estimate|USDA SR28 ingredients, g: 14209:40,01095:30,01077:100|
Trà sữa trân châu|Milk tea with pearls|meals|cooked||55.1|0.5|12.3|0.5|1 ly (chưa tính đá)~1 cup (without ice)=500|estimate|USDA SR28 ingredients, g: 14355:300,01077:80,19335:30,20068:30,W:60|limit
Sinh tố bơ|Avocado smoothie|meals|cooked||146.6|3.2|13.2|9.9|1 ly (chưa tính đá)~1 glass (without ice)=230|estimate|USDA SR28 ingredients, g: 09037:120,01095:30,01077:80|
Phở bò (phần FxA)|Beef pho (FxA portion)|meals|cooked||57.9|4.2|7.2|1.3|1 phần~1 serving=542|studio|FxA meal plan: Bún / bánh phở (chín) 125 g; Thịt bò 10% mỡ (sống) 70 g; Nước dùng bò 280 g; Giá đỗ 40 g; Hành tây 20 g; Nước mắm 7 g|
Tôm tỏi, cơm gạo lứt (phần FxA)|Garlic shrimp with brown rice (FxA portion)|meals|cooked||95.8|9.6|8.7|3.3|1 phần~1 serving=335|studio|FxA meal plan: Tôm tỏi (chín) 105 g; Trứng gà luộc 20 g; Cơm gạo lứt (chín) 80 g; Dâu tây 30 g; Bông cải xanh 50 g; Giá đỗ 50 g|
Bánh mì trứng ốp la (phần FxA)|Fried egg banh mi (FxA portion)|meals|cooked||134.9|7.3|14.7|5.2|1 phần~1 serving=232|studio|FxA meal plan: Bánh mì Việt Nam 55 g; Trứng gà nguyên quả (sống) 80 g; Dưa chuột 65 g; Cà rốt 25 g; Dầu hạt cải 3 g; Nước tương 4 g|
Cơm cá kho tộ, rau muống luộc (phần FxA)|Braised fish, rice and water spinach (FxA portion)|meals|cooked||94.4|6.5|12.1|1.8|1 phần~1 serving=338|studio|FxA meal plan: Cơm trắng (chín) 110 g; Cá da trơn nuôi (sống) 105 g; Rau muống 110 g; Nước mắm 9 g; Đường trắng 4 g|
Cơm tấm sườn nướng (phần FxA)|Grilled pork chop with broken rice (FxA portion)|meals|cooked||114.9|7.6|13.8|2.9|1 phần~1 serving=276|studio|FxA meal plan: Cơm trắng (chín) 105 g; Cốt lết heo nướng (chín) 60 g; Dưa chuột 70 g; Cà rốt 30 g; Nước mắm 8 g; Đường trắng 3 g|
Bún chả (phần FxA)|Grilled pork with noodles (FxA portion)|meals|cooked||102.6|6.1|11.9|3.2|1 phần~1 serving=310|studio|FxA meal plan: Bún / bánh phở (chín) 110 g; Thăn heo lẫn mỡ (sống) 80 g; Rau lá trộn salad 75 g; Cà rốt 30 g; Nước mắm 11 g; Đường trắng 4 g|
Canh chua cá, cơm trắng (phần FxA)|Sour fish soup with rice (FxA portion)|meals|cooked||83.6|6.3|10.6|1.8|1 phần~1 serving=379|studio|FxA meal plan: Cơm trắng (chín) 95 g; Cá, trung bình (sống) 110 g; Cà chua 75 g; Dứa (thơm) 45 g; Đậu bắp 45 g; Nước mắm 9 g|
Tôm rim, canh bí đỏ, cơm (phần FxA)|Braised shrimp, pumpkin soup and rice (FxA portion)|meals|cooked||84.7|7|11|1.3|1 phần~1 serving=372|studio|FxA meal plan: Cơm trắng (chín) 95 g; Tôm (sống) 110 g; Bí ngô (bí đỏ) 150 g; Dầu hạt cải 4 g; Nước mắm 9 g; Đường trắng 4 g|
Gỏi gà bắp cải, cơm trắng (phần FxA)|Chicken cabbage salad with rice (FxA portion)|meals|cooked||90|8.3|10.5|1.7|1 phần~1 serving=351|studio|FxA meal plan: Cơm trắng (chín) 90 g; Ức gà bỏ da (sống) 95 g; Bắp cải 120 g; Cà rốt 30 g; Đậu phộng (lạc) 8 g; Nước mắm 8 g|
$foods$, E'\n'), E'\n')) as line) rows
on conflict do nothing;
