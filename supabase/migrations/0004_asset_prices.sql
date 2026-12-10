-- Latest price per home-page card, upserted by the 30s scheduler and by stale `GET /v1/prices`.
create table if not exists asset_prices (
  symbol text primary key,
  class text not null check (class in ('crypto', 'stock', 'etf', 'forex', 'commodity')),
  price double precision not null,
  change_24h_pct double precision not null,
  sparkline jsonb not null, -- number[], oldest first
  updated_at timestamptz not null
);

alter table asset_prices enable row level security;
