-- One frozen anchor price per series (spec.series order), so a multi-series share page can show
-- the shared-at price of whichever coin is selected. Older charts have only `anchor_price`.
alter table charts add column if not exists anchor_prices double precision[] null;
