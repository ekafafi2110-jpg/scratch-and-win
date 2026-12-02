-- Only campaigns enabled for issuance reserve a schedule. The upper bound is
-- exclusive, matching SCR-03. NULL ends reserve the schedule indefinitely.
alter table public.campaigns
  add column cancelled_at timestamptz,
  add constraint cancelled_campaign_is_paused check (cancelled_at is null or issuance_paused),
  add constraint campaign_issuance_period_no_overlap
    exclude using gist (tstzrange(starts_at, ends_at, '[)') with &&)
    where (starts_at is not null and not issuance_paused);

create function private.scr04_guard_cancelled_campaign()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.cancelled_at is not null then
    if tg_op = 'DELETE' then
      raise object_not_in_prerequisite_state using message = 'Campaign is permanently cancelled';
    end if;
    if new.cancelled_at is distinct from old.cancelled_at or not new.issuance_paused then
      raise object_not_in_prerequisite_state using message = 'Campaign is permanently cancelled';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger scr04_guard_cancelled_campaign
before update or delete on public.campaigns
for each row execute function private.scr04_guard_cancelled_campaign();

create function private.scr04_guard_cancelled_campaign_version()
returns trigger language plpgsql set search_path = '' as $$
declare
  cancelled timestamptz;
begin
  select cancelled_at into cancelled from public.campaigns where id = new.campaign_id for update;
  if cancelled is not null then
    raise object_not_in_prerequisite_state using message = 'Campaign is permanently cancelled';
  end if;
  return new;
end;
$$;

create trigger scr04_guard_cancelled_campaign_version
before insert on public.campaign_versions
for each row execute function private.scr04_guard_cancelled_campaign_version();

create function public.scr04_cancel_campaign(
  p_actor uuid, p_actor_session uuid, p_campaign uuid, p_reason text
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  cancelled timestamptz;
begin
  perform private.scr03_require_actor(p_actor, p_actor_session, 'manager');
  if p_reason is null or char_length(btrim(p_reason)) not between 1 and 300 or p_reason ~ '[[:cntrl:]]' then
    raise invalid_parameter_value using message = 'Campaign cancellation requires a reason';
  end if;

  perform 1 from public.campaigns where id = p_campaign for update;
  if not found then raise no_data_found using message = 'Campaign not found'; end if;

  update public.campaigns set issuance_paused = true, cancelled_at = clock_timestamp()
  where id = p_campaign and cancelled_at is null
  returning cancelled_at into cancelled;
  if found then
    -- Keep SCR-03's historical issuance checks aware of the cancellation.
    insert into public.audit_events (actor_id, action, details, created_at)
    values (p_actor, 'campaign.issuance_changed',
      jsonb_build_object('campaign_id', p_campaign, 'paused', true, 'cancelled', true, 'reason', btrim(p_reason)),
      cancelled);
  end if;
end;
$$;

revoke all on function public.scr04_cancel_campaign(uuid, uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.scr04_cancel_campaign(uuid, uuid, uuid, text) to service_role;
