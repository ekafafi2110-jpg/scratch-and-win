begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);

insert into campaigns (id, name, starts_at, ends_at)
values ('04000000-0000-0000-0000-000000000001', 'Limited', '2100-01-01 00:00Z', '2100-01-02 00:00Z');

select lives_ok($$insert into campaigns (id, name, starts_at)
  values ('04000000-0000-0000-0000-000000000002', 'Adjacent open period', '2100-01-02 00:00Z')$$,
  'Adjacent schedules can share their end and start boundary');
select throws_ok($$insert into campaigns (name, starts_at, ends_at)
  values ('Overlapping', '2100-01-01 23:59Z', '2100-01-02 00:01Z')$$,
  '23P01', null, 'An issuance window cannot straddle a shared boundary');
select throws_ok($$insert into campaigns (name, starts_at) values ('Later open period', '2110-01-01 00:00Z')$$,
  '23P01', null, 'An open issuance window reserves future dates indefinitely');

update campaigns set issuance_paused = true where id = '04000000-0000-0000-0000-000000000002';
select lives_ok($$insert into campaigns (name, starts_at) values ('Replacement', '2110-01-01 00:00Z')$$,
  'Pausing releases the issuance window');
select throws_ok($$update campaigns set issuance_paused = false where id = '04000000-0000-0000-0000-000000000002'$$,
  '23P01', null, 'Resuming checks the entire issuance window');
select ok((select issuance_paused from campaigns where id = '04000000-0000-0000-0000-000000000002'),
  'Rejected resumption preserves the paused state');

update campaigns set cancelled_at = now() where id = '04000000-0000-0000-0000-000000000002';
select throws_ok($$update campaigns set issuance_paused = false, cancelled_at = null
  where id = '04000000-0000-0000-0000-000000000002'$$,
  '55000', null, 'A cancelled campaign cannot be reopened even by a direct write');
select ok(not has_function_privilege('anon', 'public.scr04_cancel_campaign(uuid,uuid,uuid,text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.scr04_cancel_campaign(uuid,uuid,uuid,text)', 'EXECUTE'),
  'Cancellation is available only through the trusted server path');

select * from finish();
rollback;
