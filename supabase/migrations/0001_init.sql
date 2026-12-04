create table if not exists profiles (
  id uuid primary key references auth.users on delete cascade,
  wallet text,
  plan text not null default 'free',
  plan_until timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists charts (
  id text primary key, -- nanoid(8), used in /c/:id
  anchor_price numeric null, -- frozen called/published price
  owner uuid null references profiles on delete set null,
  source text check (source in ('web', 'x402')),
  spec jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists charts_owner_created_idx on charts (owner, created_at); -- quota = count today

create table if not exists payments (
  id uuid primary key,
  user_id uuid null,
  kind text check (kind in ('plan', 'x402')),
  reference text unique,
  amount_base bigint,
  status text,
  signature text unique,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz
);

create table if not exists llm_cache (
  prompt_hash text primary key,
  spec jsonb,
  created_at timestamptz not null default now()
);

-- RLS on with no policies: only the Rust service role touches these tables.
alter table profiles enable row level security;
alter table charts enable row level security;
alter table payments enable row level security;
alter table llm_cache enable row level security;
