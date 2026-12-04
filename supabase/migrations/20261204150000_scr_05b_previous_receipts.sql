-- No backfill: SCR-05A evidence has a real first observation per campaign/tier.
alter table public.campaigns add column allow_exceptional_issue boolean not null default false;
alter table public.invoices add column purchased_at timestamptz
  check (purchased_at is null or purchased_at <= recorded_at);
alter table public.cards
  add column issue_kind text not null default 'ordinary' check (issue_kind in ('ordinary','previous','exceptional')),
  alter column prize_slot_id drop not null,
  add constraint cards_issue_kind_slot check ((prize_slot_id is null) = (issue_kind = 'exceptional'));

create index scr05b_tier_observations
  on private.scr05a_tier_history (version_id, tier, observed_at desc, id desc);
create index scr05b_renewal_evidence on public.audit_events ((details->>'version_id'), (details->>'tier'), created_at)
  where action = 'stock.renewed';

-- Existing schedules are versioned in the observations, including pause and
-- cancellation. An observation from after the receipt never proves eligibility.
create function private.scr05b_campaign_at(p_purchased_at timestamptz)
returns table (campaign_id uuid, version_id uuid, policy_id bigint, proven boolean)
language sql stable set search_path = '' as $$
  with last_seen as (
    select distinct on (v.campaign_id, h.tier) v.campaign_id, h.*
    from private.scr05a_tier_history h join public.campaign_versions v on v.id = h.version_id
    where h.observed_at <= p_purchased_at
    order by v.campaign_id, h.tier, h.observed_at desc, h.id desc
  )
  select s.campaign_id, s.version_id, s.policy_id,
    g.version_id = s.version_id and g.policy_id = s.policy_id
    and g.starts_at is not distinct from s.starts_at and g.ends_at is not distinct from s.ends_at
    and g.state not in ('paused','cancelled','ended','unscheduled')
  from last_seen s left join last_seen g on g.campaign_id = s.campaign_id and g.tier = 'premium'
  where s.tier = 'standard' and s.starts_at <= p_purchased_at
    and (s.ends_at is null or p_purchased_at < s.ends_at)
    and s.state not in ('paused','cancelled','ended','unscheduled');
$$;

-- Use actual reservations and releases, not a later snapshot carried backwards.
-- When only a possible lazy expiry could have freed a slot, deny unless the
-- recorded renewal allowance independently proves ordinary issuance was open.
create function private.scr05b_stock_at(p_version uuid, p_tier text, p_purchased_at timestamptz,
  p_policy private.scr05a_policy, p_can_return boolean)
returns text language sql stable set search_path = '' as $$
  with renewals as materialized (
    select (a.details->>'cycle_no')::bigint as cycle_no, a.created_at
    from public.audit_events a
    where a.action = 'stock.renewed' and a.details->>'version_id' = p_version::text and a.details->>'tier' = p_tier
  ), inventory as (
    select count(*) filter (where s.cycle_no = 0) as original,
      count(*) filter (where s.cycle_no > 0 and r.cycle_no is null) as missing_cycle_slots
    from public.prize_definitions d join public.prize_slots s on s.prize_definition_id = d.id
    left join renewals r on r.cycle_no = s.cycle_no
    where d.campaign_version_id = p_version and d.tier = p_tier and not s.is_reserve
  ), cycle_at as (
    select coalesce(max(cycle_no),0) as cycle_no from renewals where created_at <= p_purchased_at
  ), positions as (
    select c.id is null as free, c.id is not null and c.scratch_expires_at <= p_purchased_at
      and (c.revealed_at is null or c.revealed_at > p_purchased_at) as maybe_due
    from public.prize_definitions d join public.prize_slots s on s.prize_definition_id = d.id
    left join renewals r on r.cycle_no = s.cycle_no
    left join public.cards c on c.prize_slot_id = s.id and c.issued_at <= p_purchased_at
      and (c.slot_released_at is null or p_purchased_at < c.slot_released_at)
    where d.campaign_version_id = p_version and d.tier = p_tier and not s.is_reserve
      and (s.cycle_no = 0 or r.created_at <= p_purchased_at)
  )
  select case
    when i.missing_cycle_slots > 0 then 'history_unavailable'
    when exists (select from positions where free) then 'available'
    when i.original > 0 and p_policy.renewal_enabled
      and (p_policy.renewal_limit is null or c.cycle_no < p_policy.renewal_limit) then 'renewable'
    when p_can_return and exists (select from positions where maybe_due) then 'history_unavailable'
    else 'historical_stock_stopped'
  end
  from inventory i cross join cycle_at c;
$$;

create function public.scr05b_set_exceptional(p_actor uuid, p_actor_session uuid, p_campaign uuid, p_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  changed_at timestamptz;
begin
  perform private.scr03_require_actor(p_actor, p_actor_session, 'manager');
  if p_enabled is null then raise invalid_parameter_value; end if;
  perform 1 from public.campaigns where id = p_campaign for update;
  if not found then raise no_data_found; end if;
  changed_at := clock_timestamp();
  update public.campaigns set allow_exceptional_issue = p_enabled
  where id = p_campaign and allow_exceptional_issue is distinct from p_enabled;
  if found then
    insert into public.audit_events (actor_id, action, details, created_at)
    values (p_actor, 'campaign.exceptional_issue_changed',
      jsonb_build_object('campaign_id', p_campaign, 'enabled', p_enabled), changed_at);
  end if;
end;
$$;

create function public.scr05b_issue_previous(p_actor uuid, p_actor_session uuid, p_receipt text,
  p_purchase_local timestamp without time zone, p_amount_fils integer, p_browser text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  receipt text := private.scr03_receipt_key(p_receipt);
  purchased_at timestamptz := p_purchase_local at time zone 'Asia/Amman';
  browser_key bytea;
  proof record;
  locked_campaigns uuid[];
  campaign public.campaigns%rowtype;
  rules public.campaign_versions%rowtype;
  policy private.scr05a_policy%rowtype;
  invoice public.invoices%rowtype;
  card public.cards%rowtype;
  context private.scr03_issuance_context%rowtype;
  redemption public.redemptions%rowtype;
  operation_time timestamptz;
  eligible_tier text;
  stock_state text;
  candidate record;
  slot_id uuid;
  definition_id uuid;
  issue_kind text;
begin
  perform private.scr03_require_actor(p_actor, p_actor_session, 'issue');
  if receipt is null or purchased_at is null or not isfinite(purchased_at) or p_amount_fils is null or p_amount_fils < 0
    or p_browser is null or p_browser !~ '^[a-f0-9]{64}$'
    or p_purchase_local is distinct from purchased_at at time zone 'Asia/Amman'
  then raise invalid_parameter_value; end if;

  browser_key := extensions.digest(p_browser, 'sha256');
  perform pg_advisory_xact_lock(hashtextextended('scratch-and-win:receipt:' || receipt, 0));
  select * into invoice from public.invoices where receipt_key = receipt collate "C";
  if found then
    select * into context from private.scr03_issuance_context where invoice_id = invoice.id;
    if not found or invoice.purchased_at is distinct from purchased_at or invoice.net_amount_fils <> p_amount_fils
      or invoice.recorded_by <> p_actor or context.issuer_browser <> browser_key
    then return jsonb_build_object('status', 'duplicate_invoice'); end if;
    select * into strict campaign from public.campaigns where id = invoice.campaign_id for update;
    select * into card from public.cards where invoice_id = invoice.id;
    if not found then return jsonb_build_object('status', 'duplicate_invoice'); end if;
    card := private.scr03_expire(card, campaign, clock_timestamp());
    return private.scr03_issued_result(card);
  end if;

  operation_time := clock_timestamp();
  if purchased_at > operation_time then return jsonb_build_object('status', 'purchase_in_future'); end if;
  if purchased_at < operation_time - interval '168 hours' then
    return jsonb_build_object('status', 'purchase_too_old');
  end if;

  -- Row locks serialize selection with an ordinary draw, renewal, expiry,
  -- cancellation or manager setting change. The receipt lock always comes first.
  select array_agg(locked.id) into locked_campaigns
  from (
    select c.id from public.campaigns c
    where c.id in (select p.campaign_id from private.scr05b_campaign_at(purchased_at) p)
    order by c.id for update
  ) locked;
  operation_time := clock_timestamp();
  if purchased_at < operation_time - interval '168 hours' then return jsonb_build_object('status', 'purchase_too_old'); end if;
  if (select count(*) from private.scr05b_campaign_at(purchased_at)) <> 1
  then return jsonb_build_object('status', 'history_unavailable'); end if;
  select * into strict proof from private.scr05b_campaign_at(purchased_at);
  if proof.proven is distinct from true or (proof.campaign_id = any(locked_campaigns)) is distinct from true
  then return jsonb_build_object('status', 'history_unavailable'); end if;
  select * into strict campaign from public.campaigns where id = proof.campaign_id;
  select * into strict rules from public.campaign_versions where id = proof.version_id;
  select * into policy from private.scr05a_policy where version_id = rules.id and effective_at <= purchased_at
    order by effective_at desc, id desc limit 1;
  if policy.id is distinct from proof.policy_id or rules.created_at > purchased_at
  then return jsonb_build_object('status', 'history_unavailable'); end if;

  eligible_tier := case when p_amount_fils >= policy.premium_minimum_fils then 'premium'
    when p_amount_fils >= policy.standard_minimum_fils then 'standard' end;
  if eligible_tier is null then return jsonb_build_object('status', 'ineligible'); end if;
  stock_state := private.scr05b_stock_at(rules.id, eligible_tier, purchased_at, policy, rules.release_unrevealed_stock);
  if stock_state is null then return jsonb_build_object('status', 'history_unavailable'); end if;
  if stock_state not in ('available','renewable') then return jsonb_build_object('status', stock_state); end if;

  select * into redemption from public.redemptions where receipt_key = receipt collate "C";
  if found and redemption.purchase_net_fils is not null
    and p_amount_fils <> redemption.purchase_net_fils - coalesce(redemption.applied_amount_fils, 0)
  then return jsonb_build_object('status', 'receipt_conflict'); end if;

  select * into candidate from private.scr05a_slots(rules.id, eligible_tier,
    private.scr03_can_return_slot(campaign, rules, operation_time), operation_time) s
  where s.drawable order by s.cycle_no, extensions.gen_random_bytes(16) limit 1;
  if found then
    slot_id := candidate.slot_id;
    definition_id := candidate.definition_id;
    issue_kind := 'previous';
    if candidate.card_id is not null then
      select * into strict card from public.cards where id = candidate.card_id;
      perform private.scr03_expire(card, campaign, operation_time);
    end if;
  else
    if not campaign.allow_exceptional_issue then return jsonb_build_object('status', 'exceptional_disabled'); end if;
    -- One row per originally approved unit gives the historical prize weights.
    select d.id into definition_id
    from public.prize_definitions d join public.prize_slots s on s.prize_definition_id = d.id
    where d.campaign_version_id = rules.id and d.tier = eligible_tier and s.cycle_no = 0 and not s.is_reserve
    order by extensions.gen_random_bytes(16) limit 1;
    if not found then return jsonb_build_object('status', 'history_unavailable'); end if;
    issue_kind := 'exceptional';
  end if;

  insert into public.invoices (campaign_id, receipt_number, net_amount_fils, recorded_by, recorded_at, purchased_at)
  values (campaign.id, receipt, p_amount_fils, p_actor, operation_time, purchased_at) returning * into invoice;
  insert into public.cards (invoice_id, campaign_id, campaign_version_id, prize_definition_id, prize_slot_id,
    issued_by, issued_at, scratch_expires_at, issue_kind)
  values (invoice.id, campaign.id, rules.id, definition_id, slot_id, p_actor, operation_time,
    operation_time + make_interval(secs => policy.scratch_seconds), issue_kind) returning * into card;
  insert into private.scr03_issuance_context (invoice_id, version_id, issuer_browser, open_hash, redeem_hash)
  values (invoice.id, rules.id, browser_key, extensions.digest(private.scr03_token(card.id, 'open'), 'sha256'),
    extensions.digest(private.scr03_token(card.id, 'redeem'), 'sha256'));
  insert into public.audit_events (actor_id, action, details, created_at)
  values (p_actor, 'card.issued', jsonb_build_object('card_id', card.id, 'invoice_id', invoice.id,
    'receipt_key', receipt, 'campaign_id', campaign.id, 'version_id', rules.id, 'policy_id', policy.id,
    'tier', eligible_tier, 'issue_kind', issue_kind, 'purchased_at', purchased_at, 'issued_at', operation_time,
    'prize_definition_id', definition_id), operation_time);
  if slot_id is not null then perform private.scr03_stock_alerts(rules, eligible_tier); end if;
  return private.scr03_issued_result(card);
end;
$$;

revoke all on function private.scr05b_campaign_at(timestamptz),
 private.scr05b_stock_at(uuid,text,timestamptz,private.scr05a_policy,boolean)
 from public, anon, authenticated, service_role;
revoke all on function public.scr05b_set_exceptional(uuid,uuid,uuid,boolean),
 public.scr05b_issue_previous(uuid,uuid,text,timestamp without time zone,integer,text)
 from public, anon, authenticated, service_role;
grant execute on function public.scr05b_set_exceptional(uuid,uuid,uuid,boolean),
 public.scr05b_issue_previous(uuid,uuid,text,timestamp without time zone,integer,text) to service_role;

create or replace function private.scr03_expire(p_card public.cards, p_campaign public.campaigns, p_now timestamptz)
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
    release_slot := p_card.prize_slot_id is not null and p_card.status = 'issued' and private.scr03_can_return_slot(p_campaign, rules, p_now);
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

create or replace function public.scr03_cancel(p_actor uuid, p_actor_session uuid, p_card uuid, p_reason text)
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
  release_slot := card.prize_slot_id is not null and private.scr03_can_return_slot(campaign, rules, operation_time);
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

create or replace function public.scr05a_inventory(p_actor uuid, p_actor_session uuid, p_campaign uuid)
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
      where c.campaign_id = p_campaign and c.issue_kind <> 'exceptional'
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

create or replace function public.scr04_ledger(
  p_mode text, p_from date, p_to date, p_search text, p_offset integer, p_limit integer,
  p_as_of timestamptz default now()
)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  result jsonb;
  starts timestamptz := p_from::timestamp at time zone 'Asia/Amman';
  ends timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Amman';
begin
  if not private.is_manager() then raise insufficient_privilege; end if;
  if p_mode is null or p_mode not in ('issues', 'redemptions') or p_from is null or p_to is null
    or p_from > p_to or p_offset is null or p_offset < 0 or p_limit is null or p_limit not between 1 and 1000
    or p_search is null or char_length(p_search) > 128 or p_as_of is null or p_as_of > now()
  then raise invalid_parameter_value; end if;

  with matches as materialized (
    select c.id, c.status as original_status,
      case when c.status = 'redeemed' and r.id is null or c.status = 'revealed' and c.revealed_at > p_as_of then
        case when c.revealed_at <= p_as_of
          then case when c.redeem_expires_at <= p_as_of then 'expired' else 'revealed' end
          else case when c.scratch_expires_at <= p_as_of then 'expired' else 'issued' end end
      else private.scr04_card_state(c, p_as_of) end as status,
      coalesce(case when p_mode = 'redemptions' then r.redeemed_at end, c.issued_at) as event_at,
      c.issued_at, case when e.id is not null then 'legacy_exceptional' else c.issue_kind end as issue_kind,
      prize.tier, i.purchased_at, i.receipt_number as issue_receipt, i.net_amount_fils as issue_amount_fils,
      coalesce(issuer.display_name, issuer.username) as issuer,
      r.redeemed_at, r.receipt_number as redeem_receipt, coalesce(redeemer.display_name, redeemer.username) as redeemer,
      r.applied_amount_fils, r.purchase_net_fils, r.eligible_amount_fils, campaign.name as campaign_name,
      case when c.revealed_at <= p_as_of then prize.name end as prize_name
    from public.cards c
    join public.invoices i on i.id = c.invoice_id and i.campaign_id = c.campaign_id
    join public.campaigns campaign on campaign.id = c.campaign_id
    join public.prize_definitions prize on prize.id = c.prize_definition_id
    join public.profiles issuer on issuer.id = c.issued_by
    left join public.redemptions r on r.card_id = c.id and r.redeemed_at <= p_as_of
    left join public.entitlement_incidents e on e.invoice_id = i.id
    left join public.profiles redeemer on redeemer.id = r.redeemed_by
    where c.issued_at <= p_as_of
      and ((p_mode = 'issues' and c.issued_at >= starts and c.issued_at < ends)
        or (p_mode = 'redemptions' and r.redeemed_at >= starts and r.redeemed_at < ends))
      and (p_search = '' or
        strpos(lower(concat_ws(chr(31), c.id::text, i.receipt_number, r.receipt_number,
          issuer.display_name, issuer.username, redeemer.display_name, redeemer.username)), lower(p_search)) > 0)
  ), page as (
    select * from matches order by event_at desc, id desc offset p_offset limit p_limit
  )
  select jsonb_build_object('count', count(*), 'asOf', p_as_of,
    'amountFils', coalesce(sum(case when p_mode = 'issues' then issue_amount_fils else applied_amount_fils end), 0),
    'rows', coalesce((select jsonb_agg(to_jsonb(page) order by event_at desc, id desc) from page), '[]'::jsonb))
  into result from matches;
  return result;
end;
$$;
