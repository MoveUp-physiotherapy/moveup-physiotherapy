create or replace function app_private.capture_payment_refund_metadata()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, app_private
as $$
begin
  if new.status = 'refunded' and old.status is distinct from 'refunded' then
    new.refunded_at := coalesce(new.refunded_at, now());
    new.refunded_by := coalesce(new.refunded_by, auth.uid());
    new.refund_reason := coalesce(nullif(trim(new.refund_reason), ''), 'Reason not captured by the previous dashboard version');
    perform set_config('app.audit_reason', new.refund_reason, true);
  end if;
  return new;
end;
$$;