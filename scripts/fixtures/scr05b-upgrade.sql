-- Run from psql against a disposable local SCR-05A database. The fixture and
-- migration roll back together after comparing the old data and contracts.
\set ON_ERROR_STOP on
begin;
create function pg_temp.legacy_id(n integer) returns uuid language sql immutable
as $$ select ('05bb0000-0000-0000-0000-' || lpad(n::text,12,'0'))::uuid $$;
insert into auth.users (id,email) values (pg_temp.legacy_id(1),'scr05b-upgrade@example.invalid');
insert into auth.sessions (id,user_id,created_at) values (pg_temp.legacy_id(2),pg_temp.legacy_id(1),now());
insert into public.profiles (id,username,login_email,role)
values (pg_temp.legacy_id(1),'scr05b-upgrade','scr05b-upgrade@example.invalid','manager');
insert into public.campaigns (id,name,starts_at,ends_at)
values (pg_temp.legacy_id(3),'Upgrade fixture',now() - interval '1 hour',now() + interval '1 hour');
select public.scr03_publish_version(pg_temp.legacy_id(1),pg_temp.legacy_id(2),pg_temp.legacy_id(3),null,null,null,
  '[{"tier":"standard","name":"Old voucher","kind":"voucher","value_fils":1200,"quantity":1}]');

create function pg_temp.issue() returns jsonb language sql as $$
  select public.scr05_issue(pg_temp.legacy_id(1),pg_temp.legacy_id(2),'05B-UPGRADE-VALID',5000,repeat('a',64),false);
$$;
create temporary table existing_card as select pg_temp.issue() as payload;
insert into public.invoices (id,campaign_id,receipt_number,net_amount_fils,recorded_by)
values (pg_temp.legacy_id(4),pg_temp.legacy_id(3),'05B-UPGRADE-INCIDENT',5000,pg_temp.legacy_id(1));
insert into public.entitlement_incidents (invoice_id,reason) values (pg_temp.legacy_id(4),'service_unavailable');

create function pg_temp.snapshot() returns jsonb language sql as $$
  select jsonb_build_array(
    (select jsonb_agg(to_jsonb(c) - 'issue_kind' order by c.id) from public.cards c),
    (select jsonb_agg(to_jsonb(i) - 'purchased_at' order by i.id) from public.invoices i),
    (select jsonb_agg(to_jsonb(c) - 'allow_exceptional_issue' order by c.id) from public.campaigns c),
    (select jsonb_agg(to_jsonb(e) order by e.id) from public.entitlement_incidents e),
    (select jsonb_agg(to_jsonb(a) order by a.id) from public.audit_events a),
    (select jsonb_agg(to_jsonb(h) order by h.id) from private.scr05a_tier_history h),
    (select jsonb_agg(to_jsonb(p) order by p.id) from private.scr05a_policy p)
  );
$$;
create temporary table before_upgrade as select pg_temp.snapshot() as snapshot;

\ir ../../supabase/migrations/20261204150000_scr_05b_previous_receipts.sql

do $$
declare
  revealed jsonb;
  redeemed jsonb;
begin
  if pg_temp.snapshot() is distinct from (select snapshot from before_upgrade) then
    raise exception 'Upgrade rewrote historical data';
  end if;
  if pg_temp.issue() is distinct from (select payload from existing_card) then
    raise exception 'Existing open token or issuance contract changed';
  end if;
  if (select allow_exceptional_issue from public.campaigns where id=pg_temp.legacy_id(3)) then
    raise exception 'Existing campaign enabled exceptional issuance by default';
  end if;
  if public.scr05b_issue_previous(pg_temp.legacy_id(1),pg_temp.legacy_id(2),'05B-UPGRADE-INCIDENT',
    clock_timestamp() at time zone 'Asia/Amman',5000,repeat('a',64))->>'status' is distinct from 'duplicate_invoice'
  then raise exception 'An existing entitlement invoice was eligible to issue again'; end if;

  revealed := public.scr05_customer((select payload->>'open_token' from existing_card),repeat('b',64),false,6000);
  if revealed #>> '{prize,value_fils}' is distinct from '1200' then
    raise exception 'Historical prize changed or cannot be revealed';
  end if;
  redeemed := public.scr05_redeem(pg_temp.legacy_id(1),pg_temp.legacy_id(2),revealed->>'redeem_token',
    true,'05B-UPGRADE-CHECKOUT',5000,5000);
  if redeemed->>'applied_amount_fils' is distinct from '1200' then
    raise exception 'Historical voucher cannot be redeemed under existing terms';
  end if;
end;
$$;

select 'PASS: populated SCR-05B upgrade preserves records, receipts, QR and redemption' as verification;
rollback;
