begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

create function pg_temp.id(n integer) returns uuid language sql immutable
as $$ select ('06ca0000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
insert into auth.users (id,email) values
  (pg_temp.id(1),'short-manager@example.invalid'), (pg_temp.id(2),'short-issuer@example.invalid');
insert into auth.sessions (id,user_id,created_at)
  select pg_temp.id(n+10),pg_temp.id(n),now() from generate_series(1,2) n;
insert into profiles (id,username,login_email,role) values
  (pg_temp.id(1),'short-manager','short-manager@example.invalid','manager'),
  (pg_temp.id(2),'short-issuer','short-issuer@example.invalid','employee');
insert into staff_permissions (profile_id,can_issue,can_redeem) values (pg_temp.id(2),true,false);

insert into campaigns (id,name,starts_at,ends_at)
values (pg_temp.id(4),'Synthetic short cards',now() - interval '1 hour',now() + interval '1 hour');
select scr03_publish_version(pg_temp.id(1),pg_temp.id(11),pg_temp.id(4),null,null,null,
  '[{"tier":"standard","name":"Ten percent","kind":"percentage_discount","discount_basis_points":1000,"quantity":3}]');

create temporary table results (name text primary key, payload jsonb not null);
insert into results
select receipt, scr05_issue(pg_temp.id(1),pg_temp.id(11),receipt,5000,repeat('a',64),false)
from (values ('short-first'), ('short-expiring'), ('short-covered')) samples(receipt);

create function pg_temp.number(p_name text) returns text language sql
as $$ select upper(left(payload->>'card_id',8)) from results where name=p_name $$;
create function pg_temp.redeem(p_number text, p_confirm boolean default false, p_receipt text default null,
  p_eligible integer default null, p_purchase integer default null) returns jsonb language sql
as $$ select scr06_redeem_card_number(pg_temp.id(1),pg_temp.id(11),p_number,p_confirm,p_receipt,p_eligible,p_purchase) $$;

select ok(not has_function_privilege('anon','scr06_redeem_card_number(uuid,uuid,text,boolean,text,integer,integer)','execute')
  and not has_function_privilege('authenticated','scr06_redeem_card_number(uuid,uuid,text,boolean,text,integer,integer)','execute'),
  'Only the server role can execute the short lookup');
select throws_ok($$select scr06_redeem_card_number(pg_temp.id(2),pg_temp.id(12),pg_temp.number('short-first'),false,null,null,null)$$,
  '42501',null,'An issue-only employee cannot look up a short card number');
select is(pg_temp.redeem(pg_temp.number('short-covered'))->>'status','not_found','Unrevealed cards cannot be looked up for redemption');
select is(pg_temp.redeem((select number from (values ('FFFFFFFF'),('00000000'),('DECAFBAD'),('A1B2C3D4')) codes(number)
  where not exists(select from public.cards where upper(left(id::text,8))=codes.number) limit 1))->>'status',
  'card_number_not_found','A known absent number fails closed');

insert into results select 'visible',scr05_customer(payload->>'open_token',repeat('b',64),false,6000)
  from results where name='short-first';
insert into results select 'expires',scr05_customer(payload->>'open_token',repeat('b',64),false,6000)
  from results where name='short-expiring';
select is((select payload->>'card_number' from results where name='visible'),pg_temp.number('short-first'),
  'Customer sees the same public prefix as the ledger after reveal');

update public.cards set redeem_expires_at=revealed_at + interval '1 microsecond'
  where id=(select (payload->>'card_id')::uuid from results where name='short-expiring');
select is(pg_temp.redeem(pg_temp.number('short-expiring'))->>'status','expired','Short lookup uses the original expiry check');

select is(pg_temp.redeem('  ' || lower(pg_temp.number('short-first')) || ' ')->>'status','redeemable',
  'Mixed case and surrounding whitespace preserve a unique match');

-- Force a collision with a covered card; a lookup must consider inactive matches too.
update public.cards set id=(pg_temp.number('short-first') || '-1234-1234-1234-123456789abc')::uuid
  where id=(select (payload->>'card_id')::uuid from results where name='short-covered');
select is(pg_temp.redeem(pg_temp.number('short-first'))->>'status','ambiguous_card_number','A covered match still makes the short number ambiguous');
select is(pg_temp.redeem(pg_temp.number('short-first'),true,'collision-pos',5000,6000)->>'status',
  'ambiguous_card_number','Confirmation also refuses an ambiguous number');
select is((select count(*) from public.redemptions),0::bigint,'Refused short lookups do not redeem anything');
select is((select scr05_redeem(pg_temp.id(1),pg_temp.id(11),payload->>'redeem_token',false,null,null,null)->>'status' from results where name='visible'),
  'redeemable','Original QR still works despite a short-number collision');

update public.cards set id=(select (payload->>'card_id')::uuid from results where name='short-covered')
  where id=(pg_temp.number('short-first') || '-1234-1234-1234-123456789abc')::uuid;
insert into results values ('confirmed',pg_temp.redeem(pg_temp.number('short-first'),true,'test-pos',5000,6000));
select ok((select payload @> '{"status":"redeemed","applied_amount_fils":500,"net_paid_fils":5500}' from results where name='confirmed'),
  'Short redemption uses the same financial rules');
select is(pg_temp.redeem(pg_temp.number('short-first'))->>'status','already_redeemed','Short lookup will not redeem a used card again');
select is(pg_temp.redeem(pg_temp.number('short-first'),true,'test-pos',5000,6000),
  (select payload from results where name='confirmed'),'Identical confirmation retry is idempotent');
select is((select count(*) from public.redemptions),1::bigint,'Only one redemption is stored');

select * from finish();
rollback;
