-- Test-only: Supabase provides the auth schema and API roles; a plain Postgres does not.
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
create table if not exists auth.identities (user_id uuid not null, provider text not null, identity_data jsonb not null);
do $$ begin
  if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
end $$;
