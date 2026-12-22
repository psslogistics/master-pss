-- Repair the existing invoker RPC without granting table access or bypassing the Super Admin gate.
CREATE OR REPLACE FUNCTION private.set_employee_permission_override(
  target_employee_user_id uuid,
  target_permission_key text,
  target_mode text,
  actor_user_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE previous_mode text;
BEGIN
  IF actor_user_id IS NULL OR actor_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'actor_mismatch';
  END IF;
  IF NOT private.is_super_admin() THEN RAISE EXCEPTION 'super_admin_required'; END IF;
  IF target_mode IS NULL OR target_mode NOT IN ('inherit', 'grant', 'revoke') THEN RAISE EXCEPTION 'invalid_mode'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.permissions WHERE permission_key = target_permission_key AND panel = 'admin' AND assignable_to_employee = true) THEN RAISE EXCEPTION 'permission_not_assignable'; END IF;
  PERFORM 1 FROM public.employee_profiles WHERE user_id = target_employee_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'employee_not_found'; END IF;
  IF EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id = ur.role_id WHERE ur.user_id = target_employee_user_id AND ur.is_active AND r.role_code = 'super_admin') THEN RAISE EXCEPTION 'super_admin_target'; END IF;
  SELECT mode INTO previous_mode FROM public.employee_permission_overrides WHERE employee_user_id = target_employee_user_id AND permission_key = target_permission_key;
  DELETE FROM public.employee_permission_overrides WHERE employee_user_id = target_employee_user_id AND permission_key = target_permission_key;
  IF target_mode <> 'inherit' THEN
    INSERT INTO public.employee_permission_overrides (employee_user_id, permission_key, mode, assigned_by)
    VALUES (target_employee_user_id, target_permission_key, target_mode, actor_user_id);
  END IF;
  INSERT INTO public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  VALUES (actor_user_id, CASE WHEN target_mode = 'inherit' THEN 'Removed employee permission override' WHEN target_mode = 'grant' THEN 'Granted employee permission' ELSE 'Revoked employee permission' END, 'Employee', target_employee_user_id::text, pg_catalog.jsonb_build_object('permissionKey', target_permission_key, 'mode', previous_mode), pg_catalog.jsonb_build_object('permissionKey', target_permission_key, 'mode', target_mode));
END;
$function$;
REVOKE ALL ON FUNCTION private.set_employee_permission_override(uuid, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.set_employee_permission_override(uuid, text, text, uuid) TO authenticated;
