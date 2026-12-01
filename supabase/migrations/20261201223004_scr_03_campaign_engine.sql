create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

alter table public.campaigns add column issuance_paused boolean not null default false;
alter table public.campaign_versions add column release_unrevealed_stock boolean not null default true;
alter table public.prize_slots add column reserve_released_at timestamptz,
  add check (reserve_released_at is null or is_reserve);
alter table public.entitlement_incidents add constraint entitlement_incidents_one_per_invoice unique (invoice_id);
drop index public.entitlement_incidents_invoice_idx;
alter table public.redemptions
  add column eligible_amount_fils integer,
  add column purchase_net_fils integer,
  -- Enforce the new receipt requirement for every write while preserving historical records.
  add constraint scr03_redemption_receipt_required check (receipt_number is not null) not valid,
  add check (purchase_net_fils is null or (purchase_net_fils >= 0 and receipt_key is not null)),
  add check (eligible_amount_fils is null or (eligible_amount_fils >= 0
    and purchase_net_fils is not null and eligible_amount_fils <= purchase_net_fils
    and applied_amount_fils is not null and applied_amount_fils <= eligible_amount_fils
    and receipt_key is not null));

create unique index scr03_active_stock_alert on public.alerts (campaign_version_id, tier, kind)
  where resolved_at is null and kind in ('stock_warning', 'stock_critical', 'stock_exhausted');
create index scr03_due_scratch on public.cards (scratch_expires_at) where status = 'issued';
create index scr03_due_redemption on public.cards (redeem_expires_at) where status = 'revealed';

create table private.scr03_token_key (
  singleton boolean primary key default true check (singleton),
  secret bytea not null check (octet_length(secret) = 32)
);
insert into private.scr03_token_key (secret) values (extensions.gen_random_bytes(32));

create table private.scr03_issuance_context (
  invoice_id uuid primary key references public.invoices (id),
  version_id uuid not null references public.campaign_versions (id),
  issuer_browser bytea not null check (octet_length(issuer_browser) = 32),
  open_hash bytea unique check (octet_length(open_hash) = 32),
  redeem_hash bytea unique check (octet_length(redeem_hash) = 32),
  reveal_browser bytea check (octet_length(reveal_browser) = 32),
  check ((open_hash is null) = (redeem_hash is null))
);
create index scr03_version_context on private.scr03_issuance_context (version_id);
create index scr03_reveal_browser on private.scr03_issuance_context (reveal_browser)
  where reveal_browser is not null;

create table private.scr03_browser_attempts (
  browser_key bytea primary key,
  started_at timestamptz not null,
  attempts integer not null
);

alter table private.scr03_token_key enable row level security;
alter table private.scr03_issuance_context enable row level security;
alter table private.scr03_browser_attempts enable row level security;
revoke all on private.scr03_token_key, private.scr03_issuance_context, private.scr03_browser_attempts
from public, anon, authenticated, service_role;

-- Deactivation and permission changes lock the same profile before modifying staff permissions.
create function private.scr03_require_actor(p_actor uuid, p_session uuid, p_capability text)
returns void language plpgsql set search_path = '' as $$
declare
  actor public.profiles%rowtype;
begin
  select * into actor from public.profiles where id = p_actor for share;
  if not found or not actor.active or not actor.credentials_ready or actor.must_change_password
    or actor.credential_operation is not null
    or not private.has_live_session(p_actor, p_session, actor.session_valid_after)
  then
    raise insufficient_privilege using message = 'Active staff session required';
  end if;
  if actor.role = 'manager' then
    return;
  end if;
  if not exists (
    select 1 from public.staff_permissions
    where profile_id = p_actor and case p_capability when 'issue' then can_issue when 'redeem' then can_redeem else false end
  ) then
    raise insufficient_privilege using message = 'Required staff permission is missing';
  end if;
end;
$$;

create function private.scr03_receipt_key(p_receipt text)
returns text language plpgsql immutable strict set search_path = '' as $$
declare
  normalized text := upper(btrim(p_receipt, E' \t\r\n') collate "C");
begin
  if char_length(normalized) not between 1 and 128 or normalized ~ '[[:cntrl:]]' then
    raise invalid_parameter_value using message = 'Invalid receipt number';
  end if;
  return normalized;
end;
$$;

create function private.scr03_is_scheduled(p_campaign public.campaigns, p_now timestamptz)
returns boolean language sql immutable set search_path = '' as $$
  select p_campaign.starts_at is not null
    and p_campaign.starts_at <= p_now and (p_campaign.ends_at is null or p_campaign.ends_at > p_now);
$$;

create function private.scr03_tier(p_version public.campaign_versions, p_amount integer)
returns text language sql immutable set search_path = '' as $$
  select case when p_amount >= p_version.premium_minimum_fils then 'premium'
    when p_amount >= p_version.standard_minimum_fils then 'standard' end;
$$;

-- HMAC domains give independent 256-bit tokens. Searches use indexed digests; reprints use the original ID.
create function private.scr03_token(p_card uuid, p_purpose text)
returns text language sql stable set search_path = '' as $$
  select encode(extensions.hmac(convert_to('scratch-and-win:' || p_purpose || ':' || p_card::text, 'UTF8'),
    secret, 'sha256'), 'hex') from private.scr03_token_key;
$$;

create function private.scr03_inventory(p_version uuid, p_tier text)
returns table (funded bigint, available bigint, sealed_reserve bigint, reserved bigint,
  revealed bigint, redeemed bigint, burned bigint)
language sql stable set search_path = '' as $$
  select
    count(*) filter (where not s.is_reserve or s.reserve_released_at is not null),
    count(*) filter (where (not s.is_reserve or s.reserve_released_at is not null) and c.id is null),
    count(*) filter (where s.is_reserve and s.reserve_released_at is null),
    count(*) filter (where c.status = 'issued'),
    count(*) filter (where c.status = 'revealed'),
    count(*) filter (where c.status = 'redeemed'),
    count(*) filter (where c.status in ('cancelled', 'expired'))
  from public.prize_definitions d
  join public.prize_slots s on s.prize_definition_id = d.id
  left join public.cards c on c.prize_slot_id = s.id and c.slot_released_at is null
  where d.campaign_version_id = p_version and d.tier = p_tier;
$$;

create function private.scr03_stock_alerts(p_version public.campaign_versions, p_tier text, p_exhausted boolean default false)
returns void language plpgsql set search_path = '' as $$
declare
  inventory record;
  alert_state record;
begin
  select * into strict inventory from private.scr03_inventory(p_version.id, p_tier);
  for alert_state in
    select * from (values
      ('stock_warning', inventory.funded > 0 and inventory.available * 100 <= inventory.funded * p_version.stock_warning_percent),
      ('stock_critical', inventory.funded > 0 and inventory.available * 100 <= inventory.funded * p_version.stock_critical_percent),
      ('stock_exhausted', inventory.available = 0 and (p_exhausted or inventory.funded > 0))
    ) levels(kind, triggered)
  loop
    if alert_state.triggered then
      insert into public.alerts (campaign_version_id, tier, kind)
      values (p_version.id, p_tier, alert_state.kind) on conflict do nothing;
    else
      update public.alerts set resolved_at = clock_timestamp()
      where campaign_version_id = p_version.id and tier = p_tier and kind = alert_state.kind and resolved_at is null;
    end if;
  end loop;
end;
$$;

create function private.scr03_can_return_slot(
  p_campaign public.campaigns, p_rules public.campaign_versions, p_now timestamptz
)
returns boolean language sql stable set search_path = '' as $$
  select p_rules.release_unrevealed_stock and private.scr03_is_scheduled(p_campaign, p_now)
    and not exists (select 1 from public.campaign_versions
      where campaign_id = p_campaign.id and version > p_rules.version);
$$;

-- All card and inventory transitions lock the campaign row. Receipt locks, when needed, are taken first.
create function private.scr03_expire(p_card public.cards, p_campaign public.campaigns, p_now timestamptz)
returns public.cards language plpgsql set search_path = '' as $$
declare
  rules public.campaign_versions%rowtype;
  tier text;
  release_slot boolean := false;
begin
  if (p_card.status = 'issued' and p_card.scratch_expires_at <= p_now)
    or (p_card.status = 'revealed' and p_card.redeem_expires_at <= p_now)
  then
    select * into strict rules from public.campaign_versions where id = p_card.campaign_version_id;
    release_slot := p_card.status = 'issued' and private.scr03_can_return_slot(p_campaign, rules, p_now);
    update public.cards set status = 'expired', slot_released_at = case when release_slot then p_now end
    where id = p_card.id returning * into p_card;
    insert into public.audit_events (action, details)
    values ('card.expired', jsonb_build_object('card_id', p_card.id, 'slot_released', release_slot));
    if release_slot then
      select d.tier into strict tier from public.prize_definitions d where d.id = p_card.prize_definition_id;
      perform private.scr03_stock_alerts(rules, tier);
    end if;
  end if;
  return p_card;
end;
$$;

create function private.scr03_allocate(
  p_invoice public.invoices, p_campaign public.campaigns, p_rules public.campaign_versions,
  p_tier text, p_actor uuid, p_now timestamptz
)
returns public.cards language plpgsql set search_path = '' as $$
declare
  candidate record;
  card public.cards%rowtype;
  can_return boolean := private.scr03_can_return_slot(p_campaign, p_rules, p_now);
begin
  select s.id as slot_id, d.id as definition_id, occupied.id as due_card_id into candidate
  from public.prize_definitions d join public.prize_slots s on s.prize_definition_id = d.id
  left join public.cards occupied on occupied.prize_slot_id = s.id and occupied.slot_released_at is null
  where d.campaign_version_id = p_rules.id and d.tier = p_tier
    and (not s.is_reserve or s.reserve_released_at is not null)
    and (occupied.id is null or (can_return and occupied.status = 'issued' and occupied.scratch_expires_at <= p_now))
  order by extensions.gen_random_bytes(16)
  limit 1;
  if not found then
    return null;
  end if;

  if candidate.due_card_id is not null then
    -- A reservation due for release is eligible for the draw even if Cron has not reached it.
    select * into strict card from public.cards where id = candidate.due_card_id;
    perform private.scr03_expire(card, p_campaign, p_now);
  end if;
  insert into public.cards (invoice_id, campaign_id, campaign_version_id, prize_definition_id, prize_slot_id,
    issued_by, issued_at, scratch_expires_at)
  values (p_invoice.id, p_invoice.campaign_id, p_rules.id, candidate.definition_id, candidate.slot_id,
    p_actor, p_now, p_now + make_interval(secs => p_rules.scratch_valid_for_seconds))
  returning * into card;
  update private.scr03_issuance_context set
    open_hash = extensions.digest(private.scr03_token(card.id, 'open'), 'sha256'),
    redeem_hash = extensions.digest(private.scr03_token(card.id, 'redeem'), 'sha256')
  where invoice_id = p_invoice.id;
  insert into public.audit_events (actor_id, action, details)
  values (p_actor, 'card.issued', jsonb_build_object('card_id', card.id, 'invoice_id', p_invoice.id, 'tier', p_tier));
  perform private.scr03_stock_alerts(p_rules, p_tier);
  return card;
end;
$$;

create function private.scr03_issued_result(p_card public.cards)
returns jsonb language sql stable set search_path = '' as $$
  select case when p_card.status = 'issued' then
    jsonb_build_object('status', 'issued', 'card_id', p_card.id,
      'scratch_expires_at', p_card.scratch_expires_at, 'open_token', private.scr03_token(p_card.id, 'open'))
  else jsonb_build_object('status', p_card.status, 'card_id', p_card.id) end;
$$;

create function public.scr03_publish_version(
  p_actor uuid, p_actor_session uuid, p_campaign uuid, p_name text, p_starts_at timestamptz,
  p_ends_at timestamptz, p_prizes jsonb, p_rules jsonb default '{}'
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  rules public.campaign_versions%rowtype;
  definition uuid;
  prize record;
  version_number integer;
begin
  perform private.scr03_require_actor(p_actor, p_actor_session, 'manager');
  if jsonb_typeof(p_prizes) is distinct from 'array' or jsonb_typeof(p_rules) is distinct from 'object' then
    raise invalid_parameter_value using message = 'Campaign rules and prize quantities are required';
  end if;
  if p_rules - array['standard_minimum_fils', 'premium_minimum_fils', 'scratch_valid_for_seconds',
    'stock_warning_percent', 'stock_critical_percent', 'release_unrevealed_stock'] <> '{}'::jsonb
  then
    raise invalid_parameter_value using message = 'Unknown campaign rule';
  end if;
  if jsonb_array_length(p_prizes) = 0 then
    raise invalid_parameter_value using message = 'At least one funded prize definition is required';
  end if;
  if p_campaign is null then
    insert into public.campaigns (name, starts_at, ends_at) values (p_name, coalesce(p_starts_at, clock_timestamp()), p_ends_at)
    returning id into p_campaign;
  else
    if p_name is not null or p_starts_at is not null or p_ends_at is not null then
      raise invalid_parameter_value using message = 'Publish versions without changing the campaign schedule';
    end if;
    perform 1 from public.campaigns where id = p_campaign for update;
    if not found then raise no_data_found using message = 'Campaign not found'; end if;
  end if;
  select coalesce(max(version), 0) + 1 into version_number from public.campaign_versions where campaign_id = p_campaign;
  insert into public.campaign_versions (campaign_id, version, standard_minimum_fils, premium_minimum_fils,
    scratch_threshold_basis_points, scratch_valid_for_seconds, redeem_valid_for_seconds,
    stock_warning_percent, stock_critical_percent, release_unrevealed_stock, created_at)
  values (p_campaign, version_number,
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
    if prize.quantity is null or prize.quantity < 0 or coalesce(prize.reserve_quantity, 0) < 0
      or (prize.quantity = 0 and coalesce(prize.reserve_quantity, 0) = 0)
    then
      raise invalid_parameter_value using message = 'Prize quantities must fund at least one slot per definition';
    end if;
    insert into public.prize_definitions
      (campaign_version_id, tier, name, kind, value_fils, discount_basis_points, cost_fils, image_path)
    values (rules.id, prize.tier, prize.name, prize.kind, prize.value_fils, prize.discount_basis_points,
      prize.cost_fils, prize.image_path)
    returning id into definition;
    insert into public.prize_slots (prize_definition_id, ordinal, is_reserve)
    select definition, ordinal, ordinal > prize.quantity
    from generate_series(1, prize.quantity + coalesce(prize.reserve_quantity, 0)) slots(ordinal);
  end loop;
  insert into public.audit_events (actor_id, action, details)
  values (p_actor, 'campaign.published', jsonb_build_object('campaign_id', p_campaign, 'version_id', rules.id));
  return jsonb_build_object('campaign_id', p_campaign, 'version_id', rules.id, 'version', version_number);
end;
$$;

create function public.scr03_pause_campaign(
  p_actor uuid, p_actor_session uuid, p_campaign uuid, p_paused boolean, p_reason text
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.scr03_require_actor(p_actor, p_actor_session, 'manager');
  if p_paused is null or nullif(btrim(p_reason), '') is null then
    raise invalid_parameter_value using message = 'Campaign pause change requires a reason';
  end if;
  perform 1 from public.campaigns where id = p_campaign for update;
  if not found then raise no_data_found using message = 'Campaign not found'; end if;
  update public.campaigns set issuance_paused = p_paused
  where id = p_campaign and issuance_paused <> p_paused;
  if found then
    insert into public.audit_events (actor_id, action, details, created_at)
    values (p_actor, 'campaign.issuance_changed',
      jsonb_build_object('campaign_id', p_campaign, 'paused', p_paused, 'reason', btrim(p_reason)), clock_timestamp());
  end if;
end;
$$;

create function public.scr03_inventory(p_actor uuid, p_actor_session uuid, p_version uuid)
returns table (tier text, funded bigint, available bigint, sealed_reserve bigint, reserved bigint,
  revealed bigint, redeemed bigint, burned bigint)
language plpgsql security definer set search_path = '' as $$
begin
  perform private.scr03_require_actor(p_actor, p_actor_session, 'manager');
  return query select tiers.name, stock.*
  from (values ('standard'), ('premium')) tiers(name)
  cross join lateral private.scr03_inventory(p_version, tiers.name) stock;
end;
$$;

create function public.scr03_issue(
  p_actor uuid, p_actor_session uuid, p_campaign uuid, p_receipt text, p_amount_fils integer,
  p_browser text, p_disruption_at timestamptz default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  receipt text := private.scr03_receipt_key(p_receipt);
  browser_key bytea;
  campaign public.campaigns%rowtype;
  rules public.campaign_versions%rowtype;
  invoice public.invoices%rowtype;
  card public.cards%rowtype;
  context private.scr03_issuance_context%rowtype;
  incident public.entitlement_incidents%rowtype;
  redemption public.redemptions%rowtype;
  operation_time timestamptz;
  eligibility_time timestamptz;
  paused boolean;
  eligible_tier text;
begin
  perform private.scr03_require_actor(p_actor, p_actor_session, case when p_disruption_at is null then 'issue' else 'manager' end);
  if receipt is null or p_amount_fils is null or p_amount_fils < 0
    or p_browser is null or p_browser !~ '^[a-f0-9]{64}$'
    or (p_disruption_at is not null and not isfinite(p_disruption_at))
  then
    raise invalid_parameter_value using message = 'Receipt, amount and issuing browser are required';
  end if;
  browser_key := extensions.digest(p_browser, 'sha256');
  perform pg_advisory_xact_lock(hashtextextended('scratch-and-win:receipt:' || receipt, 0));
  select * into invoice from public.invoices where receipt_key = receipt collate "C";
  if found then
    select * into context from private.scr03_issuance_context where invoice_id = invoice.id;
    if not found or invoice.campaign_id is distinct from p_campaign or invoice.net_amount_fils <> p_amount_fils
      or invoice.recorded_by <> p_actor or context.issuer_browser <> browser_key
    then
      return jsonb_build_object('status', 'duplicate_invoice');
    end if;
    select * into strict campaign from public.campaigns where id = p_campaign for update;
    select * into card from public.cards where invoice_id = invoice.id;
    if found then
      card := private.scr03_expire(card, campaign, clock_timestamp());
      return private.scr03_issued_result(card);
    end if;
    select * into strict incident from public.entitlement_incidents where invoice_id = invoice.id;
    return jsonb_build_object('status', incident.reason, 'incident_id', incident.id);
  end if;

  select * into campaign from public.campaigns where id = p_campaign for update;
  operation_time := clock_timestamp();
  eligibility_time := coalesce(p_disruption_at, operation_time);
  if not found or eligibility_time > operation_time or not private.scr03_is_scheduled(campaign, eligibility_time) then
    return jsonb_build_object('status', 'campaign_unavailable');
  end if;
  if p_disruption_at is null then
    paused := campaign.issuance_paused;
  else
    select (details->>'paused')::boolean into paused
    from public.audit_events
    where action = 'campaign.issuance_changed' and details->>'campaign_id' = p_campaign::text
      and created_at <= eligibility_time
    order by created_at desc, id desc limit 1;
  end if;
  if paused then return jsonb_build_object('status', 'campaign_unavailable'); end if;

  select * into rules from public.campaign_versions
  where campaign_id = p_campaign and created_at <= eligibility_time order by version desc limit 1;
  if not found then return jsonb_build_object('status', 'campaign_unavailable'); end if;
  select * into redemption from public.redemptions where receipt_key = receipt collate "C";
  if found and redemption.purchase_net_fils is not null
    and p_amount_fils <> redemption.purchase_net_fils - coalesce(redemption.applied_amount_fils, 0)
  then
    return jsonb_build_object('status', 'receipt_conflict');
  end if;
  eligible_tier := private.scr03_tier(rules, p_amount_fils);
  if eligible_tier is null then return jsonb_build_object('status', 'ineligible'); end if;

  insert into public.invoices (campaign_id, receipt_number, net_amount_fils, recorded_by, recorded_at)
  values (p_campaign, receipt, p_amount_fils, p_actor, operation_time) returning * into invoice;
  insert into private.scr03_issuance_context (invoice_id, version_id, issuer_browser)
  values (invoice.id, rules.id, browser_key);

  if p_disruption_at is null then
    card := private.scr03_allocate(invoice, campaign, rules, eligible_tier, p_actor, operation_time);
    if card.id is not null then return private.scr03_issued_result(card); end if;
    perform private.scr03_stock_alerts(rules, eligible_tier, true);
  end if;
  insert into public.entitlement_incidents (invoice_id, reason)
  values (invoice.id, case when p_disruption_at is null then 'stock_exhausted' else 'service_unavailable' end)
  returning * into incident;
  insert into public.audit_events (actor_id, action, details)
  values (p_actor, 'entitlement.pending', jsonb_build_object(
    'incident_id', incident.id, 'invoice_id', invoice.id, 'tier', eligible_tier, 'reason', incident.reason, 'disruption_at', p_disruption_at));
  return jsonb_build_object('status', incident.reason, 'incident_id', incident.id);
end;
$$;

create function public.scr03_release_reserve(
  p_actor uuid, p_actor_session uuid, p_version uuid, p_tier text, p_reason text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  rules public.campaign_versions%rowtype;
  quantity integer;
begin
  perform private.scr03_require_actor(p_actor, p_actor_session, 'manager');
  if p_tier is null or p_tier not in ('standard', 'premium') or nullif(btrim(p_reason), '') is null then
    raise invalid_parameter_value using message = 'Reserve release requires a tier and reason';
  end if;
  select * into strict rules from public.campaign_versions where id = p_version;
  perform 1 from public.campaigns where id = rules.campaign_id for update;
  update public.prize_slots s set reserve_released_at = clock_timestamp()
  from public.prize_definitions d
  where d.id = s.prize_definition_id and d.campaign_version_id = rules.id and d.tier = p_tier
    and s.is_reserve and s.reserve_released_at is null;
  get diagnostics quantity = ROW_COUNT;
  if quantity > 0 then
    perform private.scr03_stock_alerts(rules, p_tier);
    insert into public.audit_events (actor_id, action, details)
    values (p_actor, 'stock.reserve_released', jsonb_build_object(
      'version_id', p_version, 'tier', p_tier, 'quantity', quantity, 'reason', btrim(p_reason)));
  end if;
  return jsonb_build_object('released', quantity);
end;
$$;

create function public.scr03_settle_incident(p_actor uuid, p_actor_session uuid, p_incident uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  campaign public.campaigns%rowtype;
  invoice public.invoices%rowtype;
  incident public.entitlement_incidents%rowtype;
  rules public.campaign_versions%rowtype;
  card public.cards%rowtype;
  operation_time timestamptz;
begin
  perform private.scr03_require_actor(p_actor, p_actor_session, 'manager');
  select * into strict incident from public.entitlement_incidents where id = p_incident;
  select * into strict invoice from public.invoices where id = incident.invoice_id;
  select * into strict campaign from public.campaigns where id = invoice.campaign_id for update;
  select * into strict incident from public.entitlement_incidents where id = p_incident;
  if incident.resolved_at is not null then return jsonb_build_object('status', 'already_settled'); end if;
  select v.* into strict rules from private.scr03_issuance_context c
  join public.campaign_versions v on v.id = c.version_id where c.invoice_id = invoice.id;
  operation_time := clock_timestamp();
  card := private.scr03_allocate(invoice, campaign, rules, private.scr03_tier(rules, invoice.net_amount_fils), p_actor, operation_time);
  if card.id is null then return jsonb_build_object('status', 'stock_exhausted'); end if;

  update public.entitlement_incidents set resolved_at = operation_time, resolved_by = p_actor where id = incident.id;
  insert into public.audit_events (actor_id, action, details)
  values (p_actor, 'entitlement.settled', jsonb_build_object('incident_id', incident.id, 'card_id', card.id));
  -- The original issuing browser reprints the card after settlement.
  return jsonb_build_object('status', 'issued', 'card_id', card.id);
end;
$$;

create function public.scr03_cancel(p_actor uuid, p_actor_session uuid, p_card uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  campaign public.campaigns%rowtype;
  card public.cards%rowtype;
  rules public.campaign_versions%rowtype;
  operation_time timestamptz;
  release_slot boolean;
begin
  perform private.scr03_require_actor(p_actor, p_actor_session, 'manager');
  if nullif(btrim(p_reason), '') is null then
    raise invalid_parameter_value using message = 'Cancellation requires a reason';
  end if;
  select c.* into strict campaign from public.campaigns c
  join public.cards card_lookup on card_lookup.campaign_id = c.id where card_lookup.id = p_card for update of c;
  select * into strict card from public.cards where id = p_card;
  operation_time := clock_timestamp();
  card := private.scr03_expire(card, campaign, operation_time);
  if card.status in ('expired', 'cancelled') then return jsonb_build_object('status', card.status); end if;
  if card.status <> 'issued' then raise object_not_in_prerequisite_state using message = 'Only unrevealed cards can be cancelled'; end if;

  select * into strict rules from public.campaign_versions where id = card.campaign_version_id;
  release_slot := private.scr03_can_return_slot(campaign, rules, operation_time);
  update public.cards set status = 'cancelled', slot_released_at = case when release_slot then operation_time end
  where id = card.id;
  if release_slot then
    perform private.scr03_stock_alerts(rules,
      (select d.tier from public.prize_definitions d where d.id = card.prize_definition_id));
  end if;
  insert into public.audit_events (actor_id, action, details)
  values (p_actor, 'card.cancelled', jsonb_build_object(
    'card_id', card.id, 'slot_released', release_slot, 'reason', btrim(p_reason)));
  return jsonb_build_object('status', 'cancelled');
end;
$$;

create index scr03_browser_attempts_started_at on private.scr03_browser_attempts (started_at);

create function public.scr03_customer(p_token text, p_browser text, p_signed_in boolean, p_progress integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  browser_key bytea;
  request_time timestamptz := clock_timestamp();
  attempt_count integer;
  context private.scr03_issuance_context%rowtype;
  campaign public.campaigns%rowtype;
  card public.cards%rowtype;
  rules public.campaign_versions%rowtype;
  prize public.prize_definitions%rowtype;
  operation_time timestamptz;
begin
  if p_signed_in is distinct from false then return jsonb_build_object('status', 'staff_session'); end if;
  if p_token is null or p_token !~ '^[a-f0-9]{64}$' or p_browser is null or p_browser !~ '^[a-f0-9]{64}$'
    or p_progress not between 0 and 10000
  then
    raise invalid_parameter_value using message = 'Invalid customer request';
  end if;
  browser_key := extensions.digest(p_browser, 'sha256');
  insert into private.scr03_browser_attempts as b (browser_key, started_at, attempts)
  values (browser_key, request_time, 1)
  on conflict on constraint scr03_browser_attempts_pkey do update set
    started_at = case when b.started_at <= request_time - interval '1 minute' then request_time else b.started_at end,
    attempts = case when b.started_at <= request_time - interval '1 minute' then 1 else least(b.attempts + 1, 31) end
  returning attempts into attempt_count;
  if attempt_count > 30 then return jsonb_build_object('status', 'rate_limited'); end if;

  select * into context from private.scr03_issuance_context where open_hash = extensions.digest(p_token, 'sha256');
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if context.issuer_browser = browser_key then return jsonb_build_object('status', 'issuer_browser'); end if;

  select c.* into strict campaign from public.campaigns c
  join public.invoices i on i.campaign_id = c.id where i.id = context.invoice_id for update of c;
  select * into strict card from public.cards where invoice_id = context.invoice_id;
  operation_time := clock_timestamp();
  card := private.scr03_expire(card, campaign, operation_time);
  if card.status in ('expired', 'cancelled', 'redeemed') then return jsonb_build_object('status', card.status); end if;

  if card.status = 'issued' then
    select * into strict rules from public.campaign_versions where id = card.campaign_version_id;
    if p_progress is null or p_progress < rules.scratch_threshold_basis_points then
      return jsonb_build_object('status', 'issued', 'scratch_expires_at', card.scratch_expires_at,
        'scratch_threshold_basis_points', rules.scratch_threshold_basis_points);
    end if;
    update public.cards set status = 'revealed', revealed_at = operation_time,
      redeem_expires_at = operation_time + make_interval(secs => rules.redeem_valid_for_seconds)
    where id = card.id returning * into card;
    update private.scr03_issuance_context set reveal_browser = browser_key where invoice_id = card.invoice_id;
    if (select count(*) from (select 1 from private.scr03_issuance_context
        where reveal_browser = browser_key limit 3) prior_reveals) = 2
    then
      insert into public.alerts (campaign_version_id, kind) values (rules.id, 'repeated_reveal');
    end if;
    insert into public.audit_events (action, details) values ('card.revealed', jsonb_build_object('card_id', card.id));
  end if;

  select * into strict prize from public.prize_definitions where id = card.prize_definition_id;
  return jsonb_build_object('status', 'revealed', 'redeem_expires_at', card.redeem_expires_at,
    'redeem_token', private.scr03_token(card.id, 'redeem'), 'prize', jsonb_build_object(
      'kind', prize.kind, 'name', prize.name, 'value_fils', prize.value_fils,
      'discount_basis_points', prize.discount_basis_points, 'image_path', prize.image_path));
end;
$$;

create function private.scr03_redemption_result(p_redemption public.redemptions)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('status', 'redeemed', 'redemption_id', p_redemption.id,
    'applied_amount_fils', p_redemption.applied_amount_fils,
    'net_paid_fils', p_redemption.purchase_net_fils - coalesce(p_redemption.applied_amount_fils, 0));
$$;

create function public.scr03_redeem(
  p_actor uuid, p_actor_session uuid, p_token text, p_confirm boolean, p_receipt text,
  p_eligible_fils integer, p_purchase_fils integer
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  receipt text := private.scr03_receipt_key(p_receipt);
  campaign public.campaigns%rowtype;
  card public.cards%rowtype;
  prize public.prize_definitions%rowtype;
  redemption public.redemptions%rowtype;
  matched_invoice uuid;
  operation_time timestamptz;
  applied integer;
begin
  perform private.scr03_require_actor(p_actor, p_actor_session, 'redeem');
  if p_token is null or p_token !~ '^[a-f0-9]{64}$' or p_confirm is null
    or p_eligible_fils < 0 or p_purchase_fils < 0 or p_eligible_fils > p_purchase_fils
  then
    raise invalid_parameter_value using message = 'Invalid redemption request';
  end if;
  if p_confirm and receipt is null then return jsonb_build_object('status', 'receipt_required'); end if;
  select invoice_id into matched_invoice from private.scr03_issuance_context
  where redeem_hash = extensions.digest(p_token, 'sha256');
  if not found then return jsonb_build_object('status', 'not_found'); end if;

  if p_confirm then
    perform pg_advisory_xact_lock(hashtextextended('scratch-and-win:receipt:' || receipt, 0));
    select c.* into strict campaign from public.campaigns c
    join public.invoices i on i.campaign_id = c.id where i.id = matched_invoice for update of c;
  end if;
  select * into strict card from public.cards where invoice_id = matched_invoice;
  operation_time := clock_timestamp();
  if p_confirm then
    card := private.scr03_expire(card, campaign, operation_time);
  elsif card.status = 'revealed' and card.redeem_expires_at <= operation_time then
    -- Scanning reports the computed validity without updating the coupon or writing an audit event.
    return jsonb_build_object('status', 'expired');
  end if;
  if card.status = 'redeemed' then
    select * into strict redemption from public.redemptions where card_id = card.id;
    if p_confirm and redemption.redeemed_by = p_actor
      and redemption.receipt_key is not distinct from receipt
      and redemption.eligible_amount_fils is not distinct from p_eligible_fils
      and redemption.purchase_net_fils is not distinct from p_purchase_fils
    then
      return private.scr03_redemption_result(redemption);
    end if;
    return jsonb_build_object('status', 'already_redeemed');
  end if;
  if card.status <> 'revealed' then
    return jsonb_build_object('status', case when card.status = 'issued' then 'not_found' else card.status end);
  end if;

  select * into strict prize from public.prize_definitions where id = card.prize_definition_id;
  if prize.kind = 'free_item' then
    if p_eligible_fils is not null or (receipt is null and p_purchase_fils is not null) then
      raise invalid_parameter_value using message = 'A free item has no monetary discount';
    end if;
  elsif p_eligible_fils is not null and p_purchase_fils is not null then
    applied := case when prize.kind = 'voucher' then least(prize.value_fils, p_eligible_fils)
      else ((p_eligible_fils::bigint * prize.discount_basis_points + 5000) / 10000)::integer end;
  elsif p_confirm then
    return jsonb_build_object('status', 'purchase_required', 'kind', prize.kind, 'name', prize.name);
  end if;

  if receipt is not null and (
    exists (select 1 from public.invoices i where i.receipt_key = receipt collate "C") or
    exists (select 1 from public.redemptions r where r.receipt_key = receipt collate "C")
  ) then
    return jsonb_build_object('status', 'receipt_conflict');
  end if;
  if not p_confirm then
    return jsonb_build_object('status', 'redeemable', 'kind', prize.kind, 'name', prize.name,
      'applied_amount_fils', applied, 'net_paid_fils', p_purchase_fils - coalesce(applied, 0));
  end if;

  insert into public.redemptions (card_id, redeemed_by, receipt_number, applied_amount_fils,
    eligible_amount_fils, purchase_net_fils, redeemed_at)
  values (card.id, p_actor, receipt, applied, p_eligible_fils, p_purchase_fils, operation_time)
  returning * into redemption;
  update public.cards set status = 'redeemed' where id = card.id;
  insert into public.audit_events (actor_id, action, details, created_at)
  values (p_actor, 'card.redeemed', jsonb_build_object(
    'card_id', card.id, 'redemption_id', redemption.id, 'applied_amount_fils', applied), operation_time);
  return private.scr03_redemption_result(redemption);
end;
$$;

create function private.scr03_sweep()
returns integer language plpgsql set search_path = '' as $$
declare
  candidate record;
  campaign public.campaigns%rowtype;
  card public.cards%rowtype;
  operation_time timestamptz := clock_timestamp();
  processed integer := 0;
begin
  -- Bound each run and acquire locks in a consistent campaign order. Busy campaigns are retried later.
  for candidate in
    select due.id, due.campaign_id
    from (
      select id, campaign_id, case when status = 'issued' then scratch_expires_at else redeem_expires_at end as deadline
      from public.cards
      where (status = 'issued' and scratch_expires_at <= operation_time)
        or (status = 'revealed' and redeem_expires_at <= operation_time)
      order by deadline, id limit 200
    ) due order by due.campaign_id, due.id
  loop
    select * into campaign from public.campaigns where id = candidate.campaign_id for update skip locked;
    if found then
      select * into strict card from public.cards where id = candidate.id;
      if card.status in ('issued', 'revealed') then
        card := private.scr03_expire(card, campaign, operation_time);
        if card.status = 'expired' then processed := processed + 1; end if;
      end if;
    end if;
  end loop;
  with stale as (
    select browser_key from private.scr03_browser_attempts
    where started_at < operation_time - interval '1 day'
    order by started_at limit 200 for update skip locked
  )
  delete from private.scr03_browser_attempts b using stale where b.browser_key = stale.browser_key;
  return processed;
end;
$$;

-- SQL functions receive default EXECUTE privileges on some Supabase projects.
do $$
declare
  rpc record;
begin
  for rpc in
    select n.nspname, p.oid::regprocedure as signature
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and p.proname like 'scr03\_%' escape '\'
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', rpc.signature);
    if rpc.nspname = 'public' then
      execute format('grant execute on function %s to service_role', rpc.signature);
    end if;
  end loop;
end;
$$;

select cron.schedule('scr03-expire-cards', '* * * * *', 'select private.scr03_sweep()');
