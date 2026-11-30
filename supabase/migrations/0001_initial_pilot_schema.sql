-- Delivery Plus · Migración 0001: Esquema inicial del piloto (Villa Cabello, Posadas)
-- Fuente de verdad: Supabase Postgres + Auth

create extension if not exists pgcrypto;

create sequence if not exists public.delivery_order_seq start 1;

create or replace function public.generate_order_code()
returns text
language plpgsql
as $$
declare
  seq_val bigint;
begin
  seq_val := nextval('public.delivery_order_seq');
  return 'DP-' || lpad(seq_val::text, 4, '0');
end;
$$;

-- Perfiles operativos vinculados 1:1 a auth.users
create table if not exists public.profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique not null references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) >= 2),
  role text not null check (role in ('admin', 'comercio', 'emprendedor', 'repartidor')),
  phone text not null check (char_length(trim(phone)) >= 6),
  zone text not null check (char_length(trim(zone)) >= 3),
  vehicle text check (vehicle in ('moto', 'bici', 'auto', 'pie')),
  rain_gear_ready boolean not null default false,
  availability text check (availability in ('disponible', 'ocupado', 'pausado', 'desconectado')) default 'disponible',
  availability_updated_at timestamptz,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Proyección pública acotada del repartidor (con consentimiento explícito; sin teléfono, domicilio ni ingresos)
create table if not exists public.rider_public_profiles (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  user_id uuid unique not null references auth.users(id) on delete cascade,
  display_name text not null check (char_length(trim(display_name)) >= 2),
  photo_url text,
  vehicle text check (vehicle in ('moto', 'bici', 'auto', 'pie')),
  rain_gear_ready boolean not null default false,
  public_consent boolean not null default false,
  consent_updated_at timestamptz,
  updated_at timestamptz not null default now()
);

-- Envíos
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  code text unique not null default public.generate_order_code(),
  requester_profile_id uuid not null references public.profiles(id),
  requester_user_id uuid not null references auth.users(id),
  requester_name text not null,
  requester_role text not null check (requester_role in ('comercio', 'emprendedor', 'admin')),
  pickup_address text not null check (char_length(trim(pickup_address)) >= 4),
  pickup_lat double precision,
  pickup_lng double precision,
  dropoff_address text not null check (char_length(trim(dropoff_address)) >= 4),
  dropoff_lat double precision,
  dropoff_lng double precision,
  package_description text not null check (char_length(trim(package_description)) >= 3),
  urgency text not null default 'normal' check (urgency in ('normal', 'urgente')),
  weather_condition text not null default 'despejado' check (weather_condition in ('despejado', 'lluvia_ligera', 'tormenta')),
  notes text not null default '',
  status text not null default 'pendiente' check (
    status in (
      'pendiente',
      'asignado',
      'en_camino_retiro',
      'retirado',
      'en_camino_entrega',
      'entregado',
      'cancelado',
      'con_reclamo'
    )
  ),
  assigned_rider_profile_id uuid references public.profiles(id),
  assigned_rider_user_id uuid references auth.users(id),
  assigned_rider_name text,
  delay_minutes integer check (delay_minutes is null or delay_minutes >= 0),
  incident_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Historial auditable inmutable (solo anexado)
create table if not exists public.order_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  timestamp timestamptz not null default now(),
  event_type text not null check (event_type in ('creacion', 'asignacion', 'estado', 'demora', 'incidente', 'resolucion')),
  from_status text,
  to_status text,
  actor_user_id uuid not null references auth.users(id),
  actor_role text not null check (actor_role in ('admin', 'comercio', 'emprendedor', 'repartidor')),
  actor_name text not null,
  note text not null
);

-- Ubicación operativa del repartidor durante servicio activo
create table if not exists public.rider_locations (
  rider_profile_id uuid primary key references public.profiles(id) on delete cascade,
  rider_user_id uuid unique not null references auth.users(id) on delete cascade,
  active_order_id uuid references public.orders(id) on delete set null,
  lat double precision not null,
  lng double precision not null,
  accuracy_meters double precision,
  tracking_active boolean not null default false,
  permission_state text not null default 'unavailable' check (permission_state in ('granted', 'denied', 'unavailable')),
  recorded_at timestamptz not null default now()
);

-- Observaciones climáticas reales (manuales o caché de proveedor autorizado)
create table if not exists public.weather_observations (
  id uuid primary key default gen_random_uuid(),
  zone text not null default 'Villa Cabello, Posadas',
  condition text not null check (condition in ('despejado', 'lluvia_ligera', 'tormenta')),
  source text not null,
  note text not null default '',
  observed_at timestamptz not null default now(),
  updated_by_user_id uuid references auth.users(id)
);

create index if not exists idx_orders_requester_user on public.orders(requester_user_id);
create index if not exists idx_orders_assigned_rider_user on public.orders(assigned_rider_user_id);
create index if not exists idx_orders_status on public.orders(status);
create index if not exists idx_order_events_order_id on public.order_events(order_id);
create index if not exists idx_rider_locations_active_order on public.rider_locations(active_order_id);
