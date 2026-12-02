-- Resolve an invoice's original campaign before looking for the currently active campaign.
-- The engine still owns authorization, duplicate handling, browser checks and allocation.
create function public.scr05_issue(
  p_actor uuid, p_actor_session uuid, p_receipt text, p_amount_fils integer,
  p_browser text, p_recover_only boolean
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  receipt text := private.scr03_receipt_key(p_receipt);
  campaign_id uuid;
  request_time timestamptz;
begin
  perform private.scr03_require_actor(p_actor, p_actor_session, 'issue');
  perform pg_advisory_xact_lock(hashtextextended('scratch-and-win:receipt:' || receipt, 0));
  select i.campaign_id into campaign_id from public.invoices i where i.receipt_key = receipt collate "C";

  if campaign_id is null then
    if p_recover_only then return jsonb_build_object('status', 'no_existing_card'); end if;
    request_time := clock_timestamp();
    select c.id into campaign_id from public.campaigns c
    where not c.issuance_paused and c.cancelled_at is null
      and private.scr03_is_scheduled(c, request_time)
      and exists (select 1 from public.campaign_versions v where v.campaign_id = c.id and v.created_at <= request_time);
    if campaign_id is null then return jsonb_build_object('status', 'campaign_unavailable'); end if;
  end if;

  return public.scr03_issue(p_actor, p_actor_session, campaign_id, p_receipt, p_amount_fils, p_browser);
end;
$$;

create function public.scr05_customer(p_token text, p_browser text, p_signed_in boolean, p_progress integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := public.scr03_customer(p_token, p_browser, p_signed_in, p_progress);
  card_tier text;
begin
  if result->>'status' in ('issued', 'revealed') then
    select p.tier into strict card_tier
    from private.scr03_issuance_context x
    join public.cards c on c.invoice_id = x.invoice_id
    join public.prize_definitions p on p.id = c.prize_definition_id
    where x.open_hash = extensions.digest(p_token, 'sha256');
    result := result || jsonb_build_object('tier', card_tier);
  end if;
  return result;
end;
$$;

create function public.scr05_redeem(
  p_actor uuid, p_actor_session uuid, p_token text, p_confirm boolean, p_receipt text,
  p_eligible_fils integer, p_purchase_fils integer
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := public.scr03_redeem(p_actor, p_actor_session, p_token, p_confirm, p_receipt, p_eligible_fils, p_purchase_fils);
  prize record;
begin
  if result->>'status' = 'redeemable' then
    select c.redeem_expires_at, p.tier, p.value_fils, p.discount_basis_points, p.image_path
    into strict prize
    from private.scr03_issuance_context x
    join public.cards c on c.invoice_id = x.invoice_id
    join public.prize_definitions p on p.id = c.prize_definition_id
    where x.redeem_hash = extensions.digest(p_token, 'sha256');
    result := result || jsonb_build_object('redeem_expires_at', prize.redeem_expires_at, 'tier', prize.tier,
      'value_fils', prize.value_fils, 'discount_basis_points', prize.discount_basis_points, 'image_path', prize.image_path);
  end if;
  return result;
end;
$$;

revoke all on function public.scr05_issue(uuid, uuid, text, integer, text, boolean) from public, anon, authenticated;
revoke all on function public.scr05_customer(text, text, boolean, integer) from public, anon, authenticated;
revoke all on function public.scr05_redeem(uuid, uuid, text, boolean, text, integer, integer) from public, anon, authenticated;
grant execute on function public.scr05_issue(uuid, uuid, text, integer, text, boolean) to service_role;
grant execute on function public.scr05_customer(text, text, boolean, integer) to service_role;
grant execute on function public.scr05_redeem(uuid, uuid, text, boolean, text, integer, integer) to service_role;
