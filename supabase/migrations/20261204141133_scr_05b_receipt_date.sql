-- Preserve the receipt's original precision. Existing timestamps are untouched.
alter table public.invoices add column purchased_on date;
alter table public.invoices add constraint invoices_purchase_precision check (
  purchased_on is null or (purchased_at is null and isfinite(purchased_on)
    and purchased_on <= (recorded_at at time zone 'Asia/Amman')::date)
);

-- Evaluate real changes within the local day. A scheduled observation can prove
-- activity once its recorded start is reached. An ordinary historical issue is
-- direct evidence of activity and of its own tier's available stock.
create function private.scr05b_day_proof(p_day date, p_as_of timestamptz, p_amount_fils integer)
returns table (campaign_id uuid, version_id uuid, scratch_seconds integer, tier text, status text)
language sql stable set search_path = '' as $$
  with limits as (
    select p_day::timestamp at time zone 'Asia/Amman' as first_at,
      (p_day + 1)::timestamp at time zone 'Asia/Amman' as next_day
  ), versions as materialized (
    select v.id, v.campaign_id, v.created_at,
      v.standard_minimum_fils, v.premium_minimum_fils, v.scratch_valid_for_seconds,
      v.release_unrevealed_stock
    from public.campaign_versions v join public.campaigns c on c.id = v.campaign_id cross join limits l
    where v.created_at < l.next_day and v.created_at <= p_as_of
      and (c.ends_at is null or c.ends_at > l.first_at or exists (
        select from private.scr05a_tier_history h where h.version_id = v.id
          and h.starts_at < l.next_day and (h.ends_at is null or h.ends_at > l.first_at)
      ))
  ), observations as materialized (
    select v.campaign_id, h.*
    from versions v join private.scr05a_tier_history h on h.version_id = v.id
    cross join limits l
    where h.observed_at < l.next_day and h.observed_at <= p_as_of
  ), points as (
    select v.campaign_id, l.first_at as at from versions v cross join limits l
    union select h.campaign_id, h.observed_at from observations h
    union select h.campaign_id, h.starts_at from observations h
    union select v.campaign_id, p.effective_at from versions v join private.scr05a_policy p on p.version_id = v.id
    union select v.campaign_id, c.slot_released_at from versions v join public.cards c on c.campaign_version_id = v.id
      where c.prize_slot_id is not null and c.slot_released_at is not null
    union select v.campaign_id, a.created_at from versions v join public.audit_events a
      on a.action = 'stock.renewed' and a.details->>'version_id' = v.id::text
  ), observed as (
    select point.campaign_id, v.id, point.at, p.id as policy_id, p.standard_minimum_fils,
      p.premium_minimum_fils, p.scratch_seconds, v.release_unrevealed_stock, null::text as witnessed_tier
    from points point cross join limits l
    cross join lateral (
      select * from observations h where h.campaign_id = point.campaign_id
        and h.tier = 'standard' and h.observed_at <= point.at order by h.observed_at desc, h.id desc limit 1
    ) standard
    cross join lateral (
      select * from observations h where h.campaign_id = point.campaign_id
        and h.tier = 'premium' and h.observed_at <= point.at order by h.observed_at desc, h.id desc limit 1
    ) premium
    join versions v on v.id = standard.version_id and v.id = premium.version_id and v.created_at <= point.at
    cross join lateral (
      select * from private.scr05a_policy policy where policy.version_id = v.id and policy.effective_at <= point.at
      order by policy.effective_at desc, policy.id desc limit 1
    ) p
    where point.at >= l.first_at and point.at < l.next_day and point.at <= p_as_of
      and v.id = (select v2.id from public.campaign_versions v2 where v2.campaign_id = v.campaign_id
        and v2.created_at <= point.at order by v2.version desc limit 1)
      and p.id = standard.policy_id and p.id = premium.policy_id
      and standard.starts_at <= point.at and (standard.ends_at is null or point.at < standard.ends_at)
      and premium.starts_at = standard.starts_at and premium.ends_at is not distinct from standard.ends_at
      and standard.state in ('scheduled','available','renewable','stock_exhausted')
      and premium.state in ('scheduled','available','renewable','stock_exhausted')
  ), witnessed as (
    select v.campaign_id, v.id, c.issued_at as at, p.id as policy_id,
      coalesce(p.standard_minimum_fils, v.standard_minimum_fils) as standard_minimum_fils,
      coalesce(p.premium_minimum_fils, v.premium_minimum_fils) as premium_minimum_fils,
      coalesce(p.scratch_seconds, v.scratch_valid_for_seconds) as scratch_seconds,
      v.release_unrevealed_stock, d.tier as witnessed_tier
    from versions v join public.cards c on c.campaign_version_id = v.id
    join public.prize_definitions d on d.id = c.prize_definition_id cross join limits l
    left join lateral (
      select * from private.scr05a_policy policy where policy.version_id = v.id and policy.effective_at <= c.issued_at
      order by policy.effective_at desc, policy.id desc limit 1
    ) p on true
    where c.issue_kind = 'ordinary' and c.issued_at >= greatest(l.first_at, v.created_at)
      and c.issued_at < l.next_day and c.issued_at <= p_as_of
      and not exists (select from public.entitlement_incidents e where e.invoice_id = c.invoice_id)
  ), evidence as materialized (
    select * from observed union all select * from witnessed
  ), unproven as (
    select distinct v.campaign_id
    from versions v join public.campaigns c on c.id = v.campaign_id cross join limits l
    where c.starts_at < l.next_day and c.starts_at <= p_as_of
      and (c.ends_at is null or c.ends_at > l.first_at)
      and (c.cancelled_at is null or c.cancelled_at > l.first_at)
      and not exists (select from evidence e where e.campaign_id = v.campaign_id)
      and not exists (select from observations h where h.version_id = v.id)
  ), terms as (
    select distinct e.campaign_id, e.id, e.standard_minimum_fils, e.premium_minimum_fils, e.scratch_seconds
    from evidence e
  ), choice as (
    select t.*, count(*) over () as options,
      case when p_amount_fils >= t.premium_minimum_fils then 'premium'
        when p_amount_fils >= t.standard_minimum_fils then 'standard' end as tier
    from terms t
  ), availability as (
    select case
      when e.witnessed_tier = t.tier then 'available'
      when e.policy_id is null then 'history_unavailable'
      else private.scr05b_stock_at(e.id, t.tier, e.at, p, e.release_unrevealed_stock)
    end as state
    from choice t join evidence e on t.campaign_id = e.campaign_id
    left join private.scr05a_policy p on p.id = e.policy_id
    where t.options = 1 and t.tier is not null
  )
  select t.campaign_id, t.id, t.scratch_seconds, t.tier, case
    when exists (select from choice c where c.campaign_id <> t.campaign_id) then 'ambiguous_purchase_campaign'
    when t.options <> 1 then 'ambiguous_purchase_rules'
    when exists (select from unproven) then 'history_unavailable'
    when t.tier is null then 'ineligible'
    when exists (select from availability where state in ('available','renewable')) then 'eligible'
    when exists (select from availability where state = 'history_unavailable') then 'history_unavailable'
    else 'historical_stock_stopped' end
  from choice t
  limit 1;
$$;

create function private.scr05b_issue_previous_internal(p_actor uuid, p_actor_session uuid, p_receipt text,
  p_purchase_local timestamp without time zone, p_purchase_date date, p_amount_fils integer, p_browser text)
returns jsonb language plpgsql set search_path = '' as $$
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
  day_evidence record;
  local_today date;
  scratch_seconds integer;
  slot_id uuid;
  definition_id uuid;
  issue_kind text;
begin
  perform private.scr03_require_actor(p_actor, p_actor_session, 'issue');
  if receipt is null or num_nonnulls(purchased_at, p_purchase_date) <> 1
    or (purchased_at is not null and not isfinite(purchased_at))
    or (p_purchase_date is not null and not isfinite(p_purchase_date))
    or p_amount_fils is null or p_amount_fils < 0
    or p_browser is null or p_browser !~ '^[a-f0-9]{64}$'
    or p_purchase_local is distinct from purchased_at at time zone 'Asia/Amman'
  then raise invalid_parameter_value; end if;

  browser_key := extensions.digest(p_browser, 'sha256');
  perform pg_advisory_xact_lock(hashtextextended('scratch-and-win:receipt:' || receipt, 0));
  select * into invoice from public.invoices where receipt_key = receipt collate "C";
  if found then
    select * into context from private.scr03_issuance_context where invoice_id = invoice.id;
    if not found or invoice.net_amount_fils <> p_amount_fils
      or (p_purchase_date is null and invoice.purchased_at is distinct from purchased_at)
      or (p_purchase_date is not null and p_purchase_date is distinct from
        coalesce(invoice.purchased_on, (invoice.purchased_at at time zone 'Asia/Amman')::date))
      or invoice.recorded_by <> p_actor or context.issuer_browser <> browser_key
    then return jsonb_build_object('status', 'duplicate_invoice'); end if;
    select * into strict campaign from public.campaigns where id = invoice.campaign_id for update;
    select * into card from public.cards where invoice_id = invoice.id;
    if not found then return jsonb_build_object('status', 'duplicate_invoice'); end if;
    card := private.scr03_expire(card, campaign, clock_timestamp());
    return private.scr03_issued_result(card);
  end if;

  if p_purchase_date is null then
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
    select p.*, count(*) over () as candidate_count into proof from private.scr05b_campaign_at(purchased_at) p limit 1;
    if proof.candidate_count is distinct from 1::bigint or proof.proven is distinct from true
      or (proof.campaign_id = any(locked_campaigns)) is distinct from true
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
    scratch_seconds := policy.scratch_seconds;
  else
    operation_time := clock_timestamp();
    local_today := (operation_time at time zone 'Asia/Amman')::date;
    if p_purchase_date > local_today then return jsonb_build_object('status', 'purchase_in_future'); end if;
    if p_purchase_date < local_today - 7 then return jsonb_build_object('status', 'purchase_too_old'); end if;

    -- Serialize with draws and lifecycle changes. The second proof also detects
    -- newly committed campaigns, so an unlocked candidate cannot receive stock.
    select * into day_evidence from private.scr05b_day_proof(p_purchase_date, operation_time, p_amount_fils);
    if not found then return jsonb_build_object('status', 'history_unavailable'); end if;
    if day_evidence.status <> 'eligible' then return jsonb_build_object('status', day_evidence.status); end if;
    select * into strict campaign from public.campaigns where id = day_evidence.campaign_id for update;
    operation_time := clock_timestamp();
    if p_purchase_date < (operation_time at time zone 'Asia/Amman')::date - 7
    then return jsonb_build_object('status', 'purchase_too_old'); end if;
    select * into day_evidence from private.scr05b_day_proof(p_purchase_date, operation_time, p_amount_fils);
    if not found then return jsonb_build_object('status', 'history_unavailable'); end if;
    if day_evidence.status <> 'eligible' then return jsonb_build_object('status', day_evidence.status); end if;
    if campaign.id <> day_evidence.campaign_id then return jsonb_build_object('status', 'history_unavailable'); end if;
    select * into strict rules from public.campaign_versions where id = day_evidence.version_id;
    eligible_tier := day_evidence.tier;
    scratch_seconds := day_evidence.scratch_seconds;
  end if;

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

  insert into public.invoices (campaign_id, receipt_number, net_amount_fils, recorded_by, recorded_at, purchased_at, purchased_on)
  values (campaign.id, receipt, p_amount_fils, p_actor, operation_time, purchased_at, p_purchase_date) returning * into invoice;
  insert into public.cards (invoice_id, campaign_id, campaign_version_id, prize_definition_id, prize_slot_id,
    issued_by, issued_at, scratch_expires_at, issue_kind)
  values (invoice.id, campaign.id, rules.id, definition_id, slot_id, p_actor, operation_time,
    operation_time + make_interval(secs => scratch_seconds), issue_kind) returning * into card;
  insert into private.scr03_issuance_context (invoice_id, version_id, issuer_browser, open_hash, redeem_hash)
  values (invoice.id, rules.id, browser_key, extensions.digest(private.scr03_token(card.id, 'open'), 'sha256'),
    extensions.digest(private.scr03_token(card.id, 'redeem'), 'sha256'));
  insert into public.audit_events (actor_id, action, details, created_at)
  values (p_actor, 'card.issued', jsonb_build_object('card_id', card.id, 'invoice_id', invoice.id,
    'receipt_key', receipt, 'campaign_id', campaign.id, 'version_id', rules.id, 'policy_id', policy.id,
    'tier', eligible_tier, 'issue_kind', issue_kind, 'purchased_at', purchased_at, 'purchased_on', p_purchase_date, 'issued_at', operation_time,
    'prize_definition_id', definition_id), operation_time);
  if slot_id is not null then perform private.scr03_stock_alerts(rules, eligible_tier); end if;
  return private.scr03_issued_result(card);
end;
$$;

revoke all on function private.scr05b_day_proof(date,timestamptz,integer),
  private.scr05b_issue_previous_internal(uuid,uuid,text,timestamp without time zone,date,integer,text)
  from public, anon, authenticated, service_role;

create or replace function public.scr05b_issue_previous(p_actor uuid, p_actor_session uuid, p_receipt text,
  p_purchase_local timestamp without time zone, p_amount_fils integer, p_browser text)
returns jsonb language sql security definer set search_path = '' as $$
  select private.scr05b_issue_previous_internal(p_actor,p_actor_session,p_receipt,p_purchase_local,null,p_amount_fils,p_browser);
$$;

create function public.scr05b_issue_previous_date(p_actor uuid, p_actor_session uuid, p_receipt text,
  p_purchase_date date, p_amount_fils integer, p_browser text)
returns jsonb language sql security definer set search_path = '' as $$
  select private.scr05b_issue_previous_internal(p_actor,p_actor_session,p_receipt,null,p_purchase_date,p_amount_fils,p_browser);
$$;
revoke all on function public.scr05b_issue_previous_date(uuid,uuid,text,date,integer,text)
  from public, anon, authenticated, service_role;
grant execute on function public.scr05b_issue_previous_date(uuid,uuid,text,date,integer,text) to service_role;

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
      prize.tier, i.purchased_at, i.purchased_on, i.receipt_number as issue_receipt, i.net_amount_fils as issue_amount_fils,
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
