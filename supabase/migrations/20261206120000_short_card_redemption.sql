-- Match the eight characters already shown in the manager ledger. Keep the
-- index non-unique so existing cards and future collisions require no rewrites.
create index cards_short_number_idx on public.cards ((left(id::text, 8)));

create or replace function public.scr05_customer(p_token text, p_browser text, p_signed_in boolean, p_progress integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := public.scr03_customer(p_token, p_browser, p_signed_in, p_progress);
  card_info record;
begin
  if result->>'status' in ('issued', 'revealed') then
    select c.id, p.tier into strict card_info
    from private.scr03_issuance_context x
    join public.cards c on c.invoice_id = x.invoice_id
    join public.prize_definitions p on p.id = c.prize_definition_id
    where x.open_hash = extensions.digest(p_token, 'sha256');
    result := result || jsonb_build_object('tier', card_info.tier);
    if result->>'status' = 'revealed' then
      result := result || jsonb_build_object('card_number', upper(left(card_info.id::text, 8)));
    end if;
  end if;
  return result;
end;
$$;

create function public.scr06_redeem_card_number(
  p_actor uuid, p_actor_session uuid, p_card_number text, p_confirm boolean, p_receipt text,
  p_eligible_fils integer, p_purchase_fils integer
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  card_number text := lower(btrim(p_card_number));
  matches uuid[];
begin
  perform private.scr03_require_actor(p_actor, p_actor_session, 'redeem');
  if card_number is null or card_number !~ '^[a-f0-9]{8}$' then
    raise invalid_parameter_value using message = 'Invalid short card number';
  end if;

  -- Count every match regardless of card state. Never choose among collisions.
  select array(select id from public.cards where left(id::text, 8) = card_number limit 2) into matches;
  if cardinality(matches) = 0 then return jsonb_build_object('status', 'card_number_not_found'); end if;
  if cardinality(matches) > 1 then return jsonb_build_object('status', 'ambiguous_card_number'); end if;

  return public.scr05_redeem(p_actor, p_actor_session, private.scr03_token(matches[1], 'redeem'),
    p_confirm, p_receipt, p_eligible_fils, p_purchase_fils);
end;
$$;

revoke all on function public.scr06_redeem_card_number(uuid, uuid, text, boolean, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.scr06_redeem_card_number(uuid, uuid, text, boolean, text, integer, integer)
  to service_role;
