begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

create function pg_temp.id(n integer) returns uuid language sql immutable
as $$ select ('05b00000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
insert into auth.users (id, email) values
  (pg_temp.id(1), '05b-manager@example.invalid'), (pg_temp.id(2), '05b-issuer@example.invalid'),
  (pg_temp.id(3), '05b-redeemer@example.invalid');
insert into auth.sessions (id,user_id,created_at) select pg_temp.id(n+10),pg_temp.id(n),now() from generate_series(1,3) n;
insert into profiles (id,username,login_email,role) values
  (pg_temp.id(1),'05b-manager','05b-manager@example.invalid','manager'),
  (pg_temp.id(2),'05b-issuer','05b-issuer@example.invalid','employee'),
  (pg_temp.id(3),'05b-redeemer','05b-redeemer@example.invalid','employee');
insert into staff_permissions (profile_id,can_issue,can_redeem) values
  (pg_temp.id(2),true,false), (pg_temp.id(3),false,true);

insert into campaigns (id,name,starts_at,ends_at)
values (pg_temp.id(4),'Original',now() - interval '7 days 1 hour',now() + interval '1 hour');
select scr03_publish_version(pg_temp.id(1),pg_temp.id(11),pg_temp.id(4),null,null,null,
  '[{"tier":"standard","name":"Ten percent","kind":"percentage_discount","discount_basis_points":1000,"quantity":4},
    {"tier":"standard","name":"Twenty percent","kind":"percentage_discount","discount_basis_points":2000,"quantity":4},
    {"tier":"standard","name":"Three dinar voucher","kind":"voucher","value_fils":3000,"quantity":2},
    {"tier":"premium","name":"Gold","kind":"free_item","quantity":1}]',
  '{"renewal_enabled":false,"release_unrevealed_stock":false}');
create temporary table times (key text primary key, t timestamptz not null default clock_timestamp());
create temporary table results (key text primary key, payload jsonb not null);
create function pg_temp.mark(label text) returns void language plpgsql as $$
begin
  perform pg_sleep(0.01);
  insert into times (key) values (label);
  perform pg_sleep(0.01);
end;
$$;
select pg_temp.mark('available');

create function pg_temp.previous(receipt text, when_key text default 'available', amount integer default 5000,
  actor integer default 2, browser text default repeat('b',64))
returns jsonb language sql as $$
  select scr05b_issue_previous(pg_temp.id(actor),pg_temp.id(actor+10),receipt,
    (select t at time zone 'Asia/Amman' from times where key=when_key),amount,browser)
$$;
create function pg_temp.ordinary(receipt text, amount integer default 5000)
returns jsonb language sql as $$
  select scr05_issue(pg_temp.id(1),pg_temp.id(11),receipt,amount,repeat('a',64),false)
$$;
create function pg_temp.inventory()
returns jsonb language sql as $$
  select to_jsonb(s) from scr05a_inventory(pg_temp.id(1),pg_temp.id(11),pg_temp.id(4)) s where s.tier='standard'
$$;

insert into times (key,t) values ('future',clock_timestamp() + interval '1 hour'),
  ('too_old',clock_timestamp() - interval '168 hours 1 second'),
  ('in_window_unobserved',clock_timestamp() - interval '167 hours 59 minutes');
select is(pg_temp.previous('future','future')->>'status','purchase_in_future','Future purchases are rejected');
select is(pg_temp.previous('old','too_old')->>'status','purchase_too_old','Older than 168 hours is rejected');
select is(pg_temp.previous('gap','in_window_unobserved')->>'status','history_unavailable',
  'Inside the seven-day window, a schedule predating the first reliable observation does not prove eligibility');
select is(pg_temp.previous('below','available',4999)->>'status','ineligible','The historical minimum is exact to the fils');
select throws_ok($$select pg_temp.previous('no-permission','available',5000,3)$$,'42501',null,'Redeem-only staff cannot issue');
select throws_ok($$select scr05b_set_exceptional(pg_temp.id(2),pg_temp.id(12),pg_temp.id(4),true)$$,
  '42501',null,'Issue-only staff cannot enable exceptional cards');
select ok(not has_function_privilege('authenticated','scr05b_issue_previous(uuid,uuid,text,timestamp without time zone,integer,text)','execute')
  and not has_function_privilege('anon','scr05b_set_exceptional(uuid,uuid,uuid,boolean)','execute'),
  'Public clients cannot bypass the staff routes');

insert into results select 'ordinary',pg_temp.ordinary('original-1');
insert into results (key,payload)
select 'ordinary-' || n, pg_temp.ordinary('original-' || n) from generate_series(2,9) n;
insert into results select 'gold',pg_temp.ordinary('gold-1',10000);
select pg_temp.mark('gold_stopped');
select scr03_pause_campaign(pg_temp.id(1),pg_temp.id(11),pg_temp.id(4),true,'Synthetic pause');
select pg_temp.mark('paused');
select scr03_pause_campaign(pg_temp.id(1),pg_temp.id(11),pg_temp.id(4),false,'Synthetic resume');
select scr05a_settings(pg_temp.id(1),pg_temp.id(11),pg_temp.id(4),'{"standard_minimum_fils":6000}',
  (scr05a_settings(pg_temp.id(1),pg_temp.id(11),pg_temp.id(4))->>'policyId')::bigint);
select pg_temp.mark('new_policy');
select is(pg_temp.previous('after-minimum','new_policy')->>'status','ineligible','New policy applies only after its effective time');

update campaigns set ends_at=clock_timestamp() where id=pg_temp.id(4);
select pg_temp.mark('ended');
select is(pg_temp.previous('past-end','ended')->>'status','history_unavailable','A purchase after campaign end is rejected');
insert into results select 'previous',pg_temp.previous('previous-after-end');
select is((select payload->>'status' from results where key='previous'),'issued','Issue-only staff draw the last ordinary slot after campaign end');
select ok(exists(select from cards c join invoices i on i.id=c.invoice_id where i.receipt_key='PREVIOUS-AFTER-END'
  and c.prize_slot_id is not null and c.issue_kind='previous' and c.issued_by=pg_temp.id(2)
  and i.purchased_at=(select t from times where key='available')),
  'Ordinary previous issuance saves source time, employee, and a normal slot');
select is(pg_temp.previous('exception-off')->>'status','exceptional_disabled','The per-campaign switch defaults off');
select is(pg_temp.previous('original-1')->>'status','duplicate_invoice','An ordinary invoice cannot gain a second card');
select scr05b_set_exceptional(pg_temp.id(1),pg_temp.id(11),pg_temp.id(4),true);
select is(pg_temp.previous('past-paused','paused')->>'status','history_unavailable','The switch cannot grant a claim for a paused purchase');
select is(pg_temp.previous('past-gold-stopped','gold_stopped',10000)->>'status','historical_stock_stopped',
  'The switch cannot grant a claim made after that tier had stopped');
select is(pg_temp.previous('past-gold-stopped','available',10000)->>'status','issued',
  'The same unclaimed receipt can be evaluated using proof from when Gold was available');
insert into results select 'exceptional',pg_temp.previous('exception-on','available',5000,1);
select is((select payload->>'status' from results where key='exceptional'),'issued','A manager can issue an exceptional card from a proven purchase');
select is(pg_temp.previous(' EXCEPTION-ON ','available',5000,1),
  (select payload from results where key='exceptional'),'Matching retry recovers the identical card');
select is(pg_temp.previous('exception-on','available',5001,1)->>'status','duplicate_invoice','Changing the amount cannot create a new claim');
select is(pg_temp.previous('exception-on','new_policy',5000,1)->>'status','duplicate_invoice','Changing the time cannot create a second claim');
select is(pg_temp.previous('exception-on','available',5000,2)->>'status','duplicate_invoice','A different issuer cannot recover the link');
select is(pg_temp.previous('exception-on','available',5000,1,repeat('c',64))->>'status',
  'duplicate_invoice','A different browser cannot recover the link');
select ok(pg_temp.inventory() @> '{"quantity":10,"issued":10,"remaining":0,"renewals_done":0,"total_issued":10,"state":"ended"}',
  'Exceptional issuance and ended-campaign recovery leave normal stock, counters, and schedule unchanged');
select ok(exists(select from audit_events where action='card.issued' and actor_id=pg_temp.id(1)
  and details @> '{"issue_kind":"exceptional","receipt_key":"EXCEPTION-ON","tier":"standard"}'
  and details ?& array['campaign_id','purchased_at','issued_at','prize_definition_id','policy_id']),
  'Manager audit contains the expected exceptional issue evidence');
select is((select jsonb_object_agg(name,units) from (
  select d.name,count(*) units from prize_definitions d join prize_slots s on s.prize_definition_id=d.id
  join campaign_versions v on v.id=d.campaign_version_id where v.campaign_id=pg_temp.id(4) and d.tier='standard'
    and s.cycle_no=0 and not s.is_reserve group by d.name) population),
  '{"Ten percent":4,"Twenty percent":4,"Three dinar voucher":2}'::jsonb,
  'The original per-unit selection population has the historical 4/4/2 weights');
select ok(exists(select from cards c join prize_definitions d on d.id=c.prize_definition_id
  where c.id=(select (payload->>'card_id')::uuid from results where key='exceptional') and c.prize_slot_id is null
    and d.tier='standard' and d.name in ('Ten percent','Twenty percent','Three dinar voucher')),
  'The exceptional award uses the historical tier with no ordinary slot');

select scr05b_set_exceptional(pg_temp.id(1),pg_temp.id(11),pg_temp.id(4),false);
select is(pg_temp.previous('later-request')->>'status','exceptional_disabled','Switching off prevents further exceptional issuance');
select is(pg_temp.previous('exception-on','available',5000,1),
  (select payload from results where key='exceptional'),'Switching off preserves issued rights and reprints');
select scr04_cancel_campaign(pg_temp.id(1),pg_temp.id(11),pg_temp.id(4),'Synthetic cancellation');
select is(pg_temp.previous('after-cancel','new_policy',6000)->>'status','exceptional_disabled',
  'Cancelled campaigns are not restarted and the disabled switch still applies to proven earlier purchases');
insert into results select 'revealed',scr05_customer(payload->>'open_token',repeat('e',64),false,6000)
  from results where key='exceptional';
select is((select payload->>'status' from results where key='revealed'),'revealed',
  'The customer can reveal an exceptional card using the existing API');
select is((select scr05_redeem(pg_temp.id(3),pg_temp.id(13),payload->>'redeem_token',true,'synthetic-checkout',5000,5000)->>'status'
  from results where key='revealed'),'redeemed','The existing redemption capability delivers the exceptional prize');
select is(pg_temp.ordinary('original-1'),(select payload from results where key='ordinary'),'05A ordinary reprint is preserved after campaign end');
select is((select count(*) from entitlement_incidents),0::bigint,'Blocked and exceptional requests create no entitlement incidents');

-- Exercise a genuinely synthetic window with proof just inside the seven-day cutoff.
-- Backdated observations below are fixture rows, never generated by the app.
insert into campaigns (id,name,starts_at,ends_at)
values (pg_temp.id(5),'Date boundary fixture',now() - interval '8 days', now() - interval '6 days');
insert into campaign_versions (id,campaign_id,version,scratch_valid_for_seconds,created_at)
values (pg_temp.id(6),pg_temp.id(5),1,3600,now() - interval '8 days');
insert into prize_definitions (id,campaign_version_id,tier,kind,name)
values (pg_temp.id(7),pg_temp.id(6),'standard','free_item','Historical sample');
insert into prize_slots (prize_definition_id,ordinal) values (pg_temp.id(7),1);
with policy as (
  insert into private.scr05a_policy (version_id,effective_at,standard_minimum_fils,premium_minimum_fils,
    scratch_seconds,warning_percent,critical_percent,renewal_enabled,renewal_limit)
  values (pg_temp.id(6),now() - interval '8 days',5000,10000,3600,20,10,false,0) returning id
)
insert into private.scr05a_tier_history (version_id,tier,policy_id,observed_at,state,cycle_no,starts_at,ends_at)
select pg_temp.id(6),t.tier,policy.id,now() - interval '8 days',t.state,0,c.starts_at,c.ends_at
from policy cross join (values ('standard','available'),('premium','stock_exhausted')) t(tier,state)
cross join campaigns c where c.id=pg_temp.id(5);
insert into times (key,t) values ('inside', clock_timestamp() - interval '167 hours 59 minutes');
select is(pg_temp.previous('just-inside','inside')->>'status','issued','An eligible receipt just inside seven days is accepted');

insert into campaigns (id,name,starts_at,ends_at)
values (pg_temp.id(8),'Renewal timeline fixture',clock_timestamp(),clock_timestamp() + interval '1 day');
select scr03_publish_version(pg_temp.id(1),pg_temp.id(11),pg_temp.id(8),null,null,null,
  '[{"tier":"standard","name":"Cycle sample","kind":"free_item","quantity":1}]',
  '{"renewal_enabled":true,"renewal_limit":1}');
select pg_temp.ordinary('cycle-original');
select pg_temp.mark('renewable');
select pg_temp.ordinary('cycle-renewed');
select pg_temp.mark('at_limit');
select scr05b_set_exceptional(pg_temp.id(1),pg_temp.id(11),pg_temp.id(8),true);
select is(pg_temp.previous('purchase-at-limit','at_limit')->>'status','historical_stock_stopped',
  'A purchase after the last allowed renewal is blocked using its actual audit time');
insert into results select 'renewable',pg_temp.previous('purchase-while-renewable','renewable');
select is((select payload->>'status' from results where key='renewable'),'issued',
  'A purchase while ordinary renewal was possible may use the authorised exceptional path');
select is((select count(*) from audit_events where action='stock.renewed' and details->>'campaign_id'=pg_temp.id(8)::text),
  1::bigint,'An exceptional issue does not renew stock');
select scr03_cancel(pg_temp.id(1),pg_temp.id(11),(select (payload->>'card_id')::uuid from results where key='renewable'),
  'Synthetic exceptional card cancellation');
select ok(exists(select from cards where id=(select (payload->>'card_id')::uuid from results where key='renewable')
  and status='cancelled' and slot_released_at is null),'Cancelling an exceptional card never creates a stock slot');

select * from finish();
rollback;
