-- Skummaren: databas
-- Klistras in i Supabase: SQL Editor -> New query -> Run.
-- Användare väljer bara sitt namn (ingen inloggning). Kolumnen pin finns förberedd
-- om vi vill lägga till en fyrsiffrig kod senare.

create table public.users (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  pin text,
  created_at timestamptz not null default now()
);

-- Bryggerier en användare bevakar (producentnamn exakt som hos Systembolaget)
create table public.watches (
  user_id uuid not null references public.users(id) on delete cascade,
  producer text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, producer)
);

-- Butiker en användare bevakar
create table public.user_stores (
  user_id uuid not null references public.users(id) on delete cascade,
  site_id text not null,
  label text,
  primary key (user_id, site_id)
);

-- Inställningar per användare
create table public.prefs (
  user_id uuid primary key references public.users(id) on delete cascade,
  online boolean not null default true,          -- nya varor i sortimentet (beställ online)
  recs boolean not null default true,            -- tips från bryggerier man inte bevakar
  rec_categories text[] not null default '{}',   -- t.ex. {'Gueuze','Lambic'}
  like_words text[] not null default '{}',
  avoid_words text[] not null default '{}',
  max_sweetness int                              -- 0–12 på Systembolagets sötmaskala, null = ingen gräns
);

-- Web push-prenumerationer (en per enhet)
create table public.push_subs (
  endpoint text primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

-- Varor vi har sett hos Systembolaget
create table public.products (
  id text primary key,                 -- Systembolagets productId
  number text,                         -- artikelnummer (används i länken)
  producer text,
  name text,
  name_thin text,
  cat1 text, cat2 text, cat3 text,
  price numeric,
  volume_ml int,
  abv numeric,
  launch_date date,
  taste text,
  sweetness int,
  image text,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create index on public.products (producer);

-- Vilka varor (från bevakade bryggerier) som finns i vilka butiker
create table public.store_stock (
  site_id text not null,
  product_id text not null,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (site_id, product_id)
);

-- Har vi gjort en första (tyst) genomsökning? Nycklar som 'producer:Åre Bryggcompagni',
-- 'store:2310:Åre Bryggcompagni' och 'recs'. Den första sökningen ger inga notiser,
-- annars skulle man få en notis för allt som redan finns.
create table public.seeded (
  key text primary key,
  at timestamptz not null default now()
);

-- Händelser som visas i appen och skickas som notiser
create table public.events (
  id bigserial primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  kind text not null check (kind in ('new_product','in_store','recommendation')),
  product_id text not null references public.products(id) on delete cascade,
  site_id text not null default '',
  reason text,
  created_at timestamptz not null default now(),
  read boolean not null default false,
  unique (user_id, kind, product_id, site_id)
);
create index on public.events (user_id, created_at desc);

-- Intern lagring för kollen (Systembolagets nyckel, notisnycklar). Appen kan inte läsa den.
create table public.app_state (
  key text primary key,
  value text,
  updated_at timestamptz not null default now()
);

-- Sådant appen behöver veta: notisernas publika nyckel och när senaste kollen gjordes.
create table public.public_config (
  key text primary key,
  value text,
  updated_at timestamptz not null default now()
);

-- ---------- Behörigheter ----------
-- Appen har ingen inloggning, så den publika nyckeln får läsa och ändra
-- användarnas egna saker. app_state och seeded är bara för servern.
alter table public.users enable row level security;
alter table public.watches enable row level security;
alter table public.user_stores enable row level security;
alter table public.prefs enable row level security;
alter table public.push_subs enable row level security;
alter table public.products enable row level security;
alter table public.store_stock enable row level security;
alter table public.seeded enable row level security;
alter table public.events enable row level security;
alter table public.app_state enable row level security;
alter table public.public_config enable row level security;
create policy "läsa" on public.public_config for select to anon using (true);

create policy "alla" on public.users for all to anon using (true) with check (true);
create policy "alla" on public.watches for all to anon using (true) with check (true);
create policy "alla" on public.user_stores for all to anon using (true) with check (true);
create policy "alla" on public.prefs for all to anon using (true) with check (true);
create policy "alla" on public.push_subs for all to anon using (true) with check (true);
create policy "läsa" on public.products for select to anon using (true);
create policy "läsa" on public.store_stock for select to anon using (true);
create policy "läsa" on public.events for select to anon using (true);
create policy "markera läst" on public.events for update to anon using (true) with check (true);
create policy "ta bort" on public.events for delete to anon using (true);

-- Pinkoden ska aldrig kunna läsas av appen, bara jämföras (förberett för senare).
-- (En kolumn kan inte undantas när hela tabellen är tillåten, så vi ger
-- läsrätt kolumn för kolumn.)
-- Uttryckliga rättigheter (nyare Supabase-projekt ger dem inte alltid automatiskt)
grant usage on schema public to anon, service_role;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant select, insert, update, delete on public.watches, public.user_stores, public.prefs, public.push_subs to anon;
grant select, update, delete on public.events to anon;
grant select on public.products, public.store_stock, public.public_config to anon;
revoke all on public.app_state, public.seeded from anon;
revoke all on public.users from anon;
grant select (id, name, created_at), insert (name) on public.users to anon;
