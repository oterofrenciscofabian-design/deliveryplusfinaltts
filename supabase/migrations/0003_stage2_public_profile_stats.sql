-- Delivery Plus · Migración 0003: Etapa 2 — Refuerzo de perfil público del repartidor, consentimiento y estadísticas verificadas
-- Ejecutar después de 0001_initial_pilot_schema.sql y 0002_rls_policies.sql

-- 1. Integridad en rider_public_profiles: solo repartidores reales, URLs HTTPS seguras y marcas de tiempo de consentimiento
create or replace function public.enforce_rider_public_profile_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  target_profile record;
begin
  select id, user_id, role, vehicle, rain_gear_ready
    into target_profile
  from public.profiles
  where id = new.profile_id;

  if not found then
    raise exception 'El perfil base del repartidor no existe.';
  end if;

  if target_profile.role <> 'repartidor' then
    raise exception 'Solo los perfiles con rol repartidor pueden tener ficha pública.';
  end if;

  if target_profile.user_id <> new.user_id then
    raise exception 'El usuario propietario de la ficha pública no coincide con el perfil.';
  end if;

  if new.photo_url is not null and btrim(new.photo_url) <> '' then
    if new.photo_url !~ '^https://' then
      raise exception 'La URL de foto opcional debe comenzar con https://.';
    end if;
    new.photo_url := btrim(new.photo_url);
  else
    new.photo_url := null;
  end if;

  new.display_name := btrim(new.display_name);
  -- Sincronizar atributos operativos reales desde profiles (no inventar vehículo ni equipo)
  new.vehicle := target_profile.vehicle;
  new.rain_gear_ready := coalesce(target_profile.rain_gear_ready, false);
  new.updated_at := now();

  if tg_op = 'INSERT' then
    new.consent_updated_at := now();
  elsif new.public_consent is distinct from old.public_consent then
    new.consent_updated_at := now();
  end if;

  return new;
end;
$$;

drop trigger if exists trg_rider_public_profile_integrity on public.rider_public_profiles;
create trigger trg_rider_public_profile_integrity
before insert or update on public.rider_public_profiles
for each row execute function public.enforce_rider_public_profile_integrity();

-- Mantener sincronizados vehicle y rain_gear_ready si cambia profiles
create or replace function public.sync_rider_public_attributes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role = 'repartidor' then
    update public.rider_public_profiles
       set vehicle = new.vehicle,
           rain_gear_ready = coalesce(new.rain_gear_ready, false),
           updated_at = now()
     where profile_id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_sync_rider_public_attributes on public.profiles;
create trigger trg_sync_rider_public_attributes
after update of vehicle, rain_gear_ready on public.profiles
for each row execute function public.sync_rider_public_attributes();

-- 2. Reforzar política de escritura en rider_public_profiles (solo el repartidor titular o admin)
drop policy if exists "rider_public_upsert_own" on public.rider_public_profiles;
create policy "rider_public_insert_own_or_admin"
on public.rider_public_profiles for insert
to authenticated
with check (
  (
    auth.uid() = user_id
    and public.current_user_role() = 'repartidor'
  )
  or public.current_user_role() = 'admin'
);

create policy "rider_public_update_own_or_admin"
on public.rider_public_profiles for update
to authenticated
using (auth.uid() = user_id or public.current_user_role() = 'admin')
with check (
  (
    auth.uid() = user_id
    and public.current_user_role() = 'repartidor'
  )
  or public.current_user_role() = 'admin'
);

-- 3. Función RPC segura para consultar entregas reales confirmadas (>= 5) sin exponer tabla orders completa
create or replace function public.get_rider_completed_deliveries(p_profile_id uuid)
returns integer
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_uid uuid;
  v_role text;
  v_target record;
  v_allowed boolean := false;
  v_count integer := 0;
begin
  v_uid := auth.uid();
  if v_uid is null then
    return null;
  end if;

  v_role := coalesce(public.current_user_role(), '');

  select profile_id, user_id, public_consent
    into v_target
  from public.rider_public_profiles
  where profile_id = p_profile_id;

  if not found then
    return null;
  end if;

  if v_role = 'admin' or v_target.user_id = v_uid then
    v_allowed := true;
  elsif v_target.public_consent = true then
    select exists (
      select 1
      from public.orders o
      where o.assigned_rider_profile_id = p_profile_id
        and o.requester_user_id = v_uid
        and o.status in ('asignado', 'en_camino_retiro', 'retirado', 'en_camino_entrega', 'entregado')
    ) into v_allowed;
  end if;

  if not v_allowed then
    return null;
  end if;

  select count(*)::integer
    into v_count
  from public.orders o
  where o.assigned_rider_profile_id = p_profile_id
    and o.status = 'entregado';

  -- Umbral mínimo real para mostrar estadísticas públicas (5 entregas confirmadas)
  if v_count < 5 then
    return null;
  end if;

  return v_count;
end;
$$;

revoke all on function public.get_rider_completed_deliveries(uuid) from public;
grant execute on function public.get_rider_completed_deliveries(uuid) to authenticated;
