-- The profile and Auth session are authoritative even while a JWT is still valid.
create function private.has_live_session(
  p_user_id uuid, p_session_id uuid, p_valid_after timestamptz
)
returns boolean
language sql stable
set search_path = ''
as $$
  select exists (
    select 1 from auth.sessions as s
    where s.id = p_session_id and s.user_id = p_user_id
      and s.created_at >= p_valid_after
      and (s.not_after is null or s.not_after > statement_timestamp())
  );
$$;

create function private.current_access()
returns table (
  user_id uuid, session_id uuid, role text, must_change_password boolean,
  can_issue boolean, can_redeem boolean
)
language sql stable security definer
set search_path = ''
as $$
  select p.id, jwt.session_id, p.role, p.must_change_password,
    not p.must_change_password and (p.role = 'manager' or coalesce(sp.can_issue, false)),
    not p.must_change_password and (p.role = 'manager' or coalesce(sp.can_redeem, false))
  from public.profiles as p
  left join public.staff_permissions as sp on sp.profile_id = p.id
  cross join (select (auth.jwt() ->> 'session_id')::uuid as session_id) as jwt
  where p.id = (select auth.uid()) and p.active and p.credentials_ready
    and p.credential_operation is null
    and private.has_live_session(p.id, jwt.session_id, p.session_valid_after);
$$;

create function private.is_manager()
returns boolean
language sql stable
set search_path = ''
as $$
  select exists (
    select 1 from private.current_access() as a
    where a.role = 'manager' and not a.must_change_password
  );
$$;

create function private.regular_profile_id()
returns uuid
language sql stable
set search_path = ''
as $$
  select a.user_id from private.current_access() as a where not a.must_change_password;
$$;

create function public.scr02_auth_context()
returns table (
  user_id uuid, session_id uuid, role text, must_change_password boolean,
  can_issue boolean, can_redeem boolean
)
language sql stable
set search_path = ''
as $$
  select * from private.current_access();
$$;

create function private.require_manager(p_actor uuid, p_actor_session uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.profiles as p
    where p.id = p_actor and p.role = 'manager' and p.active
      and p.credentials_ready and not p.must_change_password and p.credential_operation is null
      and private.has_live_session(p.id, p_actor_session, p.session_valid_after)
  ) then
    raise insufficient_privilege using message = 'Active manager required';
  end if;
end;
$$;

create function public.scr02_register_account(
  p_target uuid, p_username text, p_actor uuid default null, p_actor_session uuid default null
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
    account_role := 'employee';
  end if;

  select u.email into strict internal_email from auth.users as u where u.id = p_target;
  insert into public.profiles (id, username, login_email, role, must_change_password)
  values (p_target, p_username, internal_email, account_role, account_role = 'employee');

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
  p_can_issue boolean default null, p_can_redeem boolean default null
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

  if p_active is not null and p_active <> previous_active then
    update public.profiles set active = p_active, session_valid_after = clock_timestamp()
    where id = p_target;
  end if;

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

create function public.scr02_begin_credential_change(
  p_actor uuid, p_actor_session uuid, p_target uuid, p_reset boolean
)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  target public.profiles%rowtype;
  operation_id uuid := gen_random_uuid();
begin
  if p_reset then
    perform private.require_manager(p_actor, p_actor_session);
  elsif p_actor is distinct from p_target then
    raise insufficient_privilege using message = 'Password change requires the account owner';
  end if;

  select * into strict target from public.profiles
  where id = p_target and role = 'employee' for update;

  if target.credential_operation is not null then
    raise lock_not_available using message = 'A credential change is already in progress';
  end if;

  if not p_reset and not (
    target.active and target.credentials_ready and target.must_change_password
    and private.has_live_session(p_actor, p_actor_session, target.session_valid_after)
  ) then
    raise insufficient_privilege using message = 'Temporary-password session required';
  end if;

  update public.profiles
  set credential_operation = operation_id,
      credentials_ready = credentials_ready and not p_reset,
      must_change_password = true
  where id = p_target;

  if p_reset then
    insert into public.audit_events (actor_id, subject_id, action)
    values (p_actor, p_target, 'staff.password_reset_started');
  end if;

  return operation_id;
end;
$$;

create function public.scr02_finish_credential_change(
  p_actor uuid, p_target uuid, p_operation uuid, p_reset boolean, p_succeeded boolean
)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.profiles
  set credential_operation = null,
      credentials_ready = p_succeeded or not p_reset,
      must_change_password = p_reset or not p_succeeded,
      session_valid_after = case when p_succeeded then clock_timestamp() else session_valid_after end
  where id = p_target and role = 'employee' and credential_operation = p_operation;

  if not found then
    raise no_data_found using message = 'Credential operation no longer exists';
  end if;

  if p_succeeded then
    insert into public.audit_events (actor_id, subject_id, action)
    values (p_actor, p_target, case when p_reset then 'staff.password_reset' else 'staff.password_changed' end);
  end if;
end;
$$;

revoke all on all functions in schema private from public, anon, authenticated, service_role;
revoke all on function
  public.scr02_auth_context(),
  public.scr02_register_account(uuid, text, uuid, uuid),
  public.scr02_update_staff(uuid, uuid, uuid, boolean, boolean, boolean),
  public.scr02_begin_credential_change(uuid, uuid, uuid, boolean),
  public.scr02_finish_credential_change(uuid, uuid, uuid, boolean, boolean)
from public, anon, authenticated, service_role;

grant usage on schema private to authenticated;
grant execute on function private.current_access(), private.is_manager(), private.regular_profile_id() to authenticated;
grant execute on function public.scr02_auth_context() to authenticated;
grant execute on function
  public.scr02_register_account(uuid, text, uuid, uuid),
  public.scr02_update_staff(uuid, uuid, uuid, boolean, boolean, boolean),
  public.scr02_begin_credential_change(uuid, uuid, uuid, boolean),
  public.scr02_finish_credential_change(uuid, uuid, uuid, boolean, boolean)
to service_role;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'campaigns', 'campaign_versions', 'prize_definitions', 'prize_slots',
    'invoices', 'cards', 'redemptions', 'audit_events', 'alerts', 'entitlement_incidents'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', table_name);
    execute format('grant select on table public.%I to authenticated', table_name);
    execute format(
      'create policy manager_read on public.%I for select to authenticated using ((select private.is_manager()))',
      table_name
    );
  end loop;
end;
$$;

alter table public.profiles enable row level security;
alter table public.staff_permissions enable row level security;
revoke all on public.profiles, public.staff_permissions from public, anon, authenticated, service_role;
revoke all on sequence public.audit_events_id_seq from public, anon, authenticated, service_role;

grant select (id, username, role, active, must_change_password, created_at)
on public.profiles to authenticated;
grant select (id, username, login_email) on public.profiles to service_role;
grant select on public.staff_permissions to authenticated;

create policy profile_read on public.profiles for select to authenticated
using ((select private.is_manager()) or id = (select private.regular_profile_id()));

create policy permissions_read on public.staff_permissions for select to authenticated
using ((select private.is_manager()) or profile_id = (select private.regular_profile_id()));

insert into storage.buckets (id, name, public)
values ('prize-images', 'prize-images', false);

create policy manager_prize_images on storage.objects for all to authenticated
using (bucket_id = 'prize-images' and (select private.is_manager()))
with check (bucket_id = 'prize-images' and (select private.is_manager()));
