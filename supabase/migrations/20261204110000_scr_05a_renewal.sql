-- Legacy version IDs remain the immutable prize/rules anchors for existing cards.
-- Cycle zero is the original allocation. No legacy row is deleted or reassigned.
alter table public.prize_slots
  add column cycle_no bigint not null default 0 check (cycle_no >= 0 and (not is_reserve or cycle_no = 0)),
  drop constraint prize_slots_prize_definition_id_ordinal_key,
  add constraint scr05a_slot_cycle_ordinal unique (prize_definition_id, cycle_no, ordinal);

create table private.scr05a_policy (
  id bigint generated always as identity primary key,
  version_id uuid not null references public.campaign_versions (id),
  effective_at timestamptz not null default clock_timestamp(),
  actor_id uuid references public.profiles (id),
  standard_minimum_fils integer not null check (standard_minimum_fils > 0),
  premium_minimum_fils integer not null check (premium_minimum_fils > standard_minimum_fils),
  scratch_seconds integer not null check (scratch_seconds > 0),
  warning_percent integer not null check (warning_percent between 1 and 100),
  critical_percent integer not null check (critical_percent between 1 and warning_percent),
  renewal_enabled boolean not null,
  renewal_limit integer check (renewal_limit >= 0)
);
create index scr05a_policy_latest on private.scr05a_policy (version_id, id desc);
create trigger immutable_scr05a_policy before update or delete or truncate on private.scr05a_policy
  for each statement execute function private.reject_record_mutation();

create table private.scr05a_tier_history (
  id bigint generated always as identity primary key,
  version_id uuid not null references public.campaign_versions (id),
  tier text not null check (tier in ('standard', 'premium')),
  policy_id bigint not null references private.scr05a_policy (id),
  observed_at timestamptz not null,
  state text not null check (state in ('available', 'renewable', 'stock_exhausted',
    'unscheduled', 'scheduled', 'paused', 'ended', 'cancelled')),
  cycle_no bigint not null,
  starts_at timestamptz,
  ends_at timestamptz
);
create index scr05a_history_latest on private.scr05a_tier_history (version_id, tier, id desc);
create trigger immutable_scr05a_tier_history before update or delete or truncate on private.scr05a_tier_history
  for each statement execute function private.reject_record_mutation();

alter table private.scr05a_policy enable row level security;
alter table private.scr05a_tier_history enable row level security;
revoke all on private.scr05a_policy, private.scr05a_tier_history from public, anon, authenticated, service_role;
revoke all on sequence private.scr05a_policy_id_seq, private.scr05a_tier_history_id_seq
  from public, anon, authenticated, service_role;

create function private.scr05a_latest_policy(p_version uuid)
returns private.scr05a_policy language sql stable set search_path = '' as $$
  select * from private.scr05a_policy where version_id = p_version order by id desc limit 1;
$$;

create function private.scr05a_save_policy(p_version uuid, p_actor uuid, p_rules jsonb)
returns private.scr05a_policy language plpgsql set search_path = '' as $$
declare
  base public.campaign_versions%rowtype;
  prior private.scr05a_policy%rowtype := private.scr05a_latest_policy(p_version);
  next_policy private.scr05a_policy%rowtype;
begin
  select * into strict base from public.campaign_versions where id = p_version;
  if jsonb_typeof(p_rules) is distinct from 'object'
    or p_rules - array['standard_minimum_fils','premium_minimum_fils','scratch_valid_for_seconds',
      'stock_warning_percent','stock_critical_percent','renewal_enabled','renewal_limit'] <> '{}'::jsonb
    or (p_rules ? 'renewal_enabled' and jsonb_typeof(p_rules->'renewal_enabled') is distinct from 'boolean')
    or (p_rules ? 'renewal_limit' and jsonb_typeof(p_rules->'renewal_limit') not in ('null', 'number'))
  then raise invalid_parameter_value using message = 'Invalid campaign settings'; end if;

  next_policy.standard_minimum_fils := coalesce((p_rules->>'standard_minimum_fils')::integer,
    prior.standard_minimum_fils, base.standard_minimum_fils);
  next_policy.premium_minimum_fils := coalesce((p_rules->>'premium_minimum_fils')::integer,
    prior.premium_minimum_fils, base.premium_minimum_fils);
  next_policy.scratch_seconds := coalesce((p_rules->>'scratch_valid_for_seconds')::integer,
    prior.scratch_seconds, base.scratch_valid_for_seconds);
  next_policy.warning_percent := coalesce((p_rules->>'stock_warning_percent')::integer, prior.warning_percent, base.stock_warning_percent);
  next_policy.critical_percent := coalesce((p_rules->>'stock_critical_percent')::integer, prior.critical_percent, base.stock_critical_percent);
  next_policy.renewal_enabled := coalesce((p_rules->>'renewal_enabled')::boolean, prior.renewal_enabled, false);
  next_policy.renewal_limit := case when p_rules ? 'renewal_limit' then (p_rules->>'renewal_limit')::integer else prior.renewal_limit end;

  if row(next_policy.standard_minimum_fils, next_policy.premium_minimum_fils, next_policy.scratch_seconds,
    next_policy.warning_percent, next_policy.critical_percent, next_policy.renewal_enabled, next_policy.renewal_limit)
    is not distinct from row(prior.standard_minimum_fils, prior.premium_minimum_fils, prior.scratch_seconds,
      prior.warning_percent, prior.critical_percent, prior.renewal_enabled, prior.renewal_limit)
  then return prior; end if;

  insert into private.scr05a_policy (version_id, actor_id, standard_minimum_fils, premium_minimum_fils,
    scratch_seconds, warning_percent, critical_percent, renewal_enabled, renewal_limit)
  values (p_version, p_actor, next_policy.standard_minimum_fils, next_policy.premium_minimum_fils,
    next_policy.scratch_seconds, next_policy.warning_percent, next_policy.critical_percent,
    next_policy.renewal_enabled, next_policy.renewal_limit)
  returning * into next_policy;
  return next_policy;
end;
$$;

-- The same scope is used to draw, count and decide exhaustion. A due, returnable
-- reservation is drawable even if the expiry worker has not run yet.
create function private.scr05a_slots(p_version uuid, p_tier text, p_return boolean, p_now timestamptz)
returns table (slot_id uuid, definition_id uuid, cycle_no bigint, card_id uuid, drawable boolean, exceptional boolean)
language sql stable set search_path = '' as $$
  select s.id, d.id, s.cycle_no, c.id,
    c.id is null or (p_return and c.status = 'issued' and c.scratch_expires_at <= p_now),
    e.id is not null
  from public.prize_definitions d
  join public.prize_slots s on s.prize_definition_id = d.id
  left join public.cards c on c.prize_slot_id = s.id and c.slot_released_at is null
  left join public.entitlement_incidents e on e.invoice_id = c.invoice_id
  where d.campaign_version_id = p_version and d.tier = p_tier and not s.is_reserve;
$$;

create function private.scr05a_stock(
  p_campaign public.campaigns, p_rules public.campaign_versions, p_policy private.scr05a_policy,
  p_tier text, p_now timestamptz
)
returns table (cycle_no bigint, quantity bigint, issued bigint, remaining bigint, older_available bigint,
  legacy_occupied bigint, may_renew boolean, state text)
language sql stable set search_path = '' as $$
  with counts as (
    select s.cycle_no, count(*) as quantity, count(*) filter (where not s.drawable and not s.exceptional) as issued,
      count(*) filter (where s.drawable) as remaining, count(*) filter (where not s.drawable and s.exceptional) as legacy_occupied
    from private.scr05a_slots(p_rules.id, p_tier, private.scr03_can_return_slot(p_campaign, p_rules, p_now), p_now) s
    group by s.cycle_no
  ), current_cycle as (
    select * from counts order by counts.cycle_no desc limit 1
  ), inventory as (
    select coalesce(cur.cycle_no, 0) as cycle_no, coalesce(cur.quantity, 0) as quantity,
      coalesce(cur.issued, 0) as issued, coalesce(cur.remaining, 0) as remaining,
      coalesce((select sum(c.remaining)::bigint from counts c where c.cycle_no < cur.cycle_no), 0) as older_available,
      coalesce(cur.legacy_occupied, 0) as legacy_occupied,
      coalesce(cur.quantity > 0 and p_policy.renewal_enabled
        and (p_policy.renewal_limit is null or cur.cycle_no < p_policy.renewal_limit), false) as may_renew
    from (select 1) singleton left join current_cycle cur on true
  )
  select i.*, case when p_campaign.cancelled_at is not null then 'cancelled'
    when p_campaign.ends_at <= p_now then 'ended'
    when p_campaign.issuance_paused then 'paused'
    when p_campaign.starts_at is null then 'unscheduled'
    when p_campaign.starts_at > p_now then 'scheduled'
    when i.remaining + i.older_available > 0 then 'available'
    when i.may_renew then 'renewable'
    else 'stock_exhausted' end
  from inventory i;
$$;

-- Called while holding the campaign row lock. Store transitions only. Schedule
-- boundaries are explicit in each observation, even when no request arrives.
create function private.scr05a_observe(p_campaign public.campaigns, p_rules public.campaign_versions,
  p_policy private.scr05a_policy, p_tier text, p_now timestamptz)
returns void language plpgsql set search_path = '' as $$
declare
  inventory record;
  prior private.scr05a_tier_history%rowtype;
begin
  if p_policy.id is null then return; end if;
  select * into strict inventory from private.scr05a_stock(p_campaign, p_rules, p_policy, p_tier, p_now);
  select * into prior from private.scr05a_tier_history
  where version_id = p_rules.id and tier = p_tier order by id desc limit 1;
  if row(prior.policy_id, prior.state, prior.cycle_no, prior.starts_at, prior.ends_at) is distinct from
     row(p_policy.id, inventory.state, inventory.cycle_no, p_campaign.starts_at, p_campaign.ends_at)
  then
    insert into private.scr05a_tier_history (version_id, tier, policy_id, observed_at, state, cycle_no, starts_at, ends_at)
    values (p_rules.id, p_tier, p_policy.id, p_now, inventory.state, inventory.cycle_no, p_campaign.starts_at, p_campaign.ends_at);
  end if;
end;
$$;

create or replace function private.scr03_stock_alerts(p_version public.campaign_versions, p_tier text, p_exhausted boolean default false)
returns void language plpgsql set search_path = '' as $$
declare
  campaign public.campaigns%rowtype;
  policy private.scr05a_policy%rowtype := private.scr05a_latest_policy(p_version.id);
  now_at timestamptz := clock_timestamp();
  inventory record;
  alert_state record;
begin
  select * into strict campaign from public.campaigns where id = p_version.campaign_id;
  select * into strict inventory from private.scr05a_stock(campaign, p_version, policy, p_tier, now_at);
  for alert_state in select * from (values
    ('stock_warning', inventory.quantity > 0 and (inventory.remaining + inventory.older_available) * 100 <= inventory.quantity * coalesce(policy.warning_percent, p_version.stock_warning_percent)),
    ('stock_critical', inventory.quantity > 0 and (inventory.remaining + inventory.older_available) * 100 <= inventory.quantity * coalesce(policy.critical_percent, p_version.stock_critical_percent)),
    ('stock_exhausted', inventory.remaining + inventory.older_available = 0 and (p_exhausted or inventory.quantity > 0))
  ) levels(kind, triggered)
  loop
    if alert_state.triggered then
      insert into public.alerts (campaign_version_id, tier, kind, created_at)
      values (p_version.id, p_tier, alert_state.kind, now_at) on conflict do nothing;
    else
      update public.alerts set resolved_at = now_at
      where campaign_version_id = p_version.id and tier = p_tier and kind = alert_state.kind and resolved_at is null;
    end if;
  end loop;
  perform private.scr05a_observe(campaign, p_version, policy, p_tier, now_at);
end;
$$;

create function private.scr05a_snapshot_campaign(p_campaign public.campaigns, p_now timestamptz)
returns void language plpgsql set search_path = '' as $$
declare
  rules public.campaign_versions%rowtype;
  policy private.scr05a_policy%rowtype;
begin
  select * into rules from public.campaign_versions where campaign_id = p_campaign.id order by version desc limit 1;
  if not found then return; end if;
  policy := private.scr05a_latest_policy(rules.id);
  perform private.scr05a_observe(p_campaign, rules, policy, 'standard', p_now);
  perform private.scr05a_observe(p_campaign, rules, policy, 'premium', p_now);
end;
$$;

create function private.scr05a_campaign_changed()
returns trigger language plpgsql set search_path = '' as $$
begin
  perform private.scr05a_snapshot_campaign(new, clock_timestamp());
  return new;
end;
$$;
create trigger scr05a_campaign_changed after update of issuance_paused, cancelled_at, starts_at, ends_at on public.campaigns
  for each row when (old.* is distinct from new.*) execute function private.scr05a_campaign_changed();

-- Begin observations at cutover. Existing version and audit history is left intact.
do $$
declare
  version_row record;
  campaign public.campaigns%rowtype;
  cutover timestamptz := clock_timestamp();
begin
  for version_row in
    select distinct on (campaign_id) id, campaign_id from public.campaign_versions order by campaign_id, version desc
  loop
    perform private.scr05a_save_policy(version_row.id, null, '{}'::jsonb);
    select * into strict campaign from public.campaigns where id = version_row.campaign_id;
    perform private.scr05a_snapshot_campaign(campaign, greatest(cutover, clock_timestamp()));
  end loop;
end;
$$;

create or replace function public.scr03_issue(
  p_actor uuid, p_actor_session uuid, p_campaign uuid, p_receipt text, p_amount_fils integer,
  p_browser text, p_disruption_at timestamptz default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  receipt text := private.scr03_receipt_key(p_receipt);
  browser_key bytea;
  campaign public.campaigns%rowtype;
  rules public.campaign_versions%rowtype;
  policy private.scr05a_policy%rowtype;
  invoice public.invoices%rowtype;
  card public.cards%rowtype;
  context private.scr03_issuance_context%rowtype;
  incident public.entitlement_incidents%rowtype;
  redemption public.redemptions%rowtype;
  operation_time timestamptz;
  eligible_tier text;
  candidate record;
  current_cycle bigint;
  can_return boolean;
begin
  perform private.scr03_require_actor(p_actor, p_actor_session, case when p_disruption_at is null then 'issue' else 'manager' end);
  if p_disruption_at is not null then
    raise object_not_in_prerequisite_state using message = 'Deferred entitlements are retired';
  end if;
  if receipt is null or p_amount_fils is null or p_amount_fils < 0 or p_browser is null or p_browser !~ '^[a-f0-9]{64}$' then
    raise invalid_parameter_value using message = 'Receipt, amount and issuing browser are required';
  end if;

  browser_key := extensions.digest(p_browser, 'sha256');
  -- Receipt lock first, then campaign, as in redemption, recovery and SCR-03.
  perform pg_advisory_xact_lock(hashtextextended('scratch-and-win:receipt:' || receipt, 0));
  select * into invoice from public.invoices where receipt_key = receipt collate "C";
  if found then
    select * into context from private.scr03_issuance_context where invoice_id = invoice.id;
    if not found or invoice.campaign_id is distinct from p_campaign or invoice.net_amount_fils <> p_amount_fils
      or invoice.recorded_by <> p_actor or context.issuer_browser <> browser_key
    then return jsonb_build_object('status', 'duplicate_invoice'); end if;
    select * into strict campaign from public.campaigns where id = p_campaign for update;
    select * into card from public.cards where invoice_id = invoice.id;
    if found then
      card := private.scr03_expire(card, campaign, clock_timestamp());
      return private.scr03_issued_result(card);
    end if;
    select * into incident from public.entitlement_incidents where invoice_id = invoice.id;
    if found then
      return jsonb_build_object('status', incident.reason, 'incident_id', incident.id, 'historical', true);
    end if;
    return jsonb_build_object('status', 'duplicate_invoice');
  end if;

  select * into campaign from public.campaigns where id = p_campaign for update;
  operation_time := clock_timestamp();
  if not found or campaign.issuance_paused or campaign.cancelled_at is not null
    or not private.scr03_is_scheduled(campaign, operation_time)
  then return jsonb_build_object('status', 'campaign_unavailable'); end if;

  select * into rules from public.campaign_versions
  where campaign_id = p_campaign and created_at <= operation_time order by version desc limit 1;
  if not found then return jsonb_build_object('status', 'campaign_unavailable'); end if;
  policy := private.scr05a_latest_policy(rules.id);
  select * into redemption from public.redemptions where receipt_key = receipt collate "C";
  if found and redemption.purchase_net_fils is not null
    and p_amount_fils <> redemption.purchase_net_fils - coalesce(redemption.applied_amount_fils, 0)
  then return jsonb_build_object('status', 'receipt_conflict'); end if;
  eligible_tier := case when p_amount_fils >= coalesce(policy.premium_minimum_fils, rules.premium_minimum_fils) then 'premium'
    when p_amount_fils >= coalesce(policy.standard_minimum_fils, rules.standard_minimum_fils) then 'standard' end;
  if eligible_tier is null then return jsonb_build_object('status', 'ineligible'); end if;

  can_return := private.scr03_can_return_slot(campaign, rules, operation_time);
  select * into candidate from private.scr05a_slots(rules.id, eligible_tier, can_return, operation_time) s
  where s.drawable order by s.cycle_no, extensions.gen_random_bytes(16) limit 1;
  if not found then
    select max(s.cycle_no) into current_cycle
    from public.prize_definitions d join public.prize_slots s on s.prize_definition_id = d.id
    where d.campaign_version_id = rules.id and d.tier = eligible_tier and not s.is_reserve;
    if current_cycle is null or not coalesce(policy.renewal_enabled, false)
      or (policy.renewal_limit is not null and current_cycle >= policy.renewal_limit)
    then
      perform private.scr03_stock_alerts(rules, eligible_tier, true);
      return jsonb_build_object('status', 'stock_exhausted');
    end if;
    -- Only the approved, non-reserve template is replicated, once under the lock.
    insert into public.prize_slots (prize_definition_id, ordinal, cycle_no)
    select s.prize_definition_id, s.ordinal, current_cycle + 1
    from public.prize_definitions d join public.prize_slots s on s.prize_definition_id = d.id
    where d.campaign_version_id = rules.id and d.tier = eligible_tier and s.cycle_no = 0 and not s.is_reserve;
    insert into public.audit_events (actor_id, action, details, created_at)
    values (p_actor, 'stock.renewed', jsonb_build_object('campaign_id', campaign.id, 'version_id', rules.id,
      'tier', eligible_tier, 'cycle_no', current_cycle + 1, 'policy_id', policy.id), operation_time);
    perform private.scr03_stock_alerts(rules, eligible_tier);
    select * into strict candidate from private.scr05a_slots(rules.id, eligible_tier, false, operation_time) s
    where s.cycle_no = current_cycle + 1 order by extensions.gen_random_bytes(16) limit 1;
  end if;
  if candidate.card_id is not null then
    select * into strict card from public.cards where id = candidate.card_id;
    perform private.scr03_expire(card, campaign, operation_time);
  end if;

  insert into public.invoices (campaign_id, receipt_number, net_amount_fils, recorded_by, recorded_at)
  values (p_campaign, receipt, p_amount_fils, p_actor, operation_time) returning * into invoice;
  insert into public.cards (invoice_id, campaign_id, campaign_version_id, prize_definition_id, prize_slot_id,
    issued_by, issued_at, scratch_expires_at)
  values (invoice.id, campaign.id, rules.id, candidate.definition_id, candidate.slot_id, p_actor, operation_time,
    operation_time + make_interval(secs => coalesce(policy.scratch_seconds, rules.scratch_valid_for_seconds)))
  returning * into card;
  insert into private.scr03_issuance_context (invoice_id, version_id, issuer_browser, open_hash, redeem_hash)
  values (invoice.id, rules.id, browser_key, extensions.digest(private.scr03_token(card.id, 'open'), 'sha256'),
    extensions.digest(private.scr03_token(card.id, 'redeem'), 'sha256'));
  insert into public.audit_events (actor_id, action, details, created_at)
  values (p_actor, 'card.issued', jsonb_build_object('card_id', card.id, 'invoice_id', invoice.id,
    'tier', eligible_tier, 'cycle_no', candidate.cycle_no, 'policy_id', policy.id), operation_time);
  perform private.scr03_stock_alerts(rules, eligible_tier);
  return private.scr03_issued_result(card);
end;
$$;

create or replace function public.scr03_release_reserve(
  p_actor uuid, p_actor_session uuid, p_version uuid, p_tier text, p_reason text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.scr03_require_actor(p_actor, p_actor_session, 'manager');
  if p_version is null or p_tier is null or p_tier not in ('standard', 'premium')
    or nullif(btrim(p_reason), '') is null
  then raise invalid_parameter_value using message = 'Reserve release requires the former version, tier and reason'; end if;
  raise object_not_in_prerequisite_state using message = 'Reserve release is retired';
end;
$$;

create or replace function public.scr03_settle_incident(p_actor uuid, p_actor_session uuid, p_incident uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.scr03_require_actor(p_actor, p_actor_session, 'manager');
  if p_incident is null then raise invalid_parameter_value using message = 'An incident ID is required'; end if;
  raise object_not_in_prerequisite_state using message = 'Entitlement settlement is retired';
end;
$$;

create or replace function public.scr03_publish_version(
  p_actor uuid, p_actor_session uuid, p_campaign uuid, p_name text, p_starts_at timestamptz,
  p_ends_at timestamptz, p_prizes jsonb, p_rules jsonb default '{}'
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  rules public.campaign_versions%rowtype;
  definition uuid;
  prize record;
  campaign public.campaigns%rowtype;
  policy_input jsonb;
begin
  perform private.scr03_require_actor(p_actor, p_actor_session, 'manager');
  if jsonb_typeof(p_prizes) is distinct from 'array' or jsonb_typeof(p_rules) is distinct from 'object' then
    raise invalid_parameter_value using message = 'Campaign rules and prize quantities are required';
  end if;
  if p_rules - array['standard_minimum_fils', 'premium_minimum_fils', 'scratch_valid_for_seconds',
    'stock_warning_percent', 'stock_critical_percent', 'release_unrevealed_stock', 'renewal_enabled', 'renewal_limit'] <> '{}'::jsonb
  then
    raise invalid_parameter_value using message = 'Unknown campaign rule';
  end if;
  if jsonb_array_length(p_prizes) = 0 or
    (select sum(q.quantity::bigint) from jsonb_to_recordset(p_prizes) q(quantity integer)) > 100000 then
    raise invalid_parameter_value using message = 'At least one funded prize definition is required';
  end if;
  if p_campaign is null then
    insert into public.campaigns (name, starts_at, ends_at) values (p_name, coalesce(p_starts_at, clock_timestamp()), p_ends_at)
    returning * into campaign;
    p_campaign := campaign.id;
  else
    if p_name is not null or p_starts_at is not null or p_ends_at is not null then
      raise invalid_parameter_value using message = 'Publish versions without changing the campaign schedule';
    end if;
    select * into campaign from public.campaigns where id = p_campaign for update;
    if not found then raise no_data_found using message = 'Campaign not found'; end if;
  end if;
  if campaign.cancelled_at is not null or exists (select 1 from public.campaign_versions where campaign_id = p_campaign) then
    raise object_not_in_prerequisite_state using message = 'Campaign allocation is already published or cancelled';
  end if;
  insert into public.campaign_versions (campaign_id, version, standard_minimum_fils, premium_minimum_fils,
    scratch_threshold_basis_points, scratch_valid_for_seconds, redeem_valid_for_seconds,
    stock_warning_percent, stock_critical_percent, release_unrevealed_stock, created_at)
  values (p_campaign, 1,
    coalesce((p_rules->>'standard_minimum_fils')::integer, 5000),
    coalesce((p_rules->>'premium_minimum_fils')::integer, 10000), 6000,
    coalesce((p_rules->>'scratch_valid_for_seconds')::integer, 86400), 604800,
    coalesce((p_rules->>'stock_warning_percent')::integer, 20),
    coalesce((p_rules->>'stock_critical_percent')::integer, 10),
    coalesce((p_rules->>'release_unrevealed_stock')::boolean, true), clock_timestamp())
  returning * into rules;

  for prize in select * from jsonb_to_recordset(p_prizes) as p(
    tier text, name text, kind text, value_fils integer, discount_basis_points integer,
    cost_fils integer, image_path text, quantity integer, reserve_quantity integer)
  loop
    if prize.quantity is null or prize.quantity <= 0 or coalesce(prize.reserve_quantity, 0) <> 0
    then
      raise invalid_parameter_value using message = 'Prize quantities must fund at least one slot per definition';
    end if;
    insert into public.prize_definitions
      (campaign_version_id, tier, name, kind, value_fils, discount_basis_points, cost_fils, image_path)
    values (rules.id, prize.tier, prize.name, prize.kind, prize.value_fils, prize.discount_basis_points,
      prize.cost_fils, prize.image_path)
    returning id into definition;
    insert into public.prize_slots (prize_definition_id, ordinal)
    select definition, ordinal from generate_series(1, prize.quantity) slots(ordinal);
  end loop;
  policy_input := p_rules - 'release_unrevealed_stock';
  perform private.scr05a_save_policy(rules.id, p_actor, policy_input);
  perform private.scr05a_snapshot_campaign(campaign, clock_timestamp());
  insert into public.audit_events (actor_id, action, details)
  values (p_actor, 'campaign.published', jsonb_build_object('campaign_id', p_campaign, 'version_id', rules.id));
  return jsonb_build_object('campaign_id', p_campaign, 'version_id', rules.id, 'version', rules.version);
end;
$$;


create or replace function public.scr04_publish_draft(
  p_actor uuid, p_actor_session uuid, p_campaign uuid, p_revision uuid
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  key text := coalesce(p_campaign::text, 'new');
  draft public.campaign_drafts%rowtype;
  latest integer := 0;
  content jsonb;
  allocations jsonb;
  tier text;
  total integer;
  expected integer;
  settings jsonb;
  result jsonb;
begin
  perform private.require_manager(p_actor, p_actor_session);
  perform pg_advisory_xact_lock(hashtextextended('scratch-and-win:draft:' || key, 0));
  select * into draft from public.campaign_drafts where draft_key = key for update;
  if not found or draft.revision is distinct from p_revision then
    raise serialization_failure using message = 'Campaign draft changed';
  end if;
  if p_campaign is not null then
    perform 1 from public.campaigns where id = p_campaign for update;
    if not found then raise no_data_found; end if;
    select coalesce(max(version), 0) into latest from public.campaign_versions where campaign_id = p_campaign;
    if latest > 0 then raise object_not_in_prerequisite_state using message = 'Campaign allocation is already published'; end if;
  end if;
  if latest <> draft.base_version then raise serialization_failure using message = 'Campaign version changed'; end if;

  content := draft.content;
  settings := content->'settings';
  select jsonb_agg(jsonb_build_object(
    'tier', a.tier, 'name', d.name, 'kind', d.kind,
    'value_fils', d."valueFils", 'discount_basis_points', d."discountBasisPoints",
    'cost_fils', d."costFils", 'image_path', d."imagePath",
    'quantity', a.quantity, 'reserve_quantity', a."reserveQuantity"
  )) into allocations
  from jsonb_to_recordset(content->'allocations') a(tier text, "prizeId" uuid, quantity integer, "reserveQuantity" integer)
  join jsonb_to_recordset(content->'prizes') d(id uuid, name text, kind text, "valueFils" integer,
    "discountBasisPoints" integer, "costFils" integer, "imagePath" text) on d.id = a."prizeId";

  if allocations is null or jsonb_array_length(allocations) <> jsonb_array_length(content->'allocations')
    or (select sum((a.item->>'quantity')::bigint + coalesce((a.item->>'reserve_quantity')::bigint, 0))
      from jsonb_array_elements(allocations) a(item)) > 100000
  then
    raise invalid_parameter_value using message = 'Missing prize definitions';
  end if;
  foreach tier in array array['standard', 'premium'] loop
    expected := (content->'counts'->>tier)::integer;
    select coalesce(sum((a.item->>'quantity')::integer), 0) into total
    from jsonb_array_elements(allocations) a(item) where a.item->>'tier' = tier;
    if expected is null or expected < 0 or total <> expected then
      raise invalid_parameter_value using message = 'Prize quantities must equal the tier coupon count';
    end if;
  end loop;

  result := public.scr03_publish_version(
    p_actor, p_actor_session, p_campaign,
    case when p_campaign is null then settings->>'name' end,
    case when p_campaign is null then (settings->>'startsAt')::timestamp at time zone 'Asia/Amman' end,
    case when p_campaign is null then (settings->>'endsAt')::timestamp at time zone 'Asia/Amman' end,
    allocations, jsonb_build_object(
      'standard_minimum_fils', (settings->>'standardMinimumFils')::integer,
      'premium_minimum_fils', (settings->>'premiumMinimumFils')::integer,
      'scratch_valid_for_seconds', (settings->>'scratchSeconds')::integer,
      'stock_warning_percent', (settings->>'warningPercent')::integer,
      'stock_critical_percent', (settings->>'criticalPercent')::integer,
      'release_unrevealed_stock', (settings->>'releaseUnrevealedStock')::boolean,
      'renewal_enabled', coalesce((settings->>'renewalEnabled')::boolean, false),
      'renewal_limit', settings->'renewalLimit'
    )
  );
  delete from public.campaign_drafts where draft_key = key;
  -- Keep reusable prize definitions, including those left out of the published batch.
  insert into public.campaign_drafts (draft_key, campaign_id, base_version, content)
  values (result->>'campaign_id', (result->>'campaign_id')::uuid, (result->>'version')::integer, content);
  return result;
end;
$$;

create function public.scr05a_settings(p_actor uuid, p_actor_session uuid, p_campaign uuid,
  p_rules jsonb default null, p_expected_policy bigint default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  campaign public.campaigns%rowtype;
  rules public.campaign_versions%rowtype;
  policy private.scr05a_policy%rowtype;
begin
  perform private.scr03_require_actor(p_actor, p_actor_session, 'manager');
  if p_rules is not null then
    select * into strict campaign from public.campaigns where id = p_campaign for update;
    if campaign.cancelled_at is not null or campaign.ends_at <= clock_timestamp() then
      raise object_not_in_prerequisite_state using message = 'Campaign settings are closed';
    end if;
  end if;
  select * into rules from public.campaign_versions where campaign_id = p_campaign order by version desc limit 1;
  if not found then return null; end if;
  policy := private.scr05a_latest_policy(rules.id);
  if p_rules is not null then
    if policy.id is distinct from p_expected_policy then
      raise serialization_failure using message = 'Campaign settings changed';
    end if;
    policy := private.scr05a_save_policy(rules.id, p_actor, p_rules);
    perform private.scr03_stock_alerts(rules, 'standard');
    perform private.scr03_stock_alerts(rules, 'premium');
  end if;
  return jsonb_build_object('policyId', policy.id,
    'standardMinimumFils', coalesce(policy.standard_minimum_fils, rules.standard_minimum_fils),
    'premiumMinimumFils', coalesce(policy.premium_minimum_fils, rules.premium_minimum_fils),
    'scratchSeconds', coalesce(policy.scratch_seconds, rules.scratch_valid_for_seconds),
    'warningPercent', coalesce(policy.warning_percent, rules.stock_warning_percent),
    'criticalPercent', coalesce(policy.critical_percent, rules.stock_critical_percent),
    'releaseUnrevealedStock', rules.release_unrevealed_stock,
    'renewalEnabled', coalesce(policy.renewal_enabled, false), 'renewalLimit', policy.renewal_limit);
end;
$$;

create function public.scr05a_inventory(p_actor uuid, p_actor_session uuid, p_campaign uuid)
returns table (tier text, cycle_no bigint, quantity bigint, issued bigint, remaining bigint, older_available bigint,
  legacy_occupied bigint, renewals_done bigint, renewal_limit integer, renewals_remaining bigint,
  total_issued bigint, renewal_enabled boolean, may_renew boolean, state text)
language plpgsql security definer set search_path = '' as $$
declare
  campaign public.campaigns%rowtype;
  rules public.campaign_versions%rowtype;
  policy private.scr05a_policy%rowtype;
  now_at timestamptz := clock_timestamp();
begin
  perform private.scr03_require_actor(p_actor, p_actor_session, 'manager');
  select * into strict campaign from public.campaigns where id = p_campaign;
  select * into rules from public.campaign_versions where campaign_id = p_campaign order by version desc limit 1;
  if not found then return; end if;
  policy := private.scr05a_latest_policy(rules.id);
  return query
    with totals as (
      select d.tier, count(*) as total from public.cards c
      join public.prize_definitions d on d.id = c.prize_definition_id
      where c.campaign_id = p_campaign
        and not exists (select from public.entitlement_incidents e where e.invoice_id = c.invoice_id)
      group by d.tier
    )
    select t.name, s.cycle_no, s.quantity, s.issued, s.remaining, s.older_available, s.legacy_occupied,
      s.cycle_no, policy.renewal_limit,
      case when policy.renewal_limit is not null then greatest(0, policy.renewal_limit - s.cycle_no) end,
      coalesce(totals.total, 0), coalesce(policy.renewal_enabled, false),
      s.may_renew and s.state in ('available','renewable'), s.state
    from (values ('standard'), ('premium')) t(name)
    cross join lateral private.scr05a_stock(campaign, rules, policy, t.name, now_at) s
    left join totals on totals.tier = t.name;
end;
$$;

revoke all on function private.scr05a_latest_policy(uuid), private.scr05a_save_policy(uuid, uuid, jsonb),
  private.scr05a_slots(uuid, text, boolean, timestamptz),
  private.scr05a_stock(public.campaigns, public.campaign_versions, private.scr05a_policy, text, timestamptz),
  private.scr05a_observe(public.campaigns, public.campaign_versions, private.scr05a_policy, text, timestamptz),
  private.scr05a_snapshot_campaign(public.campaigns, timestamptz), private.scr05a_campaign_changed()
from public, anon, authenticated, service_role;

revoke all on function public.scr05a_settings(uuid, uuid, uuid, jsonb, bigint),
  public.scr05a_inventory(uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.scr05a_settings(uuid, uuid, uuid, jsonb, bigint),
  public.scr05a_inventory(uuid, uuid, uuid) to service_role;

create or replace function public.scr04_campaign_seed(p_campaign uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  result jsonb;
begin
  if not private.is_manager() then raise insufficient_privilege; end if;
  with latest as (
    select * from public.campaign_versions where campaign_id = p_campaign order by version desc limit 1
  ), prizes as (
    select d.*, count(*) filter (where not s.is_reserve) as quantity,
      count(*) filter (where s.is_reserve) as reserve_quantity
    from latest v join public.prize_definitions d on d.campaign_version_id = v.id
    join public.prize_slots s on s.prize_definition_id = d.id and s.cycle_no = 0 group by d.id
  )
  select jsonb_build_object(
    'version', coalesce(v.version, 0),
    'content', jsonb_build_object(
      'settings', jsonb_build_object(
        'name', c.name, 'startsAt', to_char(c.starts_at at time zone 'Asia/Amman', 'YYYY-MM-DD"T"HH24:MI'),
        'endsAt', to_char(c.ends_at at time zone 'Asia/Amman', 'YYYY-MM-DD"T"HH24:MI'),
        'standardMinimumFils', coalesce(v.standard_minimum_fils, 5000),
        'premiumMinimumFils', coalesce(v.premium_minimum_fils, 10000),
        'scratchSeconds', coalesce(v.scratch_valid_for_seconds, 86400),
        'warningPercent', coalesce(v.stock_warning_percent, 20),
        'criticalPercent', coalesce(v.stock_critical_percent, 10),
        'releaseUnrevealedStock', coalesce(v.release_unrevealed_stock, true)
      ),
      'prizes', coalesce((select jsonb_agg(jsonb_build_object(
        'id', id, 'name', name, 'kind', kind, 'valueFils', value_fils,
        'discountBasisPoints', discount_basis_points, 'costFils', cost_fils, 'imagePath', image_path
      ) order by name, id) from prizes), '[]'::jsonb),
      'allocations', coalesce((select jsonb_agg(jsonb_build_object(
        'prizeId', id, 'tier', tier, 'quantity', quantity, 'reserveQuantity', reserve_quantity
      ) order by name, id) from prizes), '[]'::jsonb),
      'counts', (select jsonb_build_object('standard', coalesce(sum(quantity) filter (where tier = 'standard'), 0),
        'premium', coalesce(sum(quantity) filter (where tier = 'premium'), 0)) from prizes)
    )
  ) into result from public.campaigns c left join latest v on true where c.id = p_campaign;
  return result;
end;
$$;
