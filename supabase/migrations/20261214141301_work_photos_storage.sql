-- Fotos privadas das obras, guardadas no Storage e fora do JSON dos registros.
begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('work-photos', 'work-photos', false, 1048576, array['image/webp'])
on conflict (id) do update
  set name = excluded.name,
      public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists work_photos_read on storage.objects;
create policy work_photos_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'work-photos'
    and cardinality(storage.foldername(name)) = 2
    and exists (
      select 1 from public.obras o
       where o.project_id = (storage.foldername(name))[1]
         and o.id = (storage.foldername(name))[2]
         and secap_private.obra_allowed(o, false)
    )
  );

drop policy if exists work_photos_upload on storage.objects;
create policy work_photos_upload on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'work-photos'
    and cardinality(storage.foldername(name)) = 2
    and name ~ '^[A-Za-z0-9_-]+/[A-Za-z0-9_-]+/[a-f0-9-]+\.webp$'
    and exists (
      select 1 from public.obras o
       where o.project_id = (storage.foldername(name))[1]
         and o.id = (storage.foldername(name))[2]
         and secap_private.obra_allowed(o, true)
    )
  );

drop policy if exists work_photos_delete on storage.objects;
create policy work_photos_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'work-photos'
    and cardinality(storage.foldername(name)) = 2
    and exists (
      select 1 from public.obras o
       where o.project_id = (storage.foldername(name))[1]
         and o.id = (storage.foldername(name))[2]
         and secap_private.obra_allowed(o, true)
    )
  );

commit;
