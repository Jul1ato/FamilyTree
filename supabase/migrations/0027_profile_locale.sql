-- Add the user's preferred locale to profiles so background jobs
-- (the auth-hook email renderer in particular) can send each user
-- mail in the right language. The browser cookie alone is not visible
-- to a webhook fired by Supabase Auth.
--
-- Default 'nl' matches the app's default locale. Constraint enforces
-- the same set the UI offers; loosen if more languages are added.

begin;

alter table profiles
  add column if not exists locale text not null default 'nl';

alter table profiles
  drop constraint if exists profiles_locale_check;

alter table profiles
  add constraint profiles_locale_check check (locale in ('nl', 'en'));

commit;
