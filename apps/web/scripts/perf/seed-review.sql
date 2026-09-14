-- Local-only supplementary phase. Remove again before the primary after sweep.
insert into record_hints(id,tree_id,person_id,provider,external_id,url,summary,score,explanation,explanation_locale)
values('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','5d967033-e292-41c9-8a97-b0b59e3de4aa','openarch','perf:dddddddd-dddd-4ddd-8ddd-dddddddddddd','https://www.openarchieven.nl/perf:dddddddd-dddd-4ddd-8ddd-dddddddddddd','{"matched_name":"Synthetic Family 7","birth_year":1757,"eventtype":"Geboorte","eventplace":"Synthetic place 18","sourcetype":"BS Geboorte","archive":"Synthetic archive"}',85,'Synthetic immutable record for local review timing.','nl') on conflict do nothing;

insert into collaboration_settings(tree_id,enabled) values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true) on conflict(tree_id) do update set enabled=true;
