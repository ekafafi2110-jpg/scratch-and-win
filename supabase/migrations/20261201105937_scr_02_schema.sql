create schema private;
revoke all on schema private from public;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete restrict,
  username text not null unique check (
    char_length(username) between 3 and 32 and username = lower(btrim(username))
  ),
  login_email text not null unique,
  role text not null check (role in ('manager', 'employee')),
  active boolean not null default true,
  must_change_password boolean not null default false,
  credentials_ready boolean not null default true,
  credential_operation uuid,
  session_valid_after timestamptz not null default '-infinity',
  created_at timestamptz not null default now()
);

create table public.staff_permissions (
  profile_id uuid primary key references public.profiles (id) on delete restrict,
  can_issue boolean not null default false,
  can_redeem boolean not null default false
);

create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  check (ends_at is null or (starts_at is not null and ends_at > starts_at))
);

create table public.campaign_versions (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns (id),
  version integer not null check (version > 0),
  standard_minimum_fils integer not null default 5000 check (standard_minimum_fils > 0),
  premium_minimum_fils integer not null default 10000 check (premium_minimum_fils > standard_minimum_fils),
  scratch_threshold_basis_points integer not null default 6000
    check (scratch_threshold_basis_points between 1 and 10000),
  scratch_valid_for_seconds integer not null check (scratch_valid_for_seconds > 0),
  redeem_valid_for_seconds integer not null default 604800 check (redeem_valid_for_seconds > 0),
  stock_warning_percent integer not null default 20 check (stock_warning_percent between 1 and 100),
  stock_critical_percent integer not null default 10 check (stock_critical_percent between 1 and stock_warning_percent),
  created_at timestamptz not null default now(),
  unique (campaign_id, version),
  unique (id, campaign_id)
);

create table public.prize_definitions (
  id uuid primary key default gen_random_uuid(),
  campaign_version_id uuid not null references public.campaign_versions (id),
  tier text not null check (tier in ('standard', 'premium')),
  name text not null check (btrim(name) <> ''),
  kind text not null check (kind in ('voucher', 'percentage_discount', 'free_item')),
  value_fils integer check (value_fils > 0),
  discount_basis_points integer check (discount_basis_points between 1 and 10000),
  image_path text check (btrim(image_path) <> ''),
  unique (id, campaign_version_id),
  check (
    (kind = 'voucher' and value_fils is not null and discount_basis_points is null)
    or (kind = 'percentage_discount' and discount_basis_points is not null and value_fils is null)
    or (kind = 'free_item' and value_fils is null and discount_basis_points is null)
  )
);
create index prize_definitions_version_idx on public.prize_definitions (campaign_version_id);

create table public.prize_slots (
  id uuid primary key default gen_random_uuid(),
  prize_definition_id uuid not null references public.prize_definitions (id),
  ordinal integer not null check (ordinal > 0),
  is_reserve boolean not null default false,
  unique (prize_definition_id, ordinal),
  unique (id, prize_definition_id)
);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns (id),
  receipt_number text not null,
  receipt_key text generated always as (upper(btrim(receipt_number, E' \t\r\n') collate "C")) stored
    unique check (char_length(receipt_key) between 1 and 128),
  net_amount_fils integer not null check (net_amount_fils >= 0),
  recorded_by uuid not null references public.profiles (id),
  recorded_at timestamptz not null default now(),
  unique (id, campaign_id)
);
create index invoices_campaign_idx on public.invoices (campaign_id);
create index invoices_recorded_by_idx on public.invoices (recorded_by);

create table public.cards (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null unique,
  campaign_id uuid not null,
  campaign_version_id uuid not null,
  prize_definition_id uuid not null,
  prize_slot_id uuid not null,
  issued_by uuid not null references public.profiles (id),
  issued_at timestamptz not null default now(),
  scratch_expires_at timestamptz not null check (scratch_expires_at > issued_at),
  status text not null default 'issued' check (status in ('issued', 'revealed', 'redeemed', 'expired', 'cancelled')),
  revealed_at timestamptz check (revealed_at >= issued_at and revealed_at < scratch_expires_at),
  redeem_expires_at timestamptz check (redeem_expires_at > revealed_at),
  slot_released_at timestamptz check (slot_released_at >= issued_at),
  foreign key (invoice_id, campaign_id) references public.invoices (id, campaign_id),
  foreign key (campaign_version_id, campaign_id) references public.campaign_versions (id, campaign_id),
  foreign key (prize_definition_id, campaign_version_id) references public.prize_definitions (id, campaign_version_id),
  foreign key (prize_slot_id, prize_definition_id) references public.prize_slots (id, prize_definition_id),
  check ((revealed_at is null) = (redeem_expires_at is null)),
  check (status not in ('revealed', 'redeemed') or revealed_at is not null),
  check (status not in ('issued', 'cancelled') or revealed_at is null),
  check (slot_released_at is null or (status in ('expired', 'cancelled') and revealed_at is null))
);
create unique index cards_occupied_slot_idx on public.cards (prize_slot_id) where slot_released_at is null;
create index cards_campaign_version_idx on public.cards (campaign_version_id, campaign_id);
create index cards_prize_definition_idx on public.cards (prize_definition_id, campaign_version_id);
create index cards_prize_slot_idx on public.cards (prize_slot_id, prize_definition_id);
create index cards_issued_by_idx on public.cards (issued_by);

create table public.redemptions (
  id uuid primary key default gen_random_uuid(),
  card_id uuid not null unique references public.cards (id),
  redeemed_by uuid not null references public.profiles (id),
  receipt_number text,
  receipt_key text generated always as (upper(btrim(receipt_number, E' \t\r\n') collate "C")) stored
    unique check (char_length(receipt_key) between 1 and 128),
  applied_amount_fils integer check (applied_amount_fils >= 0),
  redeemed_at timestamptz not null default now(),
  check (coalesce(applied_amount_fils, 0) = 0 or receipt_number is not null)
);
create index redemptions_redeemed_by_idx on public.redemptions (redeemed_by);

create table public.audit_events (
  id bigint generated always as identity primary key,
  actor_id uuid references public.profiles (id),
  subject_id uuid references public.profiles (id),
  action text not null check (btrim(action) <> ''),
  details jsonb not null default '{}' check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default now()
);
create index audit_events_actor_idx on public.audit_events (actor_id);
create index audit_events_subject_idx on public.audit_events (subject_id);

create table public.alerts (
  id uuid primary key default gen_random_uuid(),
  campaign_version_id uuid not null references public.campaign_versions (id),
  tier text check (tier in ('standard', 'premium')),
  kind text not null check (btrim(kind) <> ''),
  created_at timestamptz not null default now(),
  resolved_at timestamptz check (resolved_at >= created_at)
);
create index alerts_campaign_version_idx on public.alerts (campaign_version_id);

create table public.entitlement_incidents (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices (id),
  reason text not null check (reason in ('stock_exhausted', 'service_unavailable')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz check (resolved_at >= created_at),
  resolved_by uuid references public.profiles (id),
  check ((resolved_at is null) = (resolved_by is null))
);
create index entitlement_incidents_invoice_idx on public.entitlement_incidents (invoice_id);
create index entitlement_incidents_resolved_by_idx on public.entitlement_incidents (resolved_by);

create function private.reject_record_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = '55000', message = 'This record is append-only';
end;
$$;

create trigger immutable_campaign_versions
before update or delete or truncate on public.campaign_versions
for each statement execute function private.reject_record_mutation();

create trigger immutable_prize_definitions
before update or delete or truncate on public.prize_definitions
for each statement execute function private.reject_record_mutation();

create trigger immutable_audit_events
before update or delete or truncate on public.audit_events
for each statement execute function private.reject_record_mutation();

create trigger immutable_card_snapshot
before update of invoice_id, campaign_id, campaign_version_id, prize_definition_id,
  prize_slot_id, issued_by, issued_at, scratch_expires_at on public.cards
for each statement execute function private.reject_record_mutation();
