-- Invite landing + invite-only signup must work for logged-out visitors.
-- peek_tree_invite is SECURITY DEFINER (safe: code is the capability) but
-- was only GRANTed to authenticated — anon invitees always saw "invalid".

begin;

grant execute on function peek_tree_invite(text) to anon;
grant execute on function peek_tree_invite(text) to authenticated;
grant execute on function peek_tree_invite(text) to service_role;

commit;
