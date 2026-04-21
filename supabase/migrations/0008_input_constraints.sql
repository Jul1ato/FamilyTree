-- Cap free-text fields to prevent DB bloat / DoS via giant payloads.
-- Application-layer Zod validation is the first line; these constraints
-- are the last line that cannot be bypassed (e.g. service-role imports).

begin;

alter table persons
  add constraint persons_name_length      check (char_length(name)        <= 200),
  add constraint persons_firstname_length check (char_length(first_name)  <= 100),
  add constraint persons_midname_length   check (char_length(middle_name) <= 100),
  add constraint persons_surname_length   check (char_length(surname)     <= 100),
  add constraint persons_nickname_length  check (char_length(nickname)    <= 100),
  add constraint persons_notes_length     check (char_length(notes)       <= 10000);

alter table places
  add constraint places_name_length check (char_length(name) <= 500);

alter table trees
  add constraint trees_name_length check (char_length(name) <= 200);

alter table relations
  add constraint relations_notes_length check (char_length(notes) <= 10000);

commit;
