-- Delivery Plus · Migración 0002: Políticas RLS de mínimo privilegio y validaciones en servidor

alter table public.profiles enable row level security;
alter table public.rider_public_profiles enable row level security;
alter table public.orders enable row level security;
alter table public.order_events enable row level security;
alter table public.rider_locations enable row level security;
alter table public.weather_observations enable row level security;

-- Helper seguro para leer el rol real sin recursión en políticas RLS
create or replace function public.current_user_role()
returns text
language sql
security definer
stable
set search_path = public
as $$
  select role from public.profiles where user_id = auth.uid() and active = true limit 1;
$$;

-- Evitar que un usuario cambie su propio rol o se auto-asigne admin desde el cliente
create or replace function public.prevent_role_self_escalation()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  is_sql_console boolean := (
    current_user in ('postgres', 'supabase_admin')
    and auth.uid() is null
    and coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), '') = ''
  );
begin
  if tg_op = 'INSERT' then
    -- En auto-registro no se permite crear rol admin desde el cliente (admin solo desde SQL Editor o por otro admin)
    if new.role = 'admin'
       and not is_sql_console
       and coalesce(public.current_user_role(), '') <> 'admin' then
      raise exception 'No está permitido auto-asignarse rol de operación/administración.';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.role <> old.role
       and not is_sql_console
       and coalesce(public.current_user_role(), '') <> 'admin' then
      raise exception 'Solo administración puede modificar el rol de un perfil.';
    end if;
    new.updated_at := now();
    return new;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_profiles_role_guard on public.profiles;
create trigger trg_profiles_role_guard
before insert or update on public.profiles
for each row execute function public.prevent_role_self_escalation();

-- Validar transiciones válidas de estado de pedidos en Postgres
create or replace function public.enforce_order_transition()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_role text;
  valid_next boolean := false;
begin
  actor_role := coalesce(public.current_user_role(), '');
  new.updated_at := now();

  if new.id is distinct from old.id
     or new.code is distinct from old.code
     or new.requester_profile_id is distinct from old.requester_profile_id
     or new.requester_user_id is distinct from old.requester_user_id
     or new.created_at is distinct from old.created_at then
    raise exception 'No está permitido modificar el código ni el solicitante original de un envío.';
  end if;

  if actor_role <> 'admin' then
    -- Solo admin puede asignar o reasignar repartidor (incluso sin cambiar el estado)
    if new.assigned_rider_profile_id is distinct from old.assigned_rider_profile_id
       or new.assigned_rider_user_id is distinct from old.assigned_rider_user_id
       or new.assigned_rider_name is distinct from old.assigned_rider_name then
      raise exception 'Solo Operación puede asignar o reasignar repartidores.';
    end if;
  end if;

  if new.status = old.status then
    return new;
  end if;

  valid_next := case old.status
    when 'pendiente' then new.status in ('asignado', 'cancelado')
    when 'asignado' then new.status in ('en_camino_retiro', 'pendiente', 'cancelado', 'con_reclamo')
    when 'en_camino_retiro' then new.status in ('retirado', 'con_reclamo', 'cancelado')
    when 'retirado' then new.status in ('en_camino_entrega', 'con_reclamo')
    when 'en_camino_entrega' then new.status in ('entregado', 'con_reclamo')
    when 'entregado' then new.status in ('con_reclamo')
    when 'con_reclamo' then new.status in ('asignado', 'en_camino_entrega', 'entregado', 'cancelado')
    else false
  end;

  if not valid_next then
    raise exception 'Transición de estado inválida de % a %.', old.status, new.status;
  end if;

  if new.status in ('cancelado', 'con_reclamo') and char_length(trim(coalesce(new.incident_reason, ''))) < 4 then
    raise exception 'Cancelación o reclamo requiere un motivo explícito (al menos 4 caracteres).';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_orders_transition_guard on public.orders;
create trigger trg_orders_transition_guard
before update on public.orders
for each row execute function public.enforce_order_transition();

-- 1. Políticas para PROFILES (datos privados)
drop policy if exists "profiles_select_own_or_admin" on public.profiles;
create policy "profiles_select_own_or_admin"
on public.profiles for select
to authenticated
using (
  auth.uid() = user_id
  or public.current_user_role() = 'admin'
);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
on public.profiles for insert
to authenticated
with check (
  auth.uid() = user_id
  and role in ('comercio', 'emprendedor', 'repartidor')
);

drop policy if exists "profiles_update_own_or_admin" on public.profiles;
create policy "profiles_update_own_or_admin"
on public.profiles for update
to authenticated
using (auth.uid() = user_id or public.current_user_role() = 'admin')
with check (auth.uid() = user_id or public.current_user_role() = 'admin');

-- 2. Políticas para RIDER_PUBLIC_PROFILES (solo datos públicos autorizados y acotados al envío)
drop policy if exists "rider_public_select_scoped" on public.rider_public_profiles;
create policy "rider_public_select_scoped"
on public.rider_public_profiles for select
to authenticated
using (
  auth.uid() = user_id
  or public.current_user_role() = 'admin'
  or (
    public_consent = true
    and exists (
      select 1 from public.orders o
      where o.assigned_rider_profile_id = rider_public_profiles.profile_id
        and o.requester_user_id = auth.uid()
        and o.status in ('asignado', 'en_camino_retiro', 'retirado', 'en_camino_entrega', 'entregado')
    )
  )
);

drop policy if exists "rider_public_upsert_own" on public.rider_public_profiles;
create policy "rider_public_upsert_own"
on public.rider_public_profiles for all
to authenticated
using (auth.uid() = user_id or public.current_user_role() = 'admin')
with check (auth.uid() = user_id or public.current_user_role() = 'admin');

-- 3. Políticas para ORDERS
drop policy if exists "orders_select_by_role" on public.orders;
create policy "orders_select_by_role"
on public.orders for select
to authenticated
using (
  public.current_user_role() = 'admin'
  or requester_user_id = auth.uid()
  or assigned_rider_user_id = auth.uid()
);

drop policy if exists "orders_insert_requester_or_admin" on public.orders;
create policy "orders_insert_requester_or_admin"
on public.orders for insert
to authenticated
with check (
  requester_user_id = auth.uid()
  and status = 'pendiente'
  and assigned_rider_profile_id is null
  and public.current_user_role() in ('comercio', 'emprendedor', 'admin')
);

drop policy if exists "orders_update_by_role" on public.orders;
create policy "orders_update_by_role"
on public.orders for update
to authenticated
using (
  public.current_user_role() = 'admin'
  or requester_user_id = auth.uid()
  or assigned_rider_user_id = auth.uid()
)
with check (
  public.current_user_role() = 'admin'
  or (
    requester_user_id = auth.uid()
    and status in ('cancelado', 'con_reclamo')
  )
  or (
    assigned_rider_user_id = auth.uid()
    and status in ('en_camino_retiro', 'retirado', 'en_camino_entrega', 'entregado', 'con_reclamo')
  )
);

-- 4. Políticas para ORDER_EVENTS (append-only)
drop policy if exists "order_events_select_scoped" on public.order_events;
create policy "order_events_select_scoped"
on public.order_events for select
to authenticated
using (
  exists (
    select 1 from public.orders o
    where o.id = order_events.order_id
      and (
        public.current_user_role() = 'admin'
        or o.requester_user_id = auth.uid()
        or o.assigned_rider_user_id = auth.uid()
      )
  )
);

drop policy if exists "order_events_insert_scoped" on public.order_events;
create policy "order_events_insert_scoped"
on public.order_events for insert
to authenticated
with check (
  actor_user_id = auth.uid()
  and exists (
    select 1 from public.orders o
    where o.id = order_events.order_id
      and (
        public.current_user_role() = 'admin'
        or o.requester_user_id = auth.uid()
        or o.assigned_rider_user_id = auth.uid()
      )
  )
);

-- 5. Políticas para RIDER_LOCATIONS (solo durante envío activo y por participantes autorizados)
drop policy if exists "rider_locations_select_scoped" on public.rider_locations;
create policy "rider_locations_select_scoped"
on public.rider_locations for select
to authenticated
using (
  rider_user_id = auth.uid()
  or public.current_user_role() = 'admin'
  or (
    tracking_active = true
    and active_order_id is not null
    and exists (
      select 1 from public.orders o
      where o.id = rider_locations.active_order_id
        and o.requester_user_id = auth.uid()
        and o.assigned_rider_user_id = rider_locations.rider_user_id
        and o.status in ('asignado', 'en_camino_retiro', 'retirado', 'en_camino_entrega')
    )
  )
);

drop policy if exists "rider_locations_write_own" on public.rider_locations;
create policy "rider_locations_write_own"
on public.rider_locations for all
to authenticated
using (rider_user_id = auth.uid())
with check (rider_user_id = auth.uid());

-- 6. Políticas para WEATHER_OBSERVATIONS
drop policy if exists "weather_select_authenticated" on public.weather_observations;
create policy "weather_select_authenticated"
on public.weather_observations for select
to authenticated
using (true);

drop policy if exists "weather_insert_admin_only" on public.weather_observations;
create policy "weather_insert_admin_only"
on public.weather_observations for insert
to authenticated
with check (public.current_user_role() = 'admin');

-- Habilitar Realtime para órdenes, eventos y ubicación en vivo
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.orders;
    alter publication supabase_realtime add table public.order_events;
    alter publication supabase_realtime add table public.rider_locations;
  end if;
exception when duplicate_object then
  null;
end;
$$;
