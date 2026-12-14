-- C2 private-file read policy: match the workspace and patient directory to the
-- authenticated clinician or workspace administrator.
drop policy if exists clinical_files_read on storage.objects;
create policy clinical_files_read on storage.objects
for select to authenticated
using (
 bucket_id='clinical-files'
 and (storage.foldername(name))[1]=(select app_private.current_workspace_id())::text
 and exists (
  select 1 from public.profiles p
  where p.id=(select auth.uid()) and p.is_active
    and p.workspace_id=(storage.foldername(objects.name))[1]::uuid
    and (
      p.role='admin'
      or (
        p.role='physiotherapist'
        and exists (
          select 1 from public.patients pt
          where pt.id=(storage.foldername(objects.name))[2]::uuid
            and pt.workspace_id=p.workspace_id
            and pt.assigned_therapist=p.id
        )
      )
    )
 )
);
