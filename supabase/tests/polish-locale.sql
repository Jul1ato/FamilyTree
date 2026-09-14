-- Run after 202609140002_polish_locale.sql. No emails are dispatched by these SQL inserts.
begin;
do $$
declare u uuid := gen_random_uuid(); v text; lang text;
begin
  foreach lang in array array['nl','en','pl'] loop
    u := gen_random_uuid();
    insert into auth.users(id, raw_user_meta_data) values(u, jsonb_build_object('locale', lang));
    select locale into v from public.profiles where id=u;
    if v is distinct from lang then raise exception 'signup locale not preserved: %',lang; end if;
    update public.profiles set locale='pl' where id=u;
    select locale into v from public.profiles where id=u;
    if v is distinct from 'pl' then raise exception 'Polish preference rejected'; end if;
  end loop;
  u := gen_random_uuid();
  insert into auth.users(id,raw_user_meta_data) values(u,'{"locale":"invalid"}');
  select locale into v from public.profiles where id=u;
  if v is distinct from 'nl' then raise exception 'invalid signup locale did not default to Dutch'; end if;
  begin
    update public.profiles set locale='invalid' where id=u;
    raise exception 'unsupported locale accepted';
  exception when check_violation then null;
  end;
end;
$$;
rollback;
