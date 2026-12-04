-- Run against a disposable local SCR-05 database before SCR-05A. All data and
-- schema changes are rolled back in this test session.
\set ON_ERROR_STOP on
begin;
create function pg_temp.legacy_id(n integer) returns uuid language sql immutable
as $$ select ('05aa0000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
insert into auth.users (id, email) values (pg_temp.legacy_id(1), 'scr05a-upgrade@example.invalid');
insert into auth.sessions (id, user_id, created_at) values (pg_temp.legacy_id(2), pg_temp.legacy_id(1), now());
insert into public.profiles (id, username, login_email, role)
values (pg_temp.legacy_id(1), 'scr05a-upgrade', 'scr05a-upgrade@example.invalid', 'manager');
insert into public.campaigns (id, name, starts_at, ends_at)
values (pg_temp.legacy_id(3), 'Existing live campaign', now() - interval '1 hour', now() + interval '1 hour');

create function pg_temp.legacy_issue(p_receipt text) returns jsonb language sql as $$
  select public.scr03_issue(pg_temp.legacy_id(1), pg_temp.legacy_id(2), pg_temp.legacy_id(3), p_receipt, 5000, repeat('a', 64));
$$;
create temporary table upgrade_cards (name text primary key, data jsonb not null);
select public.scr03_publish_version(pg_temp.legacy_id(1), pg_temp.legacy_id(2), pg_temp.legacy_id(3), null, null, null,
  '[{"tier":"standard","kind":"voucher","name":"Previous rules","value_fils":1200,"quantity":1}]');
insert into upgrade_cards values ('old', pg_temp.legacy_issue('UPGRADE-OLD'));
select public.scr03_publish_version(pg_temp.legacy_id(1), pg_temp.legacy_id(2), pg_temp.legacy_id(3), null, null, null,
  '[{"tier":"standard","kind":"voucher","name":"Current rules","value_fils":2000,"quantity":1,"reserve_quantity":2}]');
insert into upgrade_cards values ('current', pg_temp.legacy_issue('UPGRADE-CURRENT'));
insert into upgrade_cards values ('resolved', pg_temp.legacy_issue('UPGRADE-RESOLVED')), ('pending', pg_temp.legacy_issue('UPGRADE-PENDING'));
select public.scr03_release_reserve(pg_temp.legacy_id(1), pg_temp.legacy_id(2),
  (select id from public.campaign_versions where campaign_id = pg_temp.legacy_id(3) and version = 2),
  'standard', 'Legacy approval');
select public.scr03_settle_incident(pg_temp.legacy_id(1), pg_temp.legacy_id(2),
  (select (data->>'incident_id')::uuid from upgrade_cards where name = 'resolved'));
insert into upgrade_cards values ('legacy-issued', pg_temp.legacy_issue('UPGRADE-RESOLVED'));

create function pg_temp.history_hash() returns text language sql as $$
  select md5(jsonb_build_array(
    (select jsonb_agg(to_jsonb(c) order by c.id) from public.cards c),
    (select jsonb_agg(to_jsonb(i) order by i.id) from public.invoices i),
    (select jsonb_agg(to_jsonb(e) order by e.id) from public.entitlement_incidents e),
    (select jsonb_agg(to_jsonb(v) order by v.id) from public.campaign_versions v),
    (select jsonb_agg(to_jsonb(a) order by a.id) from public.audit_events a),
    (select jsonb_agg(to_jsonb(s) - 'cycle_no' order by s.id) from public.prize_slots s),
    (select jsonb_agg(to_jsonb(x) order by x.invoice_id) from private.scr03_issuance_context x)
  )::text);
$$;
create temporary table before_upgrade as select pg_temp.history_hash() as history_hash;

\ir ../../supabase/migrations/20261204110000_scr_05a_renewal.sql

do $$
declare
  old_card jsonb;
  redeemed jsonb;
  availability jsonb;
begin
  if pg_temp.history_hash() is distinct from (select history_hash from before_upgrade) then
    raise exception 'Migration rewrote historical data';
  end if;
  if pg_temp.legacy_issue('UPGRADE-OLD') is distinct from (select data from upgrade_cards where name = 'old')
    or pg_temp.legacy_issue('UPGRADE-RESOLVED') is distinct from (select data from upgrade_cards where name = 'legacy-issued')
  then raise exception 'Historical card tokens were not preserved'; end if;
  if pg_temp.legacy_issue('UPGRADE-PENDING')->>'historical' is distinct from 'true'
    or pg_temp.legacy_issue('UPGRADE-NEW')->>'status' is distinct from 'stock_exhausted'
    or (select count(*) from public.entitlement_incidents) <> 2
  then raise exception 'Legacy rights not preserved or a new incident was created'; end if;

  select to_jsonb(s) into availability from public.scr05a_inventory(pg_temp.legacy_id(1), pg_temp.legacy_id(2),
    pg_temp.legacy_id(3)) s where s.tier = 'standard';
  if not (availability @> '{"quantity":1,"remaining":0,"renewals_done":0,"total_issued":2,"renewal_enabled":false}') then
    raise exception 'Inventory included legacy reserve or an exceptional card: %', availability;
  end if;
  begin
    perform public.scr03_settle_incident(pg_temp.legacy_id(1), pg_temp.legacy_id(2),
      (select (data->>'incident_id')::uuid from upgrade_cards where name = 'pending'));
    raise exception 'Legacy settlement remained executable';
  exception when object_not_in_prerequisite_state then null;
  end;

  old_card := public.scr05_customer((select data->>'open_token' from upgrade_cards where name = 'old'), repeat('b', 64), false, 6000);
  if (old_card #>> '{prize,value_fils}') is distinct from '1200' then raise exception 'Old award was changed'; end if;
  redeemed := public.scr05_redeem(pg_temp.legacy_id(1), pg_temp.legacy_id(2), old_card->>'redeem_token',
    true, 'UPGRADE-POS', 5000, 5000);
  if redeemed->>'applied_amount_fils' is distinct from '1200' then raise exception 'Old award could not be redeemed'; end if;
end;
$$;

select 'PASS: populated SCR-05 upgrade preserves records and historical QR, prize and POS rights' as verification;
rollback;
