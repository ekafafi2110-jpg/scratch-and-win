-- Add reporting RPCs. Earlier clients keep their existing read contracts.
create function public.scr05c_dashboard(p_campaign uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  report jsonb;
  local_today date := (now() at time zone 'Asia/Amman')::date;
begin
  if not private.is_manager() then raise insufficient_privilege; end if;
  with stats as (
    select count(*) as issued, count(*) filter (where status = 'redeemed') as redeemed,
      count(*) filter (where c.issue_kind = 'exceptional' or e.id is not null) as exceptional,
      count(*) filter (where state = 'issued') as unused,
      count(*) filter (where state = 'revealed') as pending,
      count(*) filter (where state = 'expired') as closed
    from public.cards c
    left join public.entitlement_incidents e on e.invoice_id = c.invoice_id
    cross join lateral (select private.scr04_card_state(c, now()) as state) s
    where p_campaign is null or c.campaign_id = p_campaign
  ), recent as (
    select (issued_at at time zone 'Asia/Amman')::date as day, count(*) as issued
    from public.cards
    where issued_at >= ((local_today - 6)::timestamp at time zone 'Asia/Amman')
      and issued_at <= now() and (p_campaign is null or campaign_id = p_campaign)
    group by 1
  )
  select jsonb_build_object(
    'issued', issued, 'redeemed', redeemed, 'unused', unused, 'pending', pending, 'closed', closed,
    'exceptional', exceptional,
    'redemptionRate', coalesce(round(100.0 * redeemed / nullif(issued, 0), 1), 0),
    'activity', (select jsonb_agg(jsonb_build_object('day', local_today - n, 'issued', coalesce(r.issued, 0))
      order by n) from generate_series(0, 6) n left join recent r on r.day = local_today - n)
  ) into report from stats;
  return report;
end;
$$;

create function public.scr05c_ledger(
  p_mode text, p_from date, p_to date, p_search text, p_offset integer, p_limit integer,
  p_campaign uuid, p_card_status text, p_issue_class text, p_as_of timestamptz default now()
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
    or (p_card_status is not null and p_card_status not in ('issued','revealed','redeemed','expired','cancelled'))
    or (p_issue_class is not null and p_issue_class not in ('ordinary','exceptional'))
    or p_search is null or char_length(p_search) > 128 or p_as_of is null or p_as_of > now()
  then raise invalid_parameter_value; end if;

  with scoped as (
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
      and (p_campaign is null or c.campaign_id = p_campaign)
      and (p_issue_class is null or (p_issue_class = 'exceptional') = (c.issue_kind = 'exceptional' or e.id is not null))
      and ((p_mode = 'issues' and c.issued_at >= starts and c.issued_at < ends)
        or (p_mode = 'redemptions' and r.redeemed_at >= starts and r.redeemed_at < ends))
      and (p_search = '' or
        strpos(lower(concat_ws(chr(31), c.id::text, campaign.name, i.receipt_number, r.receipt_number,
          issuer.display_name, issuer.username, redeemer.display_name, redeemer.username)), lower(p_search)) > 0)
  ), matches as materialized (
    select * from scoped s where p_card_status is null
      or case when s.original_status = 'cancelled' then 'cancelled' else s.status end = p_card_status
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

revoke all on function public.scr05c_dashboard(uuid), public.scr05c_ledger(text,date,date,text,integer,integer,uuid,text,text,timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.scr05c_dashboard(uuid), public.scr05c_ledger(text,date,date,text,integer,integer,uuid,text,text,timestamptz) to authenticated;
