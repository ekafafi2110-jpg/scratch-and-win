-- Run with psql on a disposable local SCR-05B database.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id,email) values ('05c10000-0000-0000-0000-000000000001','upgrade-05c@example.invalid');
insert into auth.sessions (id,user_id,created_at)
values ('05c10000-0000-0000-0000-000000000002','05c10000-0000-0000-0000-000000000001',now());
insert into public.profiles (id,username,login_email,role)
values ('05c10000-0000-0000-0000-000000000001','upgrade-05c','upgrade-05c@example.invalid','manager');
insert into public.campaigns (id,name,starts_at,ends_at)
values ('05c10000-0000-0000-0000-000000000003','Upgrade sample',now() - interval '1 hour',now() + interval '1 hour');
select public.scr03_publish_version('05c10000-0000-0000-0000-000000000001','05c10000-0000-0000-0000-000000000002',
  '05c10000-0000-0000-0000-000000000003',null,null,null,
  '[{"tier":"standard","kind":"voucher","name":"Upgrade voucher","value_fils":1253,"quantity":3}]');
select public.scr05_issue('05c10000-0000-0000-0000-000000000001','05c10000-0000-0000-0000-000000000002',
  'SCR05C-UPGRADE',5123,repeat('a',64),false);

select pg_sleep(.01);
create temporary table previous_grants as
select public.scr05b_issue_previous('05c10000-0000-0000-0000-000000000001','05c10000-0000-0000-0000-000000000002',
  'SCR05C-TIME',clock_timestamp() at time zone 'Asia/Amman',5123,repeat('a',64)) as dated_time,
  public.scr05b_issue_previous_date('05c10000-0000-0000-0000-000000000001','05c10000-0000-0000-0000-000000000002',
  'SCR05C-DATE',(clock_timestamp() at time zone 'Asia/Amman')::date,5123,repeat('a',64)) as date_only;

create function pg_temp.reporting_snapshot() returns jsonb language sql as $$
  select jsonb_build_array(
    (select jsonb_agg(to_jsonb(c) order by id) from public.campaigns c),
    (select jsonb_agg(to_jsonb(i) order by id) from public.invoices i),
    (select jsonb_agg(to_jsonb(c) order by id) from public.cards c),
    (select jsonb_agg(to_jsonb(p) order by id) from public.prize_slots p),
    (select jsonb_agg(to_jsonb(r) order by id) from public.redemptions r),
    (select jsonb_agg(to_jsonb(e) order by id) from public.entitlement_incidents e)
  );
$$;
create temporary table before_reporting as select pg_temp.reporting_snapshot() as data;

\ir ../../supabase/migrations/20261204160000_scr_05c_reporting.sql

do $$
begin
  if (select dated_time->>'status' from previous_grants) is distinct from 'issued'
    or (select date_only->>'status' from previous_grants) is distinct from 'issued'
    or not exists (select from public.invoices where receipt_key='SCR05C-DATE' and purchased_on is not null and purchased_at is null)
    or not exists (select from public.invoices where receipt_key='SCR05C-TIME' and purchased_at is not null and purchased_on is null)
  then raise exception 'Fixture did not create both purchase precisions'; end if;
  if pg_temp.reporting_snapshot() is distinct from (select data from before_reporting) then
    raise exception 'Reporting upgrade changed existing data';
  end if;
end;
$$;
select set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"05c10000-0000-0000-0000-000000000001","session_id":"05c10000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
do $$
begin
  if (public.scr05c_dashboard('05c10000-0000-0000-0000-000000000003')->>'issued') is distinct from '3'
    or (public.scr04_dashboard()->>'issued') is distinct from (public.scr05c_dashboard(null)->>'issued') then
    raise exception 'Old and new reporting contracts disagree after upgrade';
  end if;
end;
$$;
rollback;
