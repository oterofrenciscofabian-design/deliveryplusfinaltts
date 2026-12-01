-- Delivery Plus · Migración 0004: Auditoría de cambios de rol y refuerzo del trigger anti-escalada
-- Ejecutar después de 0001, 0002 y 0003 en el proyecto xzdhpjzblstmcacbwxzl.
-- No borra ni modifica datos operativos existentes.

-- 1. Tabla de auditoría inmutable para asignaciones y cambios de rol (especialmente promoción a admin)
create table if not exists public.profile_role_audit (
  id uuid primary key default gen_random_uuid(),
  target_profile_id uuid not null references public.profiles(id) on delete cascade,
  target_user_id uuid not null references auth.users(id) on delete cascade,
  from_role text,
  to_role text not null check (to_role in ('admin', 'comercio', 'emprendedor', 'repartidor')),
  actor_user_id uuid,
  db_session_user text not null,
  source_context text not null,
  reason text not null default '',
  changed_at timestamptz not null default now()
);

create index if not exists idx_profile_role_audit_target
  on public.profile_role_audit(target_profile_id, changed_at desc);

alter table public.profile_role_audit enable row level security;

-- Solo administración puede leer la auditoría de roles; nadie escribe directamente desde el cliente
drop policy if exists "profile_role_audit_select_admin_only" on public.profile_role_audit;
create policy "profile_role_audit_select_admin_only"
on public.profile_role_audit for select
to authenticated
using (public.current_user_role() = 'admin');

-- 2. Reforzar prevent_role_self_escalation() (SECURITY INVOKER): verifica current_user y ausencia total de claims JWT
create or replace function public.prevent_role_self_escalation()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  jwt_role text := coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), '');
  jwt_claims text := coalesce(nullif(current_setting('request.jwt.claims', true), ''), '');
  is_sql_console boolean := (
    current_user in ('postgres', 'supabase_admin')
    and auth.uid() is null
    and jwt_role = ''
    and jwt_claims = ''
  );
begin
  if tg_op = 'INSERT' then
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

-- 3. Trigger de auditoría automática ante alta admin o cambio de rol
create or replace function public.audit_profile_role_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  jwt_role text := coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), '');
  jwt_claims text := coalesce(nullif(current_setting('request.jwt.claims', true), ''), '');
  v_context text;
begin
  v_context := case
    when auth.uid() is null
         and jwt_role = ''
         and jwt_claims = ''
         and session_user in ('postgres', 'supabase_admin')
      then 'sql_editor_or_migration'
    else 'authenticated_api'
  end;

  if tg_op = 'INSERT' then
    if new.role = 'admin' then
      insert into public.profile_role_audit (
        target_profile_id,
        target_user_id,
        from_role,
        to_role,
        actor_user_id,
        db_session_user,
        source_context,
        reason
      ) values (
        new.id,
        new.user_id,
        null,
        new.role,
        auth.uid(),
        session_user,
        v_context,
        'Alta inicial con rol admin'
      );
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and new.role is distinct from old.role then
    insert into public.profile_role_audit (
      target_profile_id,
      target_user_id,
      from_role,
      to_role,
      actor_user_id,
      db_session_user,
      source_context,
      reason
    ) values (
      new.id,
      new.user_id,
      old.role,
      new.role,
      auth.uid(),
      session_user,
      v_context,
      'Cambio de rol registrado automáticamente'
    );
  end if;

  return new;
end;
$$;

drop trigger if exists trg_profiles_role_audit on public.profiles;
create trigger trg_profiles_role_audit
after insert or update of role on public.profiles
for each row execute function public.audit_profile_role_change();
