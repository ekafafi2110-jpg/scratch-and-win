begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

select has_table('public', 'profiles', 'Auth profiles exist');
select has_table('public', 'staff_permissions', 'Staff permissions exist');
select has_table('public', 'campaign_versions', 'Campaign versions exist');
select has_table('public', 'entitlement_incidents', 'Entitlement incidents exist');
select is((select public from storage.buckets where id = 'prize-images'), false, 'Prize images are private');

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000001', 'm@example.invalid'),
  ('00000000-0000-0000-0000-000000000002', 's@example.invalid'),
  ('00000000-0000-0000-0000-000000000003', 'r@example.invalid'),
  ('00000000-0000-0000-0000-000000000004', 'p@example.invalid'),
  ('00000000-0000-0000-0000-000000000005', 'd@example.invalid');
insert into auth.sessions (id, user_id, created_at) values
  ('00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-000000000001', now()),
  ('00000000-0000-0000-0000-000000000012', '00000000-0000-0000-0000-000000000002', now()),
  ('00000000-0000-0000-0000-000000000013', '00000000-0000-0000-0000-000000000003', now()),
  ('00000000-0000-0000-0000-000000000014', '00000000-0000-0000-0000-000000000004', now()),
  ('00000000-0000-0000-0000-000000000015', '00000000-0000-0000-0000-000000000005', now());
insert into profiles (id, username, display_name, login_email, role, active, must_change_password)
select id, split_part(email, '@', 1) || 'user',
  case when email = 's@example.invalid' then 'موظف اختباري' end, email,
  case when email = 'm@example.invalid' then 'manager' else 'employee' end,
  email <> 'd@example.invalid', email = 'p@example.invalid'
from auth.users where email in ('m@example.invalid', 's@example.invalid', 'r@example.invalid', 'p@example.invalid', 'd@example.invalid');
insert into staff_permissions (profile_id, can_issue, can_redeem) values
  ('00000000-0000-0000-0000-000000000002', true, false),
  ('00000000-0000-0000-0000-000000000003', false, true),
  ('00000000-0000-0000-0000-000000000004', true, true),
  ('00000000-0000-0000-0000-000000000005', true, true);

insert into campaigns (id, name) values
  ('00000000-0000-0000-0000-000000000021', 'Synthetic campaign 1'),
  ('00000000-0000-0000-0000-000000000022', 'Synthetic campaign 2');
insert into campaign_versions (id, campaign_id, version, scratch_valid_for_seconds) values
  ('00000000-0000-0000-0000-000000000031', '00000000-0000-0000-0000-000000000021', 1, 86400),
  ('00000000-0000-0000-0000-000000000032', '00000000-0000-0000-0000-000000000022', 1, 86400);
insert into prize_definitions (id, campaign_version_id, tier, name, kind, value_fils) values
  ('00000000-0000-0000-0000-000000000041', '00000000-0000-0000-0000-000000000031', 'standard', 'Synthetic A', 'voucher', 1000),
  ('00000000-0000-0000-0000-000000000042', '00000000-0000-0000-0000-000000000032', 'standard', 'Synthetic B', 'voucher', 1000);
insert into prize_slots (id, prize_definition_id, ordinal) values
  ('00000000-0000-0000-0000-000000000051', '00000000-0000-0000-0000-000000000041', 1),
  ('00000000-0000-0000-0000-000000000052', '00000000-0000-0000-0000-000000000041', 2),
  ('00000000-0000-0000-0000-000000000053', '00000000-0000-0000-0000-000000000042', 1);
insert into invoices (id, campaign_id, receipt_number, net_amount_fils, recorded_by) values
  ('00000000-0000-0000-0000-000000000061', '00000000-0000-0000-0000-000000000021', 'POS-123', 5000, '00000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-000000000062', '00000000-0000-0000-0000-000000000021', 'POS-124', 10000, '00000000-0000-0000-0000-000000000002');
insert into cards (id, invoice_id, campaign_id, campaign_version_id, prize_definition_id, prize_slot_id,
  issued_by, scratch_expires_at, status, revealed_at, redeem_expires_at)
values ('00000000-0000-0000-0000-000000000071', '00000000-0000-0000-0000-000000000061',
  '00000000-0000-0000-0000-000000000021', '00000000-0000-0000-0000-000000000031',
  '00000000-0000-0000-0000-000000000041', '00000000-0000-0000-0000-000000000051',
  '00000000-0000-0000-0000-000000000002', now() + interval '1 day', 'redeemed', now(), now() + interval '7 days');
insert into redemptions (card_id, redeemed_by, receipt_number, applied_amount_fils)
values ('00000000-0000-0000-0000-000000000071', '00000000-0000-0000-0000-000000000003', 'R-123', 1000);
insert into audit_events (actor_id, action) values ('00000000-0000-0000-0000-000000000001', 'test.created');
insert into storage.objects (bucket_id, name) values ('prize-images', 'synthetic.png');

select col_type_is('public', 'prize_definitions', 'cost_fils', 'integer', 'Free item costs use integer fils');
select lives_ok($$insert into prize_definitions (campaign_version_id, tier, name, kind, cost_fils) values
  ('00000000-0000-0000-0000-000000000031', 'standard', 'Unknown cost', 'free_item', null),
  ('00000000-0000-0000-0000-000000000031', 'standard', 'Zero cost', 'free_item', 0),
  ('00000000-0000-0000-0000-000000000031', 'standard', 'Known cost', 'free_item', 125)$$,
  'Free item cost can be absent, zero, or positive');
select throws_ok($$insert into prize_definitions (campaign_version_id, tier, name, kind, cost_fils)
  values ('00000000-0000-0000-0000-000000000031', 'standard', 'Negative cost', 'free_item', -1)$$,
  '23514', null, 'Free item cost cannot be negative');
select throws_ok($$insert into prize_definitions (campaign_version_id, tier, name, kind, value_fils, cost_fils)
  values ('00000000-0000-0000-0000-000000000031', 'standard', 'Voucher with cost', 'voucher', 1000, 0)$$,
  '23514', null, 'Only free items can specify a cost');
select throws_ok($$update profiles set display_name = ' ' where username = 'suser'$$,
  '23514', null, 'Blank display names are rejected');
select throws_ok($$update profiles set display_name = repeat('أ', 101) where username = 'suser'$$,
  '23514', null, 'Overlong display names are rejected');
select throws_ok($$select scr02_register_account(
  '00000000-0000-0000-0000-000000000002', 'new-employee',
  '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000011'
)$$, '23514', 'Employee display name required', 'Staff registration at the database requires a display name');
select lives_ok($$select scr02_update_staff(
  '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000011',
  '00000000-0000-0000-0000-000000000005', p_display_name => 'Legacy Employee'
)$$, 'Manager can name a legacy employee');
select ok((select display_name = 'Legacy Employee' and not active from profiles where username = 'duser'),
  'Naming a legacy employee preserves the username and disabled status');

select throws_ok($$insert into invoices (campaign_id, receipt_number, net_amount_fils, recorded_by)
values ('00000000-0000-0000-0000-000000000022', E'\t pos-123 \n', 5000, '00000000-0000-0000-0000-000000000002')$$,
'23505', null, 'Invoice key is unique across campaigns and normalizes case and whitespace');
select throws_ok($$insert into invoices (campaign_id, receipt_number, net_amount_fils, recorded_by)
values ('00000000-0000-0000-0000-000000000021', 'NEG', -1, '00000000-0000-0000-0000-000000000002')$$,
'23514', null, 'Negative invoice amount is rejected');
select col_type_is('public', 'invoices', 'net_amount_fils', 'integer', 'Invoices use integer fils');
select col_type_is('public', 'redemptions', 'applied_amount_fils', 'integer', 'Redemptions use integer fils');
select throws_ok($$insert into prize_slots (prize_definition_id, ordinal)
values ('00000000-0000-0000-0000-000000000041', 0)$$, '23514', null, 'Stock ordinal must be positive');
select throws_ok($$insert into prize_slots (prize_definition_id, ordinal)
values ('00000000-0000-0000-0000-000000000041', 1)$$, '23505', null, 'A funded slot ordinal cannot be duplicated');
select throws_ok($$update campaign_versions set version = 2$$, '55000', null, 'Campaign versions are immutable');
select throws_ok($$update audit_events set action = 'changed'$$, '55000', null, 'Audit is immutable');
select throws_ok($$delete from audit_events$$, '55000', null, 'Audit cannot be deleted');
select throws_ok($$truncate audit_events$$, '55000', null, 'Audit cannot be truncated');
select throws_ok($$insert into cards (invoice_id, campaign_id, campaign_version_id, prize_definition_id, prize_slot_id, issued_by, scratch_expires_at)
select invoice_id, campaign_id, campaign_version_id, prize_definition_id, '00000000-0000-0000-0000-000000000052', issued_by, scratch_expires_at
from cards where id='00000000-0000-0000-0000-000000000071'$$, '23505', null, 'One card per invoice');
select throws_ok($$insert into cards (invoice_id, campaign_id, campaign_version_id, prize_definition_id, prize_slot_id, issued_by, scratch_expires_at)
select '00000000-0000-0000-0000-000000000062', campaign_id, campaign_version_id, prize_definition_id, prize_slot_id, issued_by, scratch_expires_at
from cards where id='00000000-0000-0000-0000-000000000071'$$, '23505', null, 'An occupied slot cannot be allocated again');
select throws_ok($$insert into cards (invoice_id, campaign_id, campaign_version_id, prize_definition_id, prize_slot_id, issued_by, scratch_expires_at)
select '00000000-0000-0000-0000-000000000062', campaign_id, campaign_version_id, '00000000-0000-0000-0000-000000000042',
  '00000000-0000-0000-0000-000000000053', issued_by, scratch_expires_at
from cards where id='00000000-0000-0000-0000-000000000071'$$, '23503', null, 'A prize from another campaign version cannot be attached');
select throws_ok($$insert into redemptions (card_id, redeemed_by, receipt_number)
values ('00000000-0000-0000-0000-000000000071', '00000000-0000-0000-0000-000000000003', 'OTHER')$$,
'23505', null, 'One redemption per card');
select throws_ok($$insert into redemptions (card_id, redeemed_by, applied_amount_fils)
values ('00000000-0000-0000-0000-000000000071', '00000000-0000-0000-0000-000000000003', 100)$$,
'23514', null, 'A positive applied discount requires a receipt number');
select throws_ok($$update cards set slot_released_at = now(), status = 'expired'$$,
'23514', null, 'An already revealed prize cannot be returned to inventory');
select lives_ok($$insert into cards (id, invoice_id, campaign_id, campaign_version_id, prize_definition_id, prize_slot_id,
  issued_by, scratch_expires_at, status, revealed_at, redeem_expires_at)
select '00000000-0000-0000-0000-000000000072', '00000000-0000-0000-0000-000000000062',
  campaign_id, campaign_version_id, prize_definition_id, '00000000-0000-0000-0000-000000000052',
  issued_by, scratch_expires_at, status, revealed_at, redeem_expires_at
from cards where id='00000000-0000-0000-0000-000000000071'$$, 'Another funded slot can back a separate card');
select throws_ok($$insert into redemptions (card_id, redeemed_by, receipt_number)
values ('00000000-0000-0000-0000-000000000072', '00000000-0000-0000-0000-000000000003', ' r-123 ')$$,
'23505', null, 'A normalized redemption receipt cannot be recorded again');
select throws_ok($$update cards set prize_slot_id = prize_slot_id$$, '55000', null, 'Card snapshot fields are immutable');

create function pg_temp.set_user(user_suffix text, session_suffix text) returns void
language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-0000-0000-0000000000' || user_suffix,
    'session_id', '00000000-0000-0000-0000-0000000000' || session_suffix,
    'role', 'authenticated', 'user_metadata', json_build_object('role', 'manager', 'can_redeem', true)
  )::text, true);
$$;

set local role anon;
select throws_ok($$select * from invoices$$, '42501', null, 'Anonymous users cannot read invoices');
select throws_ok($$select * from scr02_auth_context()$$, '42501', null, 'Anonymous users cannot read auth context');
select throws_ok($$select display_name from profiles$$, '42501', null, 'Anonymous users cannot read employee names');
select is((select count(*) from storage.objects where bucket_id='prize-images'), 0::bigint, 'Anonymous users cannot see prize images');
reset role;

select pg_temp.set_user('01', '11');
set local role authenticated;
select is((select role from scr02_auth_context()), 'manager', 'Manager resolves from current account state');
select ok((select can_issue and can_redeem from scr02_auth_context()), 'Manager has both capabilities');
select is((select count(*) from invoices where campaign_id = '00000000-0000-0000-0000-000000000021'),
  2::bigint, 'Manager can read store records');
select is((select count(*) from storage.objects where bucket_id='prize-images'), 1::bigint, 'Manager can view prize images');
select throws_ok($$select login_email from profiles$$, '42501', null, 'Internal login mapping is server-only');
select throws_ok($$update invoices set net_amount_fils = 10$$, '42501', null, 'Manager cannot write operational records directly');
select throws_ok($$update staff_permissions set can_issue = true$$, '42501', null, 'Manager cannot bypass staff management routes');
select throws_ok($$select scr02_register_account('00000000-0000-0000-0000-000000000001', 'new-manager')$$,
'42501', null, 'Authenticated callers cannot invoke privileged account administration directly');
reset role;

select pg_temp.set_user('02', '12');
set local role authenticated;
select ok((select can_issue and not can_redeem from scr02_auth_context()), 'Issue permission is independent');
select is((select count(*) from profiles), 1::bigint, 'Employee reads their own profile only');
select is((select display_name from profiles), 'موظف اختباري', 'Employee can read their own display name');
select throws_ok($$update profiles set display_name = 'Changed'$$,
  '42501', null, 'Employee cannot update their own display name');
select is((select count(*) from invoices), 0::bigint, 'Employee cannot list operational records');
select is((select count(*) from prize_slots), 0::bigint, 'Employee cannot inspect reserved prizes');
select is((select count(*) from storage.objects where bucket_id='prize-images'), 0::bigint, 'Employee cannot view prize images');
select throws_ok($$insert into storage.objects (bucket_id,name) values ('prize-images','forbidden.png')$$,
'42501', null, 'Employee cannot upload prize images');
select throws_ok($$update profiles set role='manager'$$, '42501', null, 'Employee cannot self-promote');
reset role;

select pg_temp.set_user('03', '13');
set local role authenticated;
select ok((select can_redeem and not can_issue from scr02_auth_context()), 'Redeem permission is independent');
reset role;

select pg_temp.set_user('04', '14');
set local role authenticated;
select ok((select must_change_password and not can_issue and not can_redeem from scr02_auth_context()),
  'Temporary-password session can only see its restricted status');
select is((select count(*) from profiles), 0::bigint, 'Temporary-password employee cannot use regular profile access');
reset role;

select pg_temp.set_user('05', '15');
set local role authenticated;
select is((select count(*) from scr02_auth_context()), 0::bigint, 'Disabled account denied even with existing JWT');
reset role;

select set_config('scr02.test_operation', public.scr02_begin_credential_change(
  '00000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000014',
  '00000000-0000-0000-0000-000000000004', false
)::text, true) is not null as acquired;
select throws_ok($$select public.scr02_begin_credential_change(
  '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000011',
  '00000000-0000-0000-0000-000000000004', true
)$$, '55P03', null, 'Manager reset cannot overlap an employee password change');

select pg_temp.set_user('04', '14');
set local role authenticated;
select is((select count(*) from scr02_auth_context()), 0::bigint, 'In-flight credentials leave the account blocked');
reset role;

select lives_ok($$select public.scr02_finish_credential_change(
  '00000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000004',
  current_setting('scr02.test_operation')::uuid, false, false
)$$, 'A rejected password change releases its operation');
set local role authenticated;
select ok((select must_change_password and not can_issue and not can_redeem from scr02_auth_context()),
  'After a rejected change the employee still needs to change the temporary password');
reset role;

select pg_temp.set_user('01', '11');
delete from auth.sessions where id='00000000-0000-0000-0000-000000000011';
set local role authenticated;
select is((select count(*) from invoices), 0::bigint, 'Revoked manager session denied by RLS');
reset role;

select * from finish();
rollback;
