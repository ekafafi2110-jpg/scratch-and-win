-- Existing profiles can keep NULL until the manager supplies a name.
alter table public.profiles
  add column display_name text constraint profiles_display_name_check check (
    char_length(display_name) between 1 and 100
    and display_name !~ '^[[:space:]]|[[:space:]]$|[[:cntrl:]]'
  );

grant select (display_name) on public.profiles to authenticated;

alter table public.prize_definitions
  add column cost_fils integer constraint prize_definitions_cost_fils_check check (
    cost_fils >= 0 and kind = 'free_item'
    or cost_fils is null
  );

-- Replace the old signatures so RPC callers cannot skip the new registration check.
drop function public.scr02_register_account(uuid, text, uuid, uuid);
drop function public.scr02_update_staff(uuid, uuid, uuid, boolean, boolean, boolean);

create function public.scr02_register_account(
  p_target uuid, p_username text, p_actor uuid default null, p_actor_session uuid default null,
  p_display_name text default null
)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  account_role text;
  internal_email text;
begin
  if p_actor is null then
    -- Serialize first-manager initialization without restricting future schema evolution.
    perform pg_advisory_xact_lock(hashtextextended('scratch-and-win:first-manager', 0));
    if exists (select 1 from public.profiles where role = 'manager') then
      raise unique_violation using message = 'Initial manager already exists';
    end if;
    account_role := 'manager';
  else
    perform private.require_manager(p_actor, p_actor_session);
    if p_display_name is null then
      raise check_violation using message = 'Employee display name required';
    end if;
    account_role := 'employee';
  end if;

  select u.email into strict internal_email from auth.users as u where u.id = p_target;
  insert into public.profiles (id, username, display_name, login_email, role, must_change_password)
  values (p_target, p_username, p_display_name, internal_email, account_role, account_role = 'employee');

  if account_role = 'employee' then
    insert into public.staff_permissions (profile_id) values (p_target);
  end if;

  insert into public.audit_events (actor_id, subject_id, action)
  values (coalesce(p_actor, p_target), p_target,
    case when account_role = 'manager' then 'manager.bootstrapped' else 'staff.created' end);
end;
$$;

create function public.scr02_update_staff(
  p_actor uuid, p_actor_session uuid, p_target uuid, p_active boolean default null,
  p_can_issue boolean default null, p_can_redeem boolean default null,
  p_display_name text default null
)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  previous_active boolean;
  permissions public.staff_permissions%rowtype;
begin
  perform private.require_manager(p_actor, p_actor_session);

  select p.active into strict previous_active
  from public.profiles as p where p.id = p_target and p.role = 'employee' for update;

  update public.profiles
  set active = coalesce(p_active, active),
      display_name = coalesce(p_display_name, display_name),
      session_valid_after = case when p_active <> previous_active then clock_timestamp() else session_valid_after end
  where id = p_target and (p_active <> previous_active or p_display_name is not null);

  update public.staff_permissions
  set can_issue = coalesce(p_can_issue, can_issue), can_redeem = coalesce(p_can_redeem, can_redeem)
  where profile_id = p_target returning * into strict permissions;

  insert into public.audit_events (actor_id, subject_id, action, details)
  values (p_actor, p_target, 'staff.updated', jsonb_build_object(
    'active', coalesce(p_active, previous_active),
    'can_issue', permissions.can_issue, 'can_redeem', permissions.can_redeem
  ));
end;
$$;

revoke all on function
  public.scr02_register_account(uuid, text, uuid, uuid, text),
  public.scr02_update_staff(uuid, uuid, uuid, boolean, boolean, boolean, text)
from public, anon, authenticated, service_role;

grant execute on function
  public.scr02_register_account(uuid, text, uuid, uuid, text),
  public.scr02_update_staff(uuid, uuid, uuid, boolean, boolean, boolean, text)
to service_role;
