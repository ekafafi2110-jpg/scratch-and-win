begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users (id,email) values ('05c00000-0000-0000-0000-000000000001','scr05c-manager@example.invalid');
insert into auth.sessions (id,user_id,created_at) values
  ('05c00000-0000-0000-0000-000000000002','05c00000-0000-0000-0000-000000000001',now());
insert into profiles (id,username,login_email,role) values
  ('05c00000-0000-0000-0000-000000000001','scr05c-manager','scr05c-manager@example.invalid','manager');
insert into campaigns (id,name,starts_at,ends_at) values
  ('05c00000-0000-0000-0000-000000000003','Historical grants',now() - interval '1 hour', now() + interval '1 day');
select scr03_publish_version('05c00000-0000-0000-0000-000000000001','05c00000-0000-0000-0000-000000000002',
  '05c00000-0000-0000-0000-000000000003',null,null,null,
  '[{"tier":"standard","name":"Old voucher","kind":"voucher","value_fils":1234,"quantity":3}]');
select scr05_issue('05c00000-0000-0000-0000-000000000001','05c00000-0000-0000-0000-000000000002',
  'SCR05C-HISTORICAL',5123,repeat('a',64),false);
-- Represent a card originally allocated by the retired settlement procedure.
insert into entitlement_incidents (invoice_id,reason,resolved_at,resolved_by)
select id,'service_unavailable',now(),'05c00000-0000-0000-0000-000000000001' from invoices where receipt_key='SCR05C-HISTORICAL';

select ok(not has_function_privilege('anon','scr05c_dashboard(uuid)','execute') and
  not has_function_privilege('anon','scr05c_ledger(text,date,date,text,integer,integer,uuid,text,text,timestamptz)','execute'),
  'Anonymous cannot call reporting RPCs');
select throws_ok($$select scr05c_dashboard(null)$$, '42501', null, 'Reporting requires an authenticated manager context');
select set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"05c00000-0000-0000-0000-000000000001","session_id":"05c00000-0000-0000-0000-000000000002"}',true);
select is(scr05c_dashboard('05c00000-0000-0000-0000-000000000003')->>'exceptional','1',
  'The dashboard includes settled historical cards in the exceptional indicator');
-- The report's default as-of is now(), so rows issued with clock_timestamp()
-- inside this test transaction are later than that snapshot. Check ledger
-- filtering in the HTTP integration, which runs in separate transactions.
select * from finish();
rollback;
