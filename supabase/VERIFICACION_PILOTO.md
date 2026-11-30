# Guía breve de verificación en Supabase (Etapas 1 y 2)

> **Estado actual:** Las migraciones fueron escritas y validadas en sintaxis/lógica local, pero **todavía no fueron ejecutadas ni verificadas contra tu instancia real de Supabase**. No des el piloto por conectado hasta completar estos pasos.

## 1. Aplicar migraciones en tu instancia real

1. Abrí **Supabase Dashboard → tu proyecto → SQL Editor → New query**.
2. Ejecutá en orden exacto (uno por vez, verificando `Success`):
   1. `supabase/migrations/0001_initial_pilot_schema.sql`
   2. `supabase/migrations/0002_rls_policies.sql`
   3. `supabase/migrations/0003_stage2_public_profile_stats.sql`
3. Verificá en **Table Editor** que existan las 6 tablas con **RLS enabled**:
   - `profiles`, `rider_public_profiles`, `orders`, `order_events`, `rider_locations`, `weather_observations`.

## 2. Configurar variables sin exponer claves

- En **Settings → Secrets** (entorno del servidor/preview) o en las variables privadas de **Render**:
  - `VITE_SUPABASE_URL` y `SUPABASE_URL`: URL pública de tu proyecto (`https://<project_ref>.supabase.co`).
  - `VITE_SUPABASE_ANON_KEY` y `SUPABASE_ANON_KEY`: únicamente la clave pública **`anon` / publishable** (nunca `service_role`, nunca en el chat ni en git).
- En **Authentication → Providers → Email**: dejá habilitado el proveedor de email/contraseña.
- En **Authentication → URL Configuration**: agregá la URL real donde corre la app en **Site URL** / **Redirect URLs**.

## 3. Promover el primer usuario Operación (`admin`)

Por seguridad, el trigger `trg_profiles_role_guard` bloquea crear un perfil `admin` desde el registro del cliente. Para tu usuario operador inicial:

1. Registrate desde la app como usuario normal (por ejemplo con rol `comercio`) para crear tu fila en `auth.users` y `public.profiles`.
2. Copiá tu `user_id` desde **Authentication → Users**.
3. Ejecutá en **SQL Editor**:
   ```sql
   update public.profiles
      set role = 'admin'
    where user_id = 'REEMPLAZAR_CON_TU_USER_UUID';
   ```

## 4. Checklist de pruebas reales de Auth + RLS por rol

Creá 4 cuentas de prueba aisladas en Supabase Auth (`admin`, `comercio`, `emprendedor`, `repartidor`) y verificá:

1. **Aislamiento de perfiles privados (`profiles`):**
   - Logueado como `comercio` o `emprendedor`, consultá `profiles`: solo debe devolver tu propia fila; nunca debe devolver el `phone` ni la dirección del `repartidor`.
2. **Creación y asignación de envíos (`orders`):**
   - `comercio` crea un envío -> queda `pendiente`.
   - Intentando actualizar `assigned_rider_profile_id` desde `comercio` o `repartidor` -> Postgres debe rechazar con error RLS/trigger (`Solo Operación puede asignar o reasignar repartidores`).
   - `admin` asigna el envío al `repartidor` -> permitido.
3. **Consentimiento y ficha pública (`rider_public_profiles`, Etapa 2):**
   - Con `public_consent = false`: el `repartidor` ve su borrador propio, pero `comercio`/`emprendedor` recibe rechazo o cero filas en `rider_public_profiles`.
   - Con `public_consent = true`: el `comercio` dueño del envío asignado ve únicamente `display_name`, `photo_url` (https), `vehicle` y `rain_gear_ready`. Un `emprendedor` sin envío asignado a ese repartidor **no** debe ver la ficha.
   - `get_rider_completed_deliveries` debe devolver `null` mientras el repartidor tenga `< 5` envíos en estado `entregado`.
4. **Revocación:** el `repartidor` cambia `public_consent` a `false` -> el `comercio` deja de ver la ficha inmediatamente.
