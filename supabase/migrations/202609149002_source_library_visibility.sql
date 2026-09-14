-- The library already authorizes membership and MFA, and every person join is
-- constrained to p_tree. Reuse that membership decision; evaluate the hidden
-- permission once per subquery instead of calling a person lookup for each link.
-- Retain caller-owned RLS and the exact output, ordering and pagination contract.
begin;
do $$
declare definition text; helper text;
begin
 select prosrc into helper from pg_proc where oid='public.medical_person_visible(uuid)'::regprocedure;
 -- Guard the equivalence proof against a concurrently changed visibility rule.
 if regexp_replace(helper,'\s+','','g') <> 'selectexists(select1frompersonspwherep.id=p_person_idandis_tree_member(p.tree_id)and(notp.hiddenorcan_manage_privacy(p.tree_id)));' then
  raise exception 'Person visibility rule changed; review source-library optimization';
 end if;
 if not exists(select 1 from pg_proc where oid='public.get_tree_source_library(uuid,text,text,integer,uuid,integer)'::regprocedure and not prosecdef and provolatile='s') then raise exception 'Unexpected source-library security';end if;
 definition:=pg_get_functiondef('public.get_tree_source_library(uuid,text,text,integer,uuid,integer)'::regprocedure);
 if position('if not is_tree_member(p_tree) or not mfa_satisfied()' in definition)=0
  or length(definition)-length(replace(definition,'medical_person_visible(p.id)',''))<>4*length('medical_person_visible(p.id)')
  or length(definition)-length(replace(definition,'p.tree_id=p_tree and medical_person_visible(p.id)',''))<>4*length('p.tree_id=p_tree and medical_person_visible(p.id)') then
  raise exception 'Unexpected source-library visibility definition';
 end if;
 execute replace(definition,'medical_person_visible(p.id)','(not p.hidden or (select can_manage_privacy(p_tree)))');
end $$;
notify pgrst, 'reload schema';
commit;
