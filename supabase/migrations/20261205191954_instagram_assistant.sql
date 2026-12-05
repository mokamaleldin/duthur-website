-- Additive migration. No existing store tables are modified.
create table public.assistant_settings (
  id boolean primary key default true check (id),
  knowledge text not null default '' check (length(knowledge) <= 4000),
  auto_rules boolean not null default false,
  ai_enabled boolean not null default false
);
insert into public.assistant_settings (id) values (true);
create table public.assistant_messages (
  id uuid primary key default gen_random_uuid(),
  external_id text not null unique,
  sender_id text not null,
  received_at timestamptz not null,
  body text not null check (length(body) <= 2000),
  status text not null default 'pending' check (status in ('pending','sending','sent','review','uncertain')),
  reply text,
  replied_at timestamptz,
  created_at timestamptz not null default now()
);
create index assistant_messages_received_idx on public.assistant_messages(received_at desc);
create index assistant_messages_sender_idx on public.assistant_messages(sender_id, received_at desc);
create table public.assistant_usage (
  month date primary key,
  reserved_microusd bigint not null default 0 check (reserved_microusd >= 0),
  calls integer not null default 0
);
alter table public.assistant_settings enable row level security;
alter table public.assistant_messages enable row level security;
alter table public.assistant_usage enable row level security;
revoke all on public.assistant_settings, public.assistant_messages, public.assistant_usage from public, anon, authenticated;
grant select, update on public.assistant_settings to authenticated;
grant select on public.assistant_messages, public.assistant_usage to authenticated;
grant select, insert, update on public.assistant_settings, public.assistant_messages, public.assistant_usage to service_role;
create policy assistant_settings_admin on public.assistant_settings for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy assistant_messages_admin on public.assistant_messages for select to authenticated using ((select public.is_admin()));
create policy assistant_usage_admin on public.assistant_usage for select to authenticated using ((select public.is_admin()));
-- Serialize reservations to prevent parallel requests from overspending.
create function public.assistant_reserve_usage(p_microusd integer)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare m date := date_trunc('month', now() at time zone 'UTC')::date;
begin
  if p_microusd <= 0 or p_microusd > 5000000 then return false; end if;
  insert into public.assistant_usage(month) values (m) on conflict do nothing;
  update public.assistant_usage set reserved_microusd = reserved_microusd + p_microusd, calls = calls + 1
    where month = m and reserved_microusd + p_microusd <= 5000000;
  return found;
end;
$$;
revoke all on function public.assistant_reserve_usage(integer) from public, anon, authenticated;
grant execute on function public.assistant_reserve_usage(integer) to service_role;
