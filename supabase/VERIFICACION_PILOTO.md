# Guía de verificación real en Supabase, Clima y Mapa (Villa Cabello)

> **Estado actual:**
> - **Confirmado en tu captura:** las 6 tablas iniciales (`orders`, `order_events`, `profiles`, `rider_locations`, `rider_public_profiles`, `weather_observations`) tienen `rowsecurity = true`.
> - **Pendiente:** ejecutar `0004_role_audit_and_guard.sql` y **probar realmente los 4 roles (`comercio`, `emprendedor`, `repartidor`, `admin`) + consentimiento de Etapa 2** en el proyecto `xzdhpjzblstmcacbwxzl`. "RLS activado" sin pruebas por rol no equivale a permisos verificados.

---

## 0. Revisión previa a ejecutar SQL y por qué agregar `0004`

Antes de promover una cuenta de prueba a `admin` mediante SQL:
1. En `0002_rls_policies.sql`, `prevent_role_self_escalation()` permite actualizar `role` únicamente cuando:
   - `current_user in ('postgres', 'supabase_admin')`
   - `auth.uid() is null`
   - no hay claims JWT (`request.jwt.claim.role` vacío).
2. **`0004_role_audit_and_guard.sql`** (no borra ni altera datos existentes):
   - Agrega la verificación de `request.jwt.claims` vacío además de `request.jwt.claim.role`.
   - Crea la tabla `public.profile_role_audit` (con RLS activo, lectura solo para `admin`) y el trigger `trg_profiles_role_audit` para dejar registro auditable de cada alta `admin` o cambio de rol (`from_role`, `to_role`, `actor_user_id`, `db_session_user`, `source_context`, `changed_at`).

### Paso A: Aplicar `0004` y confirmar en el SQL Editor de `xzdhpjzblstmcacbwxzl`
1. Verificá en el Dashboard de Supabase que el proyecto seleccionado sea **`xzdhpjzblstmcacbwxzl`**.
2. En **SQL Editor → New query**, pegá y ejecutá `supabase/migrations/0004_role_audit_and_guard.sql`.
3. Confirmá que las **7 tablas** tengan `rowsecurity = true` y que exista `trg_profiles_role_audit`:
   ```sql
   select tablename, rowsecurity
     from pg_tables
    where schemaname = 'public'
      and tablename in (
        'profiles',
        'profile_role_audit',
        'rider_public_profiles',
        'orders',
        'order_events',
        'rider_locations',
        'weather_observations'
      )
    order by tablename;
   ```

---

## 1. Prueba del trigger anti-escalada sin promover usuarios reales todavía

Podés verificar en el SQL Editor (dentro de una transacción con `ROLLBACK;` para no tocar datos) que un JWT de usuario autenticado **NO** puede escalar su rol:
```sql
begin;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-000000000001', 'role', 'authenticated')::text,
  true
);
select auth.uid(); -- devuelve el UUID simulado
-- Si probás actualizar o insertar con rol 'admin' acá, Postgres debe rechazarlo con:
-- ERROR: No está permitido auto-asignarse rol de operación/administración.
rollback;
```

---

## 2. Protocolo de prueba con las 4 cuentas aisladas (sin usuarios reales)

Usá 4 correos de prueba aislados (por ejemplo `prueba-op@...`, `prueba-com@...`, `prueba-emp@...`, `prueba-rep@...`) en el entorno preview/local conectado a `xzdhpjzblstmcacbwxzl`:

### Paso 1: Registro inicial y bloqueo de auto-escalada
1. Registrá las 4 cuentas en la pantalla de inicio de sesión.
2. En `Perfiles`, intentá crear la cuenta `prueba-com`, `prueba-emp` (`emprendedor`) y `prueba-rep` (`repartidor`).
3. Para `prueba-op`, registrala primero como `comercio` (el formulario cliente no ofrece `admin`; si alguien fuerza `role: 'admin'` contra `POST /api/profiles`, el backend responde `403: No está permitido auto-asignarse rol de operación desde el registro.` y Postgres `trg_profiles_role_guard` lanza `No está permitido auto-asignarse rol de operación/administración.`).

### Paso 2: Promover únicamente `prueba-op` a `admin` y comprobar auditoría
1. En **Authentication → Users** copiá el `UUID` de `prueba-op`.
2. Ejecutá en SQL Editor (como `postgres` sin JWT):
   ```sql
   update public.profiles
      set role = 'admin'
    where user_id = 'PEGAR_UUID_DE_PRUEBA_OP';

   -- Confirmar que quedó auditado:
   select target_profile_id, from_role, to_role, db_session_user, source_context, changed_at
     from public.profile_role_audit
    order by changed_at desc
    limit 5;
   ```
   **Resultado esperado:** 1 fila actualizada sin error en `trg_profiles_role_guard` y 1 fila registrada en `profile_role_audit` con `from_role = 'comercio'`, `to_role = 'admin'`, `source_context = 'sql_editor_or_migration'`.

### Paso 3: Matriz obligatoria de qué debe PERMITIR y qué debe BLOQUEAR cada rol

| Rol probado | Acciones PERMITIDAS (anotar resultado real) | Acciones BLOQUEADAS y error esperado |
| --- | --- | --- |
| **`comercio`** | Ver solo su propio perfil; crear un pedido (`pendiente`); ver solo pedidos propios; cancelar/reclamar sus pedidos según estado; ver ficha pública del repartidor **solo si** `public_consent = true` **y** ese repartidor tiene un pedido asignado de este comercio. | Ver perfiles de otros usuarios; ver pedidos del `emprendedor`; intentar asignar repartidor (`POST /api/orders/:id/assign` → `403` / RLS `Solo Operación puede asignar o reasignar repartidores.`); publicar clima (`403`); editar ficha pública del repartidor (`403`). |
| **`emprendedor`** | Ver solo su perfil; crear un pedido (`pendiente`); ver solo pedidos propios; ver ficha pública del repartidor asignado si hay consentimiento; ver contador real solo con `>= 5` entregas confirmadas (con `< 5` muestra aviso de historial insuficiente). | Ver pedidos del `comercio`; ver ficha pública de un repartidor asignado solo al `comercio` (`403`); cambiar rol propio (`403` / `Solo administración puede modificar el rol de un perfil.`). |
| **`repartidor`** | Ver solo su perfil y solo pedidos con `assigned_rider_user_id = auth.uid()`; cambiar su disponibilidad y equipo de lluvia; editar/revocar su `rider_public_profiles` (`public_consent`); emitir su ubicación con envío activo (`PUT /api/locations/me`). | Ver pedidos sin asignar o de otros repartidores; intentar reasignar o cambiar solicitante (`Solo Operación puede asignar o reasignar repartidores.`); cancelar envíos; editar ficha pública de otro repartidor (`403`); ver ubicación de otro repartidor. |
| **`admin` (Operación)** | Ver los 4 perfiles y todos los pedidos del piloto; asignar/reasignar pedido pendiente al repartidor; registrar observación climática manual; consultar `profile_role_audit`. | Borrar perfiles desde cliente (`403: En Supabase los perfiles se desactivan bajo auditoría; no se borran desde el cliente.`); usar `service_role` desde navegador. |

### Paso 4: Prueba específica de consentimiento (Etapa 2)
1. Como `repartidor`, guardá `display_name` con `public_consent = false`: el `comercio` o `emprendedor` con envío asignado **no** debe ver la ficha (`403` en `GET /api/riders/:id/public-profile` o sin tarjeta en detalle).
2. Cambiá a `public_consent = true`: el solicitante del envío asignado ve únicamente nombre visible, foto `https://` opcional, vehículo, equipo de lluvia y el aviso de historial (`< 5` entregas oculta el número); un solicitante **sin** envío con ese repartidor sigue bloqueado (`403`).
3. Volvé a `public_consent = false`: al recargar, la ficha deja de mostrarse inmediatamente.

---

## 3. Paso posterior a Auth/RLS: Clima (OpenWeather) y Mapa (MapTiler)

> **Importante:** No activar estas claves ni encender el mapa hasta cerrar el punto 2.

### A. OpenWeather (Plan Free) — condiciones verificadas
- **Uso comercial:** permitido en planes self-service (incluido Free) siempre que se muestre atribución visible (`Datos meteorológicos proporcionados por OpenWeather` con enlace a `https://openweathermap.org/` — ya implementada en `WeatherPanel`).
- **Cuotas:** hasta **60 llamadas/minuto** y **1.000.000 llamadas/mes** (Current Weather + 5 day / 3 hour Forecast). El servidor ya aplica caché de **10 minutos** (`WEATHER_CACHE_TTL_MS`), por lo que el piloto queda muy por debajo de los límites.
- **Seguridad:** `OPENWEATHER_API_KEY` va **únicamente** en el servidor (`process.env`), nunca en `VITE_*`.

### B. MapTiler Cloud (Plan Flex) — costos, excedentes y seguridad verificados
- **Precio vigente:** **USD 30/mes** (incluye **25.000 sesiones de mapa/mes** y **500.000 API requests/mes**).
- **Cargos por excedente:** pago por uso adicional al superar lo incluido (**USD 2,50 por cada 1.000 sesiones extra** y **USD 0,15 por cada 1.000 API requests extra**).
- **Límite de gasto obligatorio antes de usar:** en MapTiler Cloud → **Account → Set spending limit**, configurar el tope máximo mensual y habilitarlo (`Enabled`); al alcanzar el tope, MapTiler desactiva automáticamente las claves hasta el próximo ciclo mensual.
- **Seguridad de `VITE_MAPTILER_API_KEY`:** es una clave **pública** de navegador (no usar como secreto); restringirla obligatoriamente en MapTiler → **Keys → Edit → Allowed HTTP Origins** a `http://localhost:3000` y al dominio real de tu app.
- **Compuerta de activación del mapa:** `VITE_MAP_TILES_ENABLED` permanece en `"false"` hasta probar en teléfonos reales:
  1. permiso de GPS denegado (`denied`) y revocado;
  2. ubicación autorizada solo visible para Operación y solicitante del envío activo;
  3. detección de señal vencida (`> 2 minutos` sin lectura);
  4. corte automático al marcar el envío como `entregado` o `cancelado`.
