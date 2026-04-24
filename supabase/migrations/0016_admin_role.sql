-- Add a new 'admin' value to the tree_role enum. Admin sits between
-- editor and owner: full write access plus privacy management (hiding
-- persons, viewing hidden persons), but can't invite members or delete
-- the tree.
--
-- This migration does nothing but extend the enum. All code that
-- references 'admin' lives in 0017_person_hidden.sql, which follows
-- in a separate migration / transaction — Postgres requires that an
-- enum value be committed before it can be used.

begin;

alter type tree_role add value if not exists 'admin' after 'editor';

commit;
