-- Keep profiles.email and profiles.wallet in step with auth.users (Google and Sign in with Solana).
alter table public.profiles add column if not exists email text;

-- coalesce: a later login that lacks a value (Google has no wallet) never wipes the stored one.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, wallet)
  values (new.id, new.email, new.raw_user_meta_data->'custom_claims'->>'address')
  on conflict (id) do update
    set email = coalesce(excluded.email, public.profiles.email),
        wallet = coalesce(excluded.wallet, public.profiles.wallet);
  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert or update on auth.users
  for each row execute function public.handle_new_user();

-- Backfill: a no-op update fires the trigger for every existing user.
update auth.users set id = id;
