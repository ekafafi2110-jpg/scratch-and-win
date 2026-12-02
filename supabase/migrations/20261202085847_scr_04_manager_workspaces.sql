-- Manager drafts are separate from the immutable versions consumed by SCR-03.
create table public.campaign_drafts (
  draft_key text primary key,
  campaign_id uuid unique references public.campaigns (id),
  revision uuid not null default gen_random_uuid(),
  base_version integer not null,
  content jsonb not null check (jsonb_typeof(content) = 'object'),
  updated_at timestamptz not null default now(),
  check (draft_key = coalesce(campaign_id::text, 'new'))
);
alter table public.campaign_drafts enable row level security;
revoke all on public.campaign_drafts from public, anon, authenticated, service_role;
grant select on public.campaign_drafts to authenticated;
create policy manager_read on public.campaign_drafts for select to authenticated
  using ((select private.is_manager()));

create function public.scr04_save_draft(
  p_actor uuid, p_actor_session uuid, p_campaign uuid, p_revision uuid,
  p_base_version integer, p_content jsonb
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  key text := coalesce(p_campaign::text, 'new');
  saved uuid;
  latest integer := 0;
begin
  perform private.require_manager(p_actor, p_actor_session);
  perform pg_advisory_xact_lock(hashtextextended('scratch-and-win:draft:' || key, 0));
  if p_campaign is not null then
    perform 1 from public.campaigns where id = p_campaign for update;
    if not found then raise no_data_found; end if;
    select coalesce(max(version), 0) into latest from public.campaign_versions where campaign_id = p_campaign;
  end if;
  if latest is distinct from p_base_version then
    raise serialization_failure using message = 'Campaign version changed';
  end if;
  if p_revision is null then
    insert into public.campaign_drafts (draft_key, campaign_id, base_version, content)
    values (key, p_campaign, latest, p_content) on conflict do nothing returning revision into saved;
  else
    update public.campaign_drafts set content = p_content, revision = gen_random_uuid(),
      base_version = latest, updated_at = clock_timestamp()
    where draft_key = key and revision = p_revision returning revision into saved;
  end if;
  if saved is null then raise serialization_failure using message = 'Campaign draft changed'; end if;
  return saved;
end;
$$;

create function public.scr04_publish_draft(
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
    or (select sum((a.item->>'quantity')::bigint + (a.item->>'reserve_quantity')::bigint)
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
      'release_unrevealed_stock', (settings->>'releaseUnrevealedStock')::boolean
    )
  );
  delete from public.campaign_drafts where draft_key = key;
  -- Keep reusable prize definitions, including those left out of the published batch.
  insert into public.campaign_drafts (draft_key, campaign_id, base_version, content)
  values (result->>'campaign_id', (result->>'campaign_id')::uuid, (result->>'version')::integer, content);
  return result;
end;
$$;

create function public.scr04_register_staff(
  p_actor uuid, p_actor_session uuid, p_target uuid, p_username text, p_display_name text,
  p_can_issue boolean, p_can_redeem boolean
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_actor is null then raise insufficient_privilege; end if;
  perform public.scr02_register_account(p_target, p_username, p_actor, p_actor_session, p_display_name);
  if p_can_issue or p_can_redeem then
    perform public.scr02_update_staff(p_actor, p_actor_session, p_target, null, p_can_issue, p_can_redeem);
  end if;
end;
$$;

create function public.scr04_edit_staff(
  p_actor uuid, p_actor_session uuid, p_target uuid, p_active boolean default null,
  p_can_issue boolean default null, p_can_redeem boolean default null,
  p_display_name text default null, p_username text default null
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.scr02_update_staff(
    p_actor, p_actor_session, p_target, p_active, p_can_issue, p_can_redeem, p_display_name
  );
  if p_username is not null then
    update public.profiles set username = p_username where id = p_target and username <> p_username;
    if found then
      insert into public.audit_events (actor_id, subject_id, action, details)
      values (p_actor, p_target, 'staff.username_changed', jsonb_build_object('username', p_username));
    end if;
  end if;
end;
$$;

revoke all on function
  public.scr04_save_draft(uuid, uuid, uuid, uuid, integer, jsonb),
  public.scr04_publish_draft(uuid, uuid, uuid, uuid),
  public.scr04_register_staff(uuid, uuid, uuid, text, text, boolean, boolean),
  public.scr04_edit_staff(uuid, uuid, uuid, boolean, boolean, boolean, text, text)
from public, anon, authenticated, service_role;
grant execute on function
  public.scr04_save_draft(uuid, uuid, uuid, uuid, integer, jsonb),
  public.scr04_publish_draft(uuid, uuid, uuid, uuid),
  public.scr04_register_staff(uuid, uuid, uuid, text, text, boolean, boolean),
  public.scr04_edit_staff(uuid, uuid, uuid, boolean, boolean, boolean, text, text)
to service_role;

-- Time-based display states remain current between SCR-03 sweeps.
create function private.scr04_card_state(p_card public.cards, p_now timestamptz)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_card.status = 'issued' and p_card.scratch_expires_at <= p_now then 'expired'
    when p_card.status = 'revealed' and p_card.redeem_expires_at <= p_now then 'expired'
    when p_card.status = 'cancelled' then 'expired'
    else p_card.status
  end;
$$;
revoke all on function private.scr04_card_state(public.cards, timestamptz) from public, anon, authenticated, service_role;
grant execute on function private.scr04_card_state(public.cards, timestamptz) to authenticated;

create index cards_issued_at_idx on public.cards (issued_at desc, id desc);
create index redemptions_redeemed_at_idx on public.redemptions (redeemed_at desc, card_id desc);

create function public.scr04_dashboard()
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  report jsonb;
  local_today date := (now() at time zone 'Asia/Amman')::date;
begin
  if not private.is_manager() then raise insufficient_privilege; end if;
  with stats as (
    select count(*) as issued, count(*) filter (where status = 'redeemed') as redeemed,
      count(*) filter (where state = 'issued') as unused,
      count(*) filter (where state = 'revealed') as pending,
      count(*) filter (where state = 'expired') as closed
    from public.cards c cross join lateral (select private.scr04_card_state(c, now()) as state) s
  ), recent as (
    select (issued_at at time zone 'Asia/Amman')::date as day, count(*) as issued
    from public.cards
    where issued_at >= ((local_today - 6)::timestamp at time zone 'Asia/Amman')
      and issued_at <= now()
    group by 1
  )
  select jsonb_build_object(
    'issued', issued, 'redeemed', redeemed, 'unused', unused, 'pending', pending, 'closed', closed,
    'redemptionRate', coalesce(round(100.0 * redeemed / nullif(issued, 0), 1), 0),
    'activity', (select jsonb_agg(jsonb_build_object('day', local_today - n, 'issued', coalesce(r.issued, 0))
      order by n) from generate_series(0, 6) n left join recent r on r.day = local_today - n)
  ) into report from stats;
  return report;
end;
$$;

create function public.scr04_ledger(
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
      c.issued_at, i.receipt_number as issue_receipt, i.net_amount_fils as issue_amount_fils,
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

revoke all on function public.scr04_dashboard(), public.scr04_ledger(text, date, date, text, integer, integer, timestamptz)
from public, anon, authenticated, service_role;
grant execute on function public.scr04_dashboard(), public.scr04_ledger(text, date, date, text, integer, integer, timestamptz)
to authenticated;

-- Reconstruct a draft for campaigns created by SCR-03 before this workspace existed.
create function public.scr04_campaign_seed(p_campaign uuid)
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
    join public.prize_slots s on s.prize_definition_id = d.id group by d.id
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

revoke all on function public.scr04_campaign_seed(uuid) from public, anon, authenticated, service_role;
grant execute on function public.scr04_campaign_seed(uuid) to authenticated;
