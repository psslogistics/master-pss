-- Candidate only, do not apply before the compatible Worker has been deployed
-- and its service-only scoped KYC query verified with authorized test accounts.
-- Remove direct sensitive KYC table access for assigned employees; their
-- permission-gated status-only and credit booking Worker endpoints retain
-- the scoped server-only lookup. Client members and Super Admin stay unchanged.
alter policy client_kyc_profiles_read on public.client_kyc_profiles
to authenticated
using (public.is_super_admin() or public.is_client_member(client_id));
