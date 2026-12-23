-- Candidate only. Do not apply without isolated tests and specific release approval.
-- Keep existing approved accounts approved, but make reviewed/submitted KYC immutable
-- for client users until an authorized Super Admin requests changes.
-- No client status, identity data, API key or storage object is rewritten by this DDL.
create or replace function private.guard_client_kyc_profile_write()
returns trigger language plpgsql security definer
set search_path = ''
as $$
declare actor uuid := auth.uid();
begin
  -- Internal service operations remain trusted; ordinary authenticated actors
  -- and SECURITY DEFINER RPCs invoked by them still have their JWT subject.
  if actor is null then return new; end if;
  if not public.is_super_admin() then
    if not public.is_client_member(new.client_id) then
      raise exception using errcode='42501', message='An active client assignment is required for KYC';
    end if;
    if tg_op='UPDATE' then
      if old.status not in ('not_started','draft','needs_changes','rejected') then
        raise exception using errcode='42501', message='KYC is locked. Ask Super Admin to request changes before editing.';
      end if;
      -- A changed number must not inherit verification for a different number.
      if new.mobile_number is distinct from old.mobile_number and new.phone_verified_at is not distinct from old.phone_verified_at then
        new.phone_verified_at := null;
      end if;
    end if;
  end if;
  -- Require live private objects, not merely metadata rows, when the review
  -- snapshot is newly submitted or approved. Existing approved rows untouched.
  if new.status in ('submitted','approved') and (tg_op='INSERT' or new.status is distinct from old.status or (new.status='approved' and new.reviewed_at is distinct from old.reviewed_at)) then
    if (select count(*) from public.client_kyc_documents d
        where d.client_id=new.client_id and d.document_type in ('aadhaar','gst','pan')
          and d.status in ('submitted','approved')
          and position(d.client_id::text||'/'||d.document_type||'/' in d.object_path)=1
          and exists(select 1 from storage.objects o where o.bucket_id='client-kyc-documents' and o.name=d.object_path)) <> 3 then
      raise exception using errcode='22023', message='All three required KYC files must exist before submission or approval';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_client_kyc_profile_write() from public, anon, authenticated;
drop trigger if exists client_kyc_profile_guard on public.client_kyc_profiles;
create trigger client_kyc_profile_guard before insert or update on public.client_kyc_profiles
for each row execute function private.guard_client_kyc_profile_write();

-- Direct metadata INSERT and legacy RPC upsert both use the same guard.
-- Lock the profile so a document cannot be swapped concurrently with review.
create or replace function private.guard_client_kyc_document_write()
returns trigger language plpgsql security definer
set search_path = ''
as $$
declare actor uuid := auth.uid(); profile_status text;
begin
  if actor is null or public.is_super_admin() then return new; end if;
  if not public.is_client_member(new.client_id) or new.uploaded_by is distinct from actor then
    raise exception using errcode='42501', message='An active client assignment is required for KYC';
  end if;
  select k.status into profile_status from public.client_kyc_profiles k
    where k.client_id=new.client_id for update;
  if profile_status is null or profile_status not in ('not_started','draft','needs_changes','rejected') then
    raise exception using errcode='42501', message='KYC is locked. Ask Super Admin to request changes before editing.';
  end if;
  if new.status<>'submitted' or new.reviewed_by is not null or new.review_note is not null
    or new.document_type not in ('aadhaar','gst','pan','other')
    or new.content_type not in ('application/pdf','image/jpeg','image/png')
    or nullif(btrim(new.original_filename),'') is null or length(new.original_filename)>255
    or position(new.client_id::text||'/'||new.document_type||'/' in new.object_path)<>1
    or not exists(select 1 from storage.objects o where o.bucket_id='client-kyc-documents' and o.name=new.object_path) then
    raise exception using errcode='22023', message='Upload a valid private KYC file before saving its record';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_client_kyc_document_write() from public, anon, authenticated;
drop trigger if exists client_kyc_document_guard on public.client_kyc_documents;
create trigger client_kyc_document_guard before insert or update on public.client_kyc_documents
for each row execute function private.guard_client_kyc_document_write();

-- Clients upload new immutable object names. Old UI's upsert=true still works
-- for fresh UUID paths (tested in the PostgreSQL fixture); overwrite is denied.
-- Other storage buckets and Super Admin reads remain unchanged.
drop policy if exists client_kyc_storage_insert on storage.objects;
create policy client_kyc_storage_insert on storage.objects for insert to authenticated
with check (bucket_id='client-kyc-documents' and exists (
  select 1 from public.client_kyc_profiles k
  where k.client_id::text=(storage.foldername(name))[1]
    and public.is_client_member(k.client_id)
    and k.status in ('not_started','draft','needs_changes','rejected')
    and (storage.foldername(name))[2] in ('aadhaar','gst','pan','other')
));
drop policy if exists client_kyc_storage_update on storage.objects;
create policy client_kyc_storage_update on storage.objects for update to authenticated
using (bucket_id='client-kyc-documents' and public.is_super_admin())
with check (bucket_id='client-kyc-documents' and public.is_super_admin());

-- Direct client INSERT never creates fake OTP/review metadata. Existing
-- draft UI supplies client_id + status; admin draft creation likewise.
-- Preserve allowed identity fields, prevent fabricated timestamps/reviewer.
revoke insert on public.client_kyc_profiles from authenticated;
grant insert (client_id,status,gst_number,pan_number,aadhaar_last4,aadhaar_number,mobile_number)
  on public.client_kyc_profiles to authenticated;
revoke insert on public.client_kyc_documents from authenticated;
grant insert (id,client_id,document_type,object_path,original_filename,content_type,status,uploaded_by)
  on public.client_kyc_documents to authenticated;

-- Existing activation function is a trigger-only path, not a public RPC.
revoke execute on function public.activate_client_after_kyc_approval() from public, anon, authenticated;
