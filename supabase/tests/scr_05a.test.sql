begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

create function pg_temp.id(n integer) returns uuid language sql immutable
as $$ select ('05a00000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
insert into auth.users (id, email) values (pg_temp.id(1), 'scr05a-manager@example.invalid');
insert into auth.sessions (id, user_id, created_at) values (pg_temp.id(2), pg_temp.id(1), now());
insert into profiles (id, username, login_email, role) values
  (pg_temp.id(1), 'scr05a-manager', 'scr05a-manager@example.invalid', 'manager');

insert into campaigns (id, name, starts_at, ends_at)
values (pg_temp.id(3), 'Renewal examples', now() - interval '1 hour', now() + interval '1 hour');
create function pg_temp.issue(receipt text, amount integer default 5000)
returns jsonb language sql as $$
  select scr05_issue(pg_temp.id(1), pg_temp.id(2), receipt, amount, repeat('a', 64), false)
$$;
create function pg_temp.patch(rules jsonb)
returns jsonb language sql as $$
  select scr05a_settings(pg_temp.id(1), pg_temp.id(2), pg_temp.id(3), rules,
    (scr05a_settings(pg_temp.id(1), pg_temp.id(2), pg_temp.id(3))->>'policyId')::bigint)
$$;
create function pg_temp.stock(p_tier text default 'standard')
returns jsonb language sql as $$
  select to_jsonb(s) from scr05a_inventory(pg_temp.id(1), pg_temp.id(2), pg_temp.id(3)) s where s.tier = p_tier
$$;

select lives_ok($$select scr03_publish_version(pg_temp.id(1), pg_temp.id(2), pg_temp.id(3), null, null, null,
  '[{"tier":"standard","name":"Ten percent","kind":"percentage_discount","discount_basis_points":1000,"quantity":4},
    {"tier":"standard","name":"Twenty percent","kind":"percentage_discount","discount_basis_points":2000,"quantity":4},
    {"tier":"standard","name":"Three dinar voucher","kind":"voucher","value_fils":3000,"quantity":2},
    {"tier":"premium","name":"Premium voucher","kind":"voucher","value_fils":5000,"quantity":1}]',
  '{"renewal_enabled":true,"renewal_limit":0}')$$, 'Publish a 4/4/2 cycle with explicit zero renewal limit');

create temporary table issued_cards (n integer primary key, result jsonb not null);
insert into issued_cards select n, pg_temp.issue('V1-' || n) from generate_series(1, 10) n;
select is((select count(*) from issued_cards where result->>'status' = 'issued'), 10::bigint, 'Ten ordinary coupons are granted');
select is(pg_temp.issue('BLOCKED-ZERO')->>'status', 'stock_exhausted', 'Zero prevents renewal even with the switch on');
select is(pg_temp.issue('BLOCKED-ZERO')->>'status', 'stock_exhausted', 'Repeating a blocked receipt does not create a claim');
select is((select count(*) from invoices where receipt_key = 'BLOCKED-ZERO'), 0::bigint, 'No invoice or entitlement reserved when stopped');
select is((pg_temp.stock('premium')->>'remaining')::bigint, 1::bigint, 'Silver exhaustion cannot draw from gold');

select is(pg_temp.patch('{"renewal_limit":1}')->>'renewalLimit', '1', 'Manager can raise the limit while active');
insert into issued_cards select n, pg_temp.issue('V1-' || n) from generate_series(11, 20) n;
select is((pg_temp.stock()->>'renewals_done')::bigint, 1::bigint, 'One whole cycle was permitted');
select is(pg_temp.issue('BLOCKED-ONE')->>'status', 'stock_exhausted', 'One renewal cannot start a second renewal');
select is((select count(*) from entitlement_incidents), 0::bigint, 'No incidents are created by stock exhaustion');
select is(pg_temp.patch('{"renewal_limit":3}')->>'renewalLimit', '3', 'The capped tier can resume with a higher limit');
insert into issued_cards select n, pg_temp.issue('V1-' || n) from generate_series(21, 23) n;
select ok(pg_temp.stock() @> '{"quantity":10,"issued":3,"remaining":7,"renewals_done":2,"renewal_limit":3,
  "renewals_remaining":1,"total_issued":23}', 'Report reconciles 23 issues, 7 available, 2 renewals and one left');
select is((select jsonb_agg(counts order by cycle_no) from (
  select cycle_no, jsonb_object_agg(name, n) as counts from (
    select s.cycle_no, d.name, count(*) n from prize_slots s
    join prize_definitions d on d.id = s.prize_definition_id
    join campaign_versions v on v.id = d.campaign_version_id
    where v.campaign_id = pg_temp.id(3) and d.tier = 'standard'
    group by s.cycle_no, d.name
  ) by_prize group by cycle_no
) by_cycle), '[{"Ten percent":4,"Twenty percent":4,"Three dinar voucher":2},
  {"Ten percent":4,"Twenty percent":4,"Three dinar voucher":2},
  {"Ten percent":4,"Twenty percent":4,"Three dinar voucher":2}]'::jsonb,
  'Original and two renewed cycles have the exact approved distribution');
select is((select jsonb_agg(counts order by cycle_no) from (
  select cycle_no, jsonb_object_agg(name, n) as counts from (
    select s.cycle_no, d.name, count(*) n from cards c
    join prize_slots s on s.id = c.prize_slot_id
    join prize_definitions d on d.id = c.prize_definition_id
    where c.campaign_id = pg_temp.id(3) and s.cycle_no < 2 group by s.cycle_no, d.name
  ) by_prize group by cycle_no
) by_cycle), '[{"Ten percent":4,"Twenty percent":4,"Three dinar voucher":2},
  {"Ten percent":4,"Twenty percent":4,"Three dinar voucher":2}]'::jsonb,
  'The first two full cycles actually awarded exactly 4/4/2');

select scr03_cancel(pg_temp.id(1), pg_temp.id(2), (select (result->>'card_id')::uuid from issued_cards where n = 1), 'Return an old-cycle slot');
select ok(pg_temp.stock() @> '{"issued":3,"remaining":7,"older_available":1,"total_issued":23}',
  'Returning an older slot affects availability but does not erase the issued card');
select is(pg_temp.issue('REUSED-OLD')->>'status', 'issued', 'A returned slot is drawn before making a new cycle');
select ok(pg_temp.stock() @> '{"issued":3,"remaining":7,"older_available":0,"total_issued":24,"renewals_done":2}',
  'Reissuing the returned older slot adds one lifetime issue only');

insert into issued_cards select n, pg_temp.issue('V1-' || n) from generate_series(24, 40) n;
select is(pg_temp.issue('BLOCKED-THREE')->>'status', 'stock_exhausted', 'Three renewals cannot start a fourth renewal');
select is((pg_temp.stock()->>'renewals_done')::bigint, 3::bigint, 'The third renewal consumed the final allowance');

select is(pg_temp.patch('{"renewal_limit":0}')->>'renewalLimit', '0', 'Reducing the ceiling succeeds prospectively');
select is((pg_temp.stock()->>'renewals_done')::bigint, 3::bigint, 'Changing the ceiling never resets the counter');
select is((pg_temp.stock()->>'renewals_remaining')::bigint, 0::bigint, 'Remaining renewals cannot become negative');
select is(pg_temp.patch('{"renewal_enabled":false,"renewal_limit":null}')->>'renewalEnabled', 'false',
  'An unlimited ceiling does not override the disabled switch');
select is(pg_temp.issue('GOLD-1', 10000)->>'status', 'issued', 'Gold issues from its own original cycle');
select is(pg_temp.issue('GOLD-2', 10000)->>'status', 'stock_exhausted', 'Gold stops independently while renewal is disabled');
select is(pg_temp.patch('{"renewal_enabled":true,"standard_minimum_fils":6000,"scratch_valid_for_seconds":120}')->>'renewalEnabled',
  'true', 'Manager can edit renewal, eligibility and scratch duration together');
select is(pg_temp.issue('NEW-MINIMUM', 5000)->>'status', 'ineligible', 'New eligibility is prospective');
select is((select scratch_expires_at - issued_at from cards where id =
  (select (result->>'card_id')::uuid from issued_cards where n = 2)), interval '1 day', 'Existing cards keep their deadline');
select is(pg_temp.issue('V1-2', 5000), (select result from issued_cards where n = 2),
  'Staff recovers an existing card even after the minimum changes');
insert into issued_cards select n + 100, pg_temp.issue('GOLD-' || n, 10000) from generate_series(2, 6) n;
select ok(pg_temp.stock('premium') @> '{"quantity":1,"renewals_done":5,"renewal_limit":null,"renewals_remaining":null}',
  'An unlimited Gold tier can renew past three without changing Silver');
select is((pg_temp.stock()->>'renewals_done')::bigint, 3::bigint, 'Gold renewal leaves Silver unchanged');
select is((select scratch_expires_at - issued_at from cards where id =
  (select (result->>'card_id')::uuid from issued_cards where n = 106)), interval '120 seconds', 'New cards take the new duration');

select scr03_pause_campaign(pg_temp.id(1), pg_temp.id(2), pg_temp.id(3), true, 'Check pause');
select is(pg_temp.issue('PAUSED', 10000)->>'status', 'campaign_unavailable', 'Stock does not renew while paused');
select is((pg_temp.stock('premium')->>'renewals_done')::bigint, 5::bigint, 'Paused attempts do not advance the cycle');
select scr03_pause_campaign(pg_temp.id(1), pg_temp.id(2), pg_temp.id(3), false, 'Check resume');
select is(pg_temp.issue('RESUMED', 10000)->>'status', 'issued', 'Resuming permits future renewal in the same schedule');
select ok(exists (select from private.scr05a_tier_history where tier = 'premium' and state = 'paused')
  and exists (select from private.scr05a_tier_history where tier = 'premium' and state = 'renewable')
  and exists (select from private.scr05a_policy where standard_minimum_fils = 6000 and actor_id = pg_temp.id(1)),
  'Availability and effective eligibility history is persisted');

update campaigns set ends_at = clock_timestamp() where id = pg_temp.id(3);
select is(pg_temp.issue('ENDED', 10000)->>'status', 'campaign_unavailable', 'No renewal after the schedule ends');
select throws_ok($$select pg_temp.patch('{"renewal_limit":30}')$$, '55000', null, 'An ended campaign cannot be edited');
select scr04_cancel_campaign(pg_temp.id(1), pg_temp.id(2), pg_temp.id(3), 'Check cancellation');
select is(pg_temp.issue('CANCELLED', 10000)->>'status', 'campaign_unavailable', 'No renewal after cancellation');
select is((pg_temp.stock('premium')->>'renewals_done')::bigint, 6::bigint, 'Neither shutdown advances the cycle');

select throws_ok($$select scr03_publish_version(pg_temp.id(1), pg_temp.id(2), pg_temp.id(3), null, null, null,
  '[{"tier":"standard","name":"Unsupported batch","kind":"free_item","quantity":1}]')$$, '55000', null, 'Manual batches are retired');
select throws_ok($$select scr03_publish_version(pg_temp.id(1), pg_temp.id(2), null, 'Unsupported reserve', null, null,
  '[{"tier":"standard","name":"Reserve","kind":"free_item","quantity":1,"reserve_quantity":1}]')$$,
  '22023', null, 'New reserves are forbidden');
select ok(not has_function_privilege('authenticated','public.scr05a_inventory(uuid,uuid,uuid)', 'execute')
  and not has_function_privilege('anon','public.scr05a_settings(uuid,uuid,uuid,jsonb,bigint)', 'execute')
  and not has_table_privilege('service_role','private.scr05a_policy','select'),
  'Settings and inventory are available only through guarded server entry points');

select * from finish();
rollback;
