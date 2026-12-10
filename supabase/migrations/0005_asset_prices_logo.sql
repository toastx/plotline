-- Logo per home-page card; null for forex and commodities.
alter table asset_prices add column if not exists logo_url text;
