-- Logo per coin, so charts do not ask CoinGecko every time. `id` is the CoinGecko coin id, or
-- `network:address` for an onchain token. Seeded with the top coins by the price scheduler.
create table if not exists coin_logos (
  id text primary key,
  logo_url text not null,
  updated_at timestamptz not null default now()
);

alter table coin_logos enable row level security;
