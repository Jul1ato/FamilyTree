-- Preserve original PDF sources behind the existing authenticated scan proxy.
-- Image upload/extraction limits remain unchanged in the application. PDFs
-- can be archived with a source citation without running image extraction.
begin;

alter table public.record_scans
  drop constraint record_scans_mime_type_check;
alter table public.record_scans
  add constraint record_scans_mime_type_check check (
    mime_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')
  );

update storage.buckets
set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
    file_size_limit = greatest(coalesce(file_size_limit, 0), 10485760)
where id = 'record-scans';

-- Bucket privacy, membership checks, object paths and row policies are unchanged.
commit;
