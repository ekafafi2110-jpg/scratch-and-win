begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users (id, email) values
  ('03000000-0000-0000-0000-000000000001', 'scr03-manager@example.invalid'),
  ('03000000-0000-0000-0000-000000000002', 'scr03-issuer@example.invalid'),
  ('03000000-0000-0000-0000-000000000003', 'scr03-redeemer@example.invalid'),
  ('03000000-0000-0000-0000-000000000004', 'scr03-locked@example.invalid');
insert into auth.sessions (id, user_id, created_at)
select (left(id::text, 35) || (right(id::text, 1)::int + 4))::uuid, id, now()
from auth.users where email like 'scr03-%';
insert into profiles (id, username, login_email, role, must_change_password)
select id, split_part(email, '@', 1), email,
  case when email like 'scr03-manager@%' then 'manager' else 'employee' end,
  email like 'scr03-locked@%'
from auth.users where email like 'scr03-%';
insert into staff_permissions (profile_id, can_issue, can_redeem)
select id, username <> 'scr03-redeemer', username <> 'scr03-issuer'
from profiles where role = 'employee' and username like 'scr03-%';

create function pg_temp.id(n integer) returns uuid language sql immutable
as $$ select ('03000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.browser(marker text) returns text language sql immutable
as $$ select repeat(marker, 64) $$;
create function pg_temp.issue(receipt text, amount integer, campaign uuid default pg_temp.id(10),
  browser text default pg_temp.browser('a'), actor integer default 2)
returns jsonb language sql as $$
  select scr03_issue(pg_temp.id(actor), pg_temp.id(actor + 4), campaign, receipt, amount, browser)
$$;
create function pg_temp.customer(token text, progress integer, browser text default pg_temp.browser('b'),
  signed_in boolean default false)
returns jsonb language sql as $$ select scr03_customer(token, browser, signed_in, progress) $$;
create function pg_temp.redeem(token text, receipt text, eligible integer, purchase integer,
  confirm boolean default true, actor integer default 3)
returns jsonb language sql as $$
  select scr03_redeem(pg_temp.id(actor), pg_temp.id(actor + 4), token, confirm, receipt, eligible, purchase)
$$;

insert into campaigns (id, name, starts_at, ends_at, issuance_paused) values
  (pg_temp.id(10), 'SCR-03 tests', now() - interval '1 hour', now() + interval '1 day', false),
  (pg_temp.id(20), 'Independent campaign', now() - interval '1 hour', now() + interval '1 hour', true),
  (pg_temp.id(30), 'Future campaign', now() + interval '1 hour', null, true),
  (pg_temp.id(40), 'Closed campaign', now() - interval '2 hours', now() - interval '1 hour', false);

select lives_ok($$select scr03_publish_version(pg_temp.id(1), pg_temp.id(5), pg_temp.id(10), null, null, null,
  '[{"tier":"standard","kind":"voucher","name":"Voucher","value_fils":1000,"quantity":2,"reserve_quantity":1},
    {"tier":"premium","kind":"percentage_discount","name":"50 percent","discount_basis_points":5000,"quantity":1}]'::jsonb)$$,
  'Manager publishes rules and funded inventory together');
select is((select count(*) from prize_slots s join prize_definitions d on d.id = s.prize_definition_id
  join campaign_versions v on v.id = d.campaign_version_id where v.campaign_id = pg_temp.id(10)), 4::bigint, 'Published quantities create one slot per funded prize');
select throws_ok($$select scr03_publish_version(pg_temp.id(2), pg_temp.id(6), pg_temp.id(10), null, null, null, '[]')$$,
  '42501', null, 'Issue permission cannot publish a campaign');
select throws_ok($$select scr03_publish_version(pg_temp.id(1), pg_temp.id(5), pg_temp.id(10), null, null, null,
  '[{"tier":"standard","kind":"free_item","name":"Valid","quantity":2},
    {"tier":"standard","kind":"free_item","name":"Invalid quantity","quantity":0}]')$$,
  '22023', null, 'Publishing an invalid funded definition fails as a unit');
select is((select count(*) from campaign_versions where campaign_id = pg_temp.id(10)), 1::bigint,
  'Failed publication leaves no partially funded version');

insert into campaign_versions (id, campaign_id, version, scratch_valid_for_seconds)
values (pg_temp.id(21), pg_temp.id(20), 1, 86400),
       (pg_temp.id(31), pg_temp.id(30), 1, 86400),
       (pg_temp.id(41), pg_temp.id(40), 1, 86400);
insert into prize_definitions (id, campaign_version_id, tier, kind, name, cost_fils)
values (pg_temp.id(22), pg_temp.id(21), 'standard', 'free_item', 'Gift', 235);
insert into prize_slots (prize_definition_id, ordinal) values (pg_temp.id(22), 1), (pg_temp.id(22), 2);

select is(pg_temp.issue('too-small', 4999)->>'status', 'ineligible', '4.999 JOD does not earn a card');
select is((select count(*) from invoices where receipt_key = 'TOO-SMALL'), 0::bigint, 'No entitlement is recorded below minimum');
update campaigns set issuance_paused = true where id = pg_temp.id(10);
update campaigns set issuance_paused = false where id = pg_temp.id(30);
select is(pg_temp.issue('future', 5000, pg_temp.id(30))->>'status', 'campaign_unavailable', 'Future campaign cannot issue');
update campaigns set issuance_paused = true where id = pg_temp.id(30);
update campaigns set issuance_paused = false where id = pg_temp.id(10);
select is(pg_temp.issue('closed', 5000, pg_temp.id(40))->>'status', 'campaign_unavailable', 'Ended campaign cannot issue');
select throws_ok($$select pg_temp.issue('no-issue', 5000, actor => 3)$$, '42501', null, 'Redemption-only staff cannot issue');
select throws_ok($$select pg_temp.issue('locked', 5000, actor => 4)$$, '42501', null, 'Temporary credentials cannot issue');
select throws_ok($$select scr03_issue(pg_temp.id(2), pg_temp.id(7), pg_temp.id(10), 'invalid-session', 5000, pg_temp.browser('a'))$$,
  '42501', null, 'A session belonging to another actor cannot issue');

create temporary table outcomes (name text primary key, data jsonb not null);
insert into outcomes values ('standard', pg_temp.issue(E'\t pos-a \n', 5000)),
  ('second', pg_temp.issue('POS-B', 9999)), ('premium', pg_temp.issue('POS-C', 10000));
select is((select data->>'status' from outcomes where name = 'standard'), 'issued', '5.000 JOD issues a funded card');
select is((select array_agg(d.tier order by i.net_amount_fils)
  from invoices i join cards c on c.invoice_id = i.id join prize_definitions d on d.id = c.prize_definition_id
  where i.campaign_id = pg_temp.id(10)),
  array['standard', 'standard', 'premium'], '5.000 and 9.999 are silver and 10.000 is gold');
select ok((select data->>'open_token' ~ '^[a-f0-9]{64}$'
  and not data ?| array['tier','prize','prize_id','redeem_token'] from outcomes where name = 'standard'),
  'Issuer receives a high-entropy open token without prize data');
select is(pg_temp.issue('PoS-A', 5000), (select data from outcomes where name = 'standard'), 'Normalized retry returns the same QR token');
select is(pg_temp.issue('POS-A', 5001)->>'status', 'duplicate_invoice', 'Retry with modified amount cannot create a card');
select is(pg_temp.issue('POS-A', 5000, pg_temp.id(20))->>'status', 'duplicate_invoice', 'Invoice normalization works across campaigns');
select is(pg_temp.issue('POS-A', 5000, browser => pg_temp.browser('c'))->>'status', 'duplicate_invoice',
  'Another browser cannot recover the QR from a receipt number');

insert into outcomes values ('incident', pg_temp.issue('pos-d', 5000));
select is((select data->>'status' from outcomes where name = 'incident'), 'stock_exhausted', 'Reserve stays sealed and exhaustion records an entitlement');
select is(pg_temp.issue('POS-D', 5000), (select data from outcomes where name = 'incident'), 'Exhausted retry returns the original incident');
select is((select count(*) from entitlement_incidents e join invoices i on i.id = e.invoice_id
  where i.campaign_id = pg_temp.id(10)), 1::bigint, 'One pending incident is stored per invoice');
select is((select count(*) from alerts where tier = 'standard' and kind in ('stock_warning','stock_critical','stock_exhausted')
  and campaign_version_id = (select id from campaign_versions where campaign_id = pg_temp.id(10))
  and resolved_at is null), 3::bigint, 'Stock crossings and exhaustion each raise a single alert');
select is(scr03_release_reserve(pg_temp.id(1), pg_temp.id(5),
  (select id from campaign_versions where campaign_id = pg_temp.id(10)), 'standard', 'Approved reserve')->>'released',
  '1', 'Manager explicitly releases prefunded reserve');
select is(scr03_settle_incident(pg_temp.id(1), pg_temp.id(5),
  (select (data->>'incident_id')::uuid from outcomes where name = 'incident'))->>'status',
  'issued', 'Manager settles the original invoice with an approved prize of the same tier');
select ok((select resolved_at is not null and resolved_by = pg_temp.id(1) from entitlement_incidents
  where id = (select (data->>'incident_id')::uuid from outcomes where name = 'incident')),
  'Settlement closes the incident in the same transaction');
select is(pg_temp.issue('POS-D', 5000)->>'status', 'issued', 'The original issuer can reprint the settled card');

select is(pg_temp.customer((select data->>'open_token' from outcomes where name = 'standard'), 6000,
  pg_temp.browser('a'))->>'status', 'issuer_browser', 'Logged-out issuing browser is blocked from revealing');
select is(pg_temp.customer((select data->>'open_token' from outcomes where name = 'standard'), 6000,
  pg_temp.browser('b'), true)->>'status', 'staff_session', 'A signed-in staff account cannot reveal on a different browser');
select ok((select (result->>'status') = 'issued' and not result ?| array['prize','redeem_token']
  from (select pg_temp.customer((select data->>'open_token' from outcomes where name = 'standard'), 5999) result) s),
  '59.99 percent returns no prize');
insert into outcomes select 'revealed', pg_temp.customer(data->>'open_token', 6000) from outcomes where name = 'standard';
select is((select data->>'status' from outcomes where name = 'revealed'), 'revealed', '60.00 percent reveals the reserved prize');
select ok((select r.data->>'redeem_token' ~ '^[a-f0-9]{64}$' and r.data->>'redeem_token' <> i.data->>'open_token'
  from outcomes r, outcomes i where r.name = 'revealed' and i.name = 'standard'), 'Reveal exposes a distinct redemption token');
select is((select redeem_expires_at - revealed_at from cards
  where id = (select (data->>'card_id')::uuid from outcomes where name = 'standard')), interval '7 days',
  'Prize expires seven days after its first reveal');
select is(pg_temp.customer((select data->>'open_token' from outcomes where name = 'standard'), 6000),
  (select data from outcomes where name = 'revealed'), 'Reveal repeats the original result and token');
select is((select count(*) from audit_events where action = 'card.revealed'
  and details->>'card_id' = (select data->>'card_id' from outcomes where name = 'standard')), 1::bigint, 'One reveal event is appended');
select is(pg_temp.customer((select data->>'redeem_token' from outcomes where name = 'revealed'), 6000)->>'status',
  'not_found', 'Redemption token cannot open a card');
select is(pg_temp.redeem((select data->>'open_token' from outcomes where name = 'standard'), 'anything', 500, 500)->>'status',
  'not_found', 'Open token cannot redeem a card');
select throws_ok($$select pg_temp.redeem((select data->>'redeem_token' from outcomes where name = 'revealed'),
 'no-redeem', 500, 500, actor => 2)$$, '42501', null, 'Issuing-only staff cannot redeem');
select is(pg_temp.redeem((select data->>'redeem_token' from outcomes where name = 'revealed'), null, 500, 500)->>'status',
  'receipt_required', 'Monetary confirmation requires a receipt');
select is(pg_temp.redeem((select data->>'redeem_token' from outcomes where name = 'revealed'),
  'needs-purchase-net', null, null)->>'status', 'purchase_required', 'Monetary confirmation needs net purchase data');
select is(pg_temp.redeem((select data->>'redeem_token' from outcomes where name = 'revealed'),
  null, null, null, false)->>'status', 'redeemable', 'Scanning an eligible voucher validates the token without invoice or amounts');
select is(pg_temp.redeem((select data->>'redeem_token' from outcomes where name = 'revealed'), 'POS-A', 500, 500)->>'status',
  'receipt_conflict', 'A voucher cannot be used on its original invoice');

select is(pg_temp.redeem((select data->>'redeem_token' from outcomes where name = 'revealed'), 'purchase-1', 500, 5700, false)->>'applied_amount_fils',
  '500', 'Voucher quote is capped at net eligible purchase amount');
select is((select count(*) from redemptions
  where card_id = (select (data->>'card_id')::uuid from outcomes where name = 'standard')), 0::bigint, 'Quote does not consume a prize');
insert into outcomes select 'redeemed', pg_temp.redeem(data->>'redeem_token', 'purchase-1', 500, 5700)
from outcomes where name = 'revealed';
select is((select data->>'net_paid_fils' from outcomes where name = 'redeemed'), '5200', 'Record net paid after discount in fils');
select ok((select r.receipt_key = 'PURCHASE-1' and r.redeemed_by = pg_temp.id(3) and r.redeemed_at >= c.revealed_at
  and r.redeemed_at <= clock_timestamp() and c.status = 'redeemed'
  from redemptions r join cards c on c.id = r.card_id
  where r.id = (select (data->>'redemption_id')::uuid from outcomes where name = 'redeemed')),
  'Confirmation records the invoice, authenticated staff ID and database time with card state');
select is((select count(*) from audit_events a join redemptions r on a.details->>'redemption_id' = r.id::text
  where a.action = 'card.redeemed' and r.receipt_key = 'PURCHASE-1' and a.actor_id = r.redeemed_by
    and a.created_at = r.redeemed_at), 1::bigint, 'Redemption audit uses the same transaction timestamp and staff identity');
select is(pg_temp.redeem((select data->>'redeem_token' from outcomes where name = 'revealed'), 'Purchase-1', 500, 5700),
  (select data from outcomes where name = 'redeemed'), 'Identical redemption retry returns the recorded accounting result');
select is(pg_temp.redeem((select data->>'redeem_token' from outcomes where name = 'revealed'), 'purchase-2', 500, 500)->>'status',
  'already_redeemed', 'Remaining voucher value cannot be redeemed on another receipt');
update campaigns set issuance_paused = true where id = pg_temp.id(10);
update campaigns set issuance_paused = false where id = pg_temp.id(20);
select is(pg_temp.issue('PURCHASE-1', 5700, pg_temp.id(20))->>'status', 'receipt_conflict', 'New entitlement cannot use the pre-discount amount');
select is(pg_temp.issue('PURCHASE-1', 5200, pg_temp.id(20))->>'status', 'issued', 'A qualifying receipt earns a card on actual net paid');
update campaigns set issuance_paused = true where id = pg_temp.id(20);
update campaigns set issuance_paused = false where id = pg_temp.id(10);

insert into outcomes select 'premium-reveal', pg_temp.customer(data->>'open_token', 10000)
from outcomes where name = 'premium';
select is((select count(*) from alerts where kind = 'repeated_reveal'
  and campaign_version_id = (select id from campaign_versions where campaign_id = pg_temp.id(10))), 1::bigint,
  'Multiple distinct reveals from a pseudonymous browser trigger an alert');
select is(pg_temp.redeem((select data->>'redeem_token' from outcomes where name = 'premium-reveal'), 'round-half', 1, 1)->>'applied_amount_fils',
  '1', 'Half a fils rounds to the nearest whole fils, upwards at the tie');
select throws_ok($$select scr03_cancel(pg_temp.id(1), pg_temp.id(5),
  (select (data->>'card_id')::uuid from outcomes where name = 'standard'), 'Void')$$,
  '55000', null, 'Manager cannot cancel a revealed or redeemed card');
select is(scr03_cancel(pg_temp.id(1), pg_temp.id(5),
  (select (data->>'card_id')::uuid from outcomes where name = 'second'), 'Voided invoice')->>'status',
  'cancelled', 'Manager can cancel an unrevealed card with a reason');
select is(pg_temp.customer((select data->>'open_token' from outcomes where name = 'second'), 6000)->>'status',
  'cancelled', 'A cancelled card cannot reveal');
select is((select count(*) from audit_events where action = 'card.cancelled' and details->>'reason' = 'Voided invoice'),
  1::bigint, 'Cancellation reason is audited');
select is(pg_temp.issue('after-cancel', 5000)->>'status', 'issued', 'An eligible unrevealed cancellation restores the funded slot');

select ok(not has_function_privilege('anon', 'public.scr03_customer(text,text,boolean,integer)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.scr03_customer(text,text,boolean,integer)', 'EXECUTE')
  and has_function_privilege('service_role', 'public.scr03_customer(text,text,boolean,integer)', 'EXECUTE'),
  'Browser roles cannot bypass the server-side browser and staff guards');
select ok(not has_schema_privilege('service_role', 'private', 'USAGE'), 'Server role has narrow RPC entry points');

update campaigns set issuance_paused = true where id = pg_temp.id(10);

-- Verify the real percentage boundaries and stock recovery for a ten-slot funded pool.
insert into campaigns (id, name, starts_at) values (pg_temp.id(60), 'Stock threshold tests', now() - interval '1 hour');
select lives_ok($$select scr03_publish_version(pg_temp.id(1), pg_temp.id(5), pg_temp.id(60), null, null, null,
  '[{"tier":"standard","kind":"percentage_discount","name":"49.99 percent","discount_basis_points":4999,"quantity":10},
    {"tier":"premium","kind":"percentage_discount","name":"100 percent","discount_basis_points":10000,"quantity":1}]')$$,
  'Manager funds a percentage discount at each rounding boundary');
do $$begin
  for index in 1..7 loop perform pg_temp.issue('threshold-' || index, 5000, pg_temp.id(60)); end loop;
end$$;
select is((select count(*) from alerts a join campaign_versions v on v.id = a.campaign_version_id
  where v.campaign_id = pg_temp.id(60) and a.tier = 'standard'), 0::bigint, 'No low-stock alert at 30 percent');
insert into outcomes values ('below-half', pg_temp.issue('threshold-8', 5000, pg_temp.id(60)));
select is((select array_agg(a.kind order by a.kind) from alerts a join campaign_versions v on v.id = a.campaign_version_id
  where v.campaign_id = pg_temp.id(60) and a.tier = 'standard' and a.resolved_at is null),
  array['stock_warning'], 'Warning activates at exactly 20 percent');
insert into outcomes values ('threshold-9', pg_temp.issue('threshold-9', 5000, pg_temp.id(60)));
select is((select array_agg(a.kind order by a.kind) from alerts a join campaign_versions v on v.id = a.campaign_version_id
  where v.campaign_id = pg_temp.id(60) and a.tier = 'standard' and a.resolved_at is null),
  array['stock_critical','stock_warning'], 'Critical activates at exactly 10 percent');
select is(scr03_cancel(pg_temp.id(1), pg_temp.id(5),
  (select (data->>'card_id')::uuid from outcomes where name = 'threshold-9'), 'Return slot')->>'status',
  'cancelled', 'An unrevealed slot can be returned under its published rules');
select is((select count(*) from alerts a join campaign_versions v on v.id = a.campaign_version_id
  where v.campaign_id = pg_temp.id(60) and a.kind = 'stock_critical' and a.resolved_at is not null),
  1::bigint, 'Returning stock above the critical threshold resolves the alert');
select is((select i.available from campaign_versions v
  cross join lateral scr03_inventory(pg_temp.id(1), pg_temp.id(5), v.id) i
  where v.campaign_id = pg_temp.id(60) and i.tier = 'standard'), 2::bigint, 'Manager inventory reconciles the funded stock');
insert into outcomes select 'round-down', pg_temp.customer(data->>'open_token', 6000) from outcomes where name = 'below-half';
select is(pg_temp.redeem((select data->>'redeem_token' from outcomes where name = 'round-down'),
  'round-down', 1, 1)->>'applied_amount_fils', '0', 'Below half a fils rounds down');
insert into outcomes values ('max-fils', pg_temp.issue('max-fils', 2147483647, pg_temp.id(60)));
insert into outcomes select 'max-reveal', pg_temp.customer(data->>'open_token', 6000) from outcomes where name = 'max-fils';
select is(pg_temp.redeem((select data->>'redeem_token' from outcomes where name = 'max-reveal'),
  'max-checkout', 2147483647, 2147483647)->>'applied_amount_fils', '2147483647',
  'Calculating a full discount at the supported invoice maximum cannot overflow');

update campaigns set issuance_paused = true where id = pg_temp.id(60);
update campaigns set issuance_paused = false where id = pg_temp.id(20);
select lives_ok($$select scr03_pause_campaign(pg_temp.id(1), pg_temp.id(5), pg_temp.id(20), true, 'Stop advertising')$$,
  'Manager may stop further issuance');
select is(pg_temp.issue('paused', 5000, pg_temp.id(20))->>'status', 'campaign_unavailable', 'Paused campaign cannot issue');
insert into outcomes values ('free', pg_temp.issue('purchase-1', 5200, pg_temp.id(20)));
insert into outcomes select 'free-reveal', pg_temp.customer(data->>'open_token', 6000) from outcomes where name = 'free';
select is(pg_temp.redeem((select data->>'redeem_token' from outcomes where name = 'free-reveal'),
  null, null, null)->>'status', 'receipt_required', 'Free-item confirmation also requires a receipt');
select is((select status from cards where id = (select (data->>'card_id')::uuid from outcomes where name = 'free')),
  'revealed', 'Refusing a missing receipt does not consume the free item');
select is(pg_temp.redeem((select data->>'redeem_token' from outcomes where name = 'free-reveal'),
  'delivery-receipt', null, null)->>'status', 'redeemed', 'Free item requires a delivery receipt without a paid purchase');
select lives_ok($$select scr03_pause_campaign(pg_temp.id(1), pg_temp.id(5), pg_temp.id(20), false, 'Resume advertising')$$,
  'Manager may resume a campaign within its schedule');

select is(pg_temp.customer(pg_temp.browser('f'), null, pg_temp.browser('f'))->>'status', 'not_found', 'Unknown token reveals no data');
do $$begin
  for index in 2..30 loop perform pg_temp.customer(pg_temp.browser('f'), null, pg_temp.browser('f')); end loop;
end$$;
select is(pg_temp.customer(pg_temp.browser('f'), null, pg_temp.browser('f'))->>'status', 'rate_limited',
  'Repeated token requests from a browser are throttled');
select ok(exists (select 1 from cron.job
  where jobname = 'scr03-expire-cards' and active and schedule = '* * * * *'),
  'Expiry is scheduled once per minute in the local database');

-- The manager can record a verified outage entitlement after the campaign has ended.
insert into campaigns (id, name, starts_at, ends_at)
values (pg_temp.id(70), 'Prior outage', now() - interval '2 days', now() - interval '1 day');
insert into campaign_versions (id, campaign_id, version, scratch_valid_for_seconds, created_at)
values (pg_temp.id(71), pg_temp.id(70), 1, 86400, now() - interval '3 days');
insert into prize_definitions (id, campaign_version_id, tier, kind, name)
values (pg_temp.id(72), pg_temp.id(71), 'standard', 'free_item', 'Prior award');
insert into prize_slots (prize_definition_id, ordinal) values (pg_temp.id(72), 1);
select throws_ok($$select scr03_issue(pg_temp.id(2), pg_temp.id(6), pg_temp.id(70), 'not-manager', 5000,
  pg_temp.browser('a'), now() - interval '36 hours')$$, '42501', null, 'Only a manager may record an outage claim');
select is(scr03_issue(pg_temp.id(1), pg_temp.id(5), pg_temp.id(70), 'outage-outside', 5000,
  pg_temp.browser('a'), now() - interval '12 hours')->>'status', 'campaign_unavailable',
  'Outage claims outside the original campaign schedule are rejected');
insert into outcomes values ('outage', scr03_issue(pg_temp.id(1), pg_temp.id(5), pg_temp.id(70), 'outage', 5000,
  pg_temp.browser('a'), now() - interval '36 hours'));
select is((select data->>'status' from outcomes where name = 'outage'), 'service_unavailable',
  'Verified outage claim is recorded even after the campaign ended');
select is(scr03_settle_incident(pg_temp.id(1), pg_temp.id(5),
  (select (data->>'incident_id')::uuid from outcomes where name = 'outage'))->>'status',
  'issued', 'Manager can settle an earlier outage from the original funded tier');

-- Short scratch windows exercise the same elapsed-time logic used by the scheduled sweep.
select lives_ok($$select scr03_publish_version(pg_temp.id(1), pg_temp.id(5), pg_temp.id(20), null, null, null,
  '[{"tier":"standard","kind":"free_item","name":"Gift","quantity":1}]',
  '{"scratch_valid_for_seconds":1}')$$, 'Manager can publish a future-use scratch duration');
insert into outcomes values ('short', pg_temp.issue('short', 5000, pg_temp.id(20)));
select pg_sleep(1.05);
select is(pg_temp.customer((select data->>'open_token' from outcomes where name = 'short'), 6000)->>'status',
  'expired', 'Inline customer operation enforces scratch expiry before Cron');
select ok((select status = 'expired' and slot_released_at is not null from cards
  where id = (select (data->>'card_id')::uuid from outcomes where name = 'short')), 'Unrevealed expired slot returns once');
insert into outcomes values ('scheduled', pg_temp.issue('scheduled', 5000, pg_temp.id(20)));
select pg_sleep(1.05);
select cmp_ok(private.scr03_sweep(), '>=', 1, 'Scheduled worker expires due cards');
select is(private.scr03_sweep(), 0, 'Repeated sweep is idempotent');
select is(pg_temp.issue('after-expiry', 5000, pg_temp.id(20))->>'status', 'issued', 'Expired unclaimed slot can fund another card');

select pg_sleep(1.05);
select is(pg_temp.issue('inline-expiry', 5000, pg_temp.id(20))->>'status', 'issued',
  'Issuance can draw a due unrevealed slot without waiting for the worker');


-- Historical dates are inserted as fixtures, without changing the production clock or rules.
insert into invoices (id, campaign_id, receipt_number, net_amount_fils, recorded_by)
values (pg_temp.id(50), pg_temp.id(20), 'expired-reveal', 5000, pg_temp.id(2));
insert into cards (id, invoice_id, campaign_id, campaign_version_id, prize_definition_id, prize_slot_id, issued_by,
  issued_at, scratch_expires_at, status, revealed_at, redeem_expires_at)
select pg_temp.id(51), pg_temp.id(50), pg_temp.id(20), pg_temp.id(21), pg_temp.id(22), id, pg_temp.id(2),
  now() - interval '9 days', now() - interval '8 days', 'revealed',
  now() - interval '8 days 12 hours', now() - interval '1 day 12 hours'
from prize_slots s where s.prize_definition_id = pg_temp.id(22)
  and not exists (select 1 from cards c where c.prize_slot_id = s.id and c.slot_released_at is null)
limit 1;
insert into private.scr03_issuance_context (invoice_id, version_id, issuer_browser, open_hash, redeem_hash)
values (pg_temp.id(50), pg_temp.id(21), extensions.digest(pg_temp.browser('a'), 'sha256'),
  extensions.digest(pg_temp.browser('d'), 'sha256'), extensions.digest(pg_temp.browser('e'), 'sha256'));
select is(pg_temp.redeem(pg_temp.browser('e'), null, null, null, false)->>'status', 'expired',
  'A scan checks the current deadline even before the expiry worker runs');
select is((select status from cards where id = pg_temp.id(51)), 'revealed',
  'Scanning an expired QR does not change its stored state');
select throws_ok($$insert into redemptions (card_id, redeemed_by) values (pg_temp.id(51), pg_temp.id(3))$$,
  '23514', null, 'New redemption records require an invoice even without a monetary amount');
select is(pg_temp.redeem(pg_temp.browser('e'), 'expired-checkout', null, null)->>'status', 'expired',
  'Confirmation independently enforces the prize deadline');
select ok((select status = 'expired' and slot_released_at is null from cards where id = pg_temp.id(51)),
  'A revealed prize remains consumed in stock after expiration');

select * from finish();
rollback;
