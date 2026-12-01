import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, LogOut } from 'lucide-react';
import { TopNav, type AppSection } from './components/TopNav';
import { HeroLanding } from './components/HeroLanding';
import { OperationsWorkspace } from './components/OperationsWorkspace';
import { ProfilesView } from './components/ProfilesView';
import { PilotRoadmapView } from './components/PilotRoadmapView';
import { TtsEvaluationLab } from './components/TtsEvaluationLab';
import { CreateOrderModal } from './components/CreateOrderModal';
import { AuthPanel } from './components/AuthPanel';
import { getBrowserSupabaseClient } from './infrastructure/supabaseClient';
import {
  assignOrder,
  clearSandboxData,
  createOrder,
  createProfile,
  deleteProfile,
  fetchConfigStatus,
  fetchLiveWeather,
  fetchPilotState,
  seedSandboxData,
  transitionOrder,
  updateMyLocation,
  updateRiderAvailability,
  updateWeatherReport,
  upsertRiderPublicProfile,
  type ConfigStatusResponse,
} from './services/pilotApi';
import {
  subscribePilotRealtime,
  type RealtimeConnectionStatus,
} from './services/realtimeSync';
import {
  ROLE_LABELS,
  type DeliveryOrder,
  type OrderStatus,
  type OrderUrgency,
  type PilotMetrics,
  type PilotProfile,
  type RiderAvailability,
  type UserRole,
  type VehicleType,
  type WeatherCondition,
  type WeatherReport,
} from './domain/dispatch';
import type { RiderLocationView, RiderPublicProfileView } from './domain/pilotPolicy';
import type { LiveWeatherPayload } from './domain/weather';

export default function App() {
  const [activeSection, setActiveSection] = useState<AppSection>('inicio');
  const [configStatus, setConfigStatus] = useState<ConfigStatusResponse | null>(null);
  const [authUserEmail, setAuthUserEmail] = useState<string | null>(null);
  const [authChecked, setAuthChecked] = useState<boolean>(false);

  const [activeRole, setActiveRole] = useState<UserRole>('admin');
  const [activeProfileId, setActiveProfileId] = useState<string>('');
  const [profiles, setProfiles] = useState<PilotProfile[]>([]);
  const [riderPublicProfiles, setRiderPublicProfiles] = useState<RiderPublicProfileView[]>([]);
  const [locations, setLocations] = useState<RiderLocationView[]>([]);
  const [orders, setOrders] = useState<DeliveryOrder[]>([]);
  const [metrics, setMetrics] = useState<PilotMetrics | null>(null);
  const [weatherReport, setWeatherReport] = useState<WeatherReport | null>(null);
  const [liveWeather, setLiveWeather] = useState<LiveWeatherPayload | null>(null);
  const [liveWeatherLoading, setLiveWeatherLoading] = useState<boolean>(false);
  const [liveWeatherError, setLiveWeatherError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [realtimeStatus, setRealtimeStatus] =
    useState<RealtimeConnectionStatus>('disconnected');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [createOrderOpen, setCreateOrderOpen] = useState<boolean>(false);

  const supabase = useMemo(() => getBrowserSupabaseClient(), []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      setActiveSection('operacion');
    }
  }, []);

  useEffect(() => {
    fetchConfigStatus()
      .then((status) => setConfigStatus(status))
      .catch(() =>
        setConfigStatus({
          mode: 'local_dev',
          isProduction: false,
          error: null,
        })
      );
  }, []);

  useEffect(() => {
    if (!supabase) {
      setAuthUserEmail(null);
      setAuthChecked(true);
      return;
    }

    supabase.auth.getSession().then(({ data }) => {
      setAuthUserEmail(data.session?.user?.email ?? null);
      setAuthChecked(true);
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
      setAuthUserEmail(session?.user?.email ?? null);
      setAuthChecked(true);
    });

    return () => {
      subscription.subscription.unsubscribe();
    };
  }, [supabase]);

  const loadLiveWeather = useCallback(async () => {
    setLiveWeatherLoading(true);
    setLiveWeatherError(null);
    try {
      const data = await fetchLiveWeather();
      setLiveWeather(data);
    } catch (err) {
      setLiveWeatherError(
        err instanceof Error ? err.message : 'No se pudo consultar el servicio de clima.'
      );
    } finally {
      setLiveWeatherLoading(false);
    }
  }, []);

  const loadState = useCallback(
    async (role: UserRole, profileId?: string) => {
      if (configStatus?.mode === 'misconfigured_production') {
        setLoading(false);
        setError(configStatus.error);
        return;
      }
      if (configStatus?.mode === 'supabase' && !authUserEmail) {
        setLoading(false);
        setProfiles([]);
        setRiderPublicProfiles([]);
        setLocations([]);
        setOrders([]);
        setMetrics(null);
        return;
      }

      setLoading(true);
      setError(null);
      try {
        const data = await fetchPilotState(role, profileId);
        setProfiles(data.profiles);
        setRiderPublicProfiles(data.riderPublicProfiles ?? []);
        setLocations(data.locations ?? []);
        setOrders(data.orders);
        setMetrics(data.metrics);
        setWeatherReport(data.weatherReport);
        setLastSyncedAt(new Date().toISOString());

        // En Supabase, el rol real proviene de la fila autenticada del usuario (no del selector local)
        if (configStatus?.mode === 'supabase' && data.profiles.length > 0) {
          const ownProfile =
            (data.currentProfileId
              ? data.profiles.find((p) => p.id === data.currentProfileId)
              : undefined) ?? data.profiles[0];
          if (ownProfile) {
            setActiveRole(ownProfile.role);
            setActiveProfileId(ownProfile.id);
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Error de conexión con el servidor.');
      } finally {
        setLoading(false);
      }
    },
    [configStatus, authUserEmail]
  );

  useEffect(() => {
    if (!configStatus || !authChecked) return;
    let resolvedId = activeProfileId;
    if (configStatus.mode !== 'supabase' && activeRole !== 'admin') {
      const candidates = profiles.filter((p) => p.role === activeRole && p.active);
      if (!candidates.some((c) => c.id === resolvedId)) {
        resolvedId = candidates[0]?.id ?? '';
        if (resolvedId !== activeProfileId) {
          setActiveProfileId(resolvedId);
        }
      }
    } else if (configStatus.mode !== 'supabase') {
      resolvedId = '';
    }
    loadState(activeRole, resolvedId || undefined);
  }, [configStatus, authChecked, activeRole, activeProfileId, loadState]);

  useEffect(() => {
    if (!configStatus || configStatus.mode === 'misconfigured_production') return;
    loadLiveWeather();
  }, [configStatus, loadLiveWeather]);

  const requesters = useMemo(
    () =>
      profiles.filter(
        (p) =>
          p.active &&
          (p.role === 'comercio' || p.role === 'emprendedor' || p.role === 'admin')
      ),
    [profiles]
  );

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeProfileId) ?? null,
    [profiles, activeProfileId]
  );

  function handleChangeRole(nextRole: UserRole, explicitProfileId?: string) {
    if (configStatus?.mode === 'supabase') return;
    setActiveRole(nextRole);
    if (nextRole !== 'admin' && activeSection === 'tts_lab') {
      setActiveSection('operacion');
    }
    if (nextRole === 'admin') {
      setActiveProfileId('');
      return;
    }
    if (explicitProfileId) {
      setActiveProfileId(explicitProfileId);
      return;
    }
    const firstMatch = profiles.find((p) => p.role === nextRole && p.active);
    setActiveProfileId(firstMatch?.id ?? '');
  }

  async function refreshCurrent() {
    await loadState(activeRole, activeRole === 'admin' ? undefined : activeProfileId || undefined);
  }

  useEffect(() => {
    if (configStatus?.mode !== 'supabase' || !supabase || !authUserEmail) {
      setRealtimeStatus('disconnected');
      return;
    }

    const unsubscribe = subscribePilotRealtime({
      supabase,
      onSyncNeeded: () => {
        void loadState(activeRole, activeRole === 'admin' ? undefined : activeProfileId || undefined);
      },
      onStatusChange: setRealtimeStatus,
    });

    const handleOnline = () => {
      void loadState(activeRole, activeRole === 'admin' ? undefined : activeProfileId || undefined);
    };
    window.addEventListener('online', handleOnline);

    return () => {
      window.removeEventListener('online', handleOnline);
      unsubscribe();
    };
  }, [configStatus?.mode, supabase, authUserEmail, activeRole, activeProfileId, loadState]);

  async function handleSignOut() {
    if (!supabase) return;
    await supabase.auth.signOut();
    setProfiles([]);
    setRiderPublicProfiles([]);
    setLocations([]);
    setOrders([]);
    setMetrics(null);
  }

  async function handleCreateProfile(payload: {
    name: string;
    role: UserRole;
    phone: string;
    zone: string;
    vehicle?: VehicleType;
    rainGearReady?: boolean;
  }) {
    await createProfile(payload);
    await refreshCurrent();
  }

  async function handleUpdateAvailability(
    profileId: string,
    availability: RiderAvailability,
    rainGearReady?: boolean
  ) {
    await updateRiderAvailability(profileId, availability, rainGearReady);
    await refreshCurrent();
  }

  async function handleSavePublicProfile(
    riderId: string,
    payload: { displayName: string; photoUrl: string | null; publicConsent: boolean }
  ) {
    await upsertRiderPublicProfile(riderId, {
      ...payload,
      actorRole: activeRole,
      actorProfileId: activeRole === 'admin' ? undefined : activeProfile?.id,
    });
    await refreshCurrent();
  }

  async function handleDeleteProfile(profileId: string) {
    await deleteProfile(profileId);
    await refreshCurrent();
  }

  async function handleCreateOrder(payload: {
    requesterId: string;
    pickupAddress: string;
    dropoffAddress: string;
    packageDescription: string;
    urgency: OrderUrgency;
    weatherCondition: WeatherCondition;
    notes: string;
  }) {
    await createOrder(payload);
    setActiveSection('operacion');
    await refreshCurrent();
  }

  async function handleAssignOrder(orderId: string, riderId: string) {
    await assignOrder(orderId, {
      riderId,
      actorRole: activeRole,
      actorName: activeProfile?.name ?? 'Operación',
    });
    await refreshCurrent();
  }

  async function handleTransitionOrder(
    orderId: string,
    toStatus: OrderStatus,
    note?: string,
    delayMinutes?: number
  ) {
    await transitionOrder(orderId, {
      toStatus,
      actorRole: activeRole,
      actorProfileId: activeRole === 'admin' ? undefined : activeProfile?.id,
      actorName: activeProfile?.name ?? ROLE_LABELS[activeRole],
      note,
      delayMinutes,
    });
    await refreshCurrent();
  }

  async function handleUpdateWeather(condition: WeatherCondition, note: string) {
    await updateWeatherReport({
      condition,
      note,
      actorRole: activeRole,
      actorName: activeProfile?.name ?? 'Operación',
    });
    await refreshCurrent();
  }

  async function handleUpdateMyLocation(payload: {
    lat: number;
    lng: number;
    accuracyMeters: number | null;
    trackingActive: boolean;
    permissionState: 'granted' | 'denied' | 'unavailable';
    activeOrderId: string | null;
  }) {
    const { location } = await updateMyLocation({
      ...payload,
      actorRole: activeRole,
      actorProfileId: activeProfile?.id,
    });
    setLocations((prev) => {
      const next = prev.filter((item) => item.riderProfileId !== location.riderProfileId);
      return [location, ...next];
    });
    setLastSyncedAt(new Date().toISOString());
  }

  async function handleSeedSandbox() {
    await seedSandboxData();
    await refreshCurrent();
  }

  async function handleClearSandbox() {
    await clearSandboxData();
    await refreshCurrent();
  }

  const isSupabaseMode = configStatus?.mode === 'supabase';
  const isProdMisconfigured = configStatus?.mode === 'misconfigured_production';
  const needsSupabaseLogin = isSupabaseMode && authChecked && !authUserEmail;
  const needsSupabaseOnboarding =
    isSupabaseMode && authChecked && Boolean(authUserEmail) && !loading && profiles.length === 0;

  return (
    <div className="flex min-h-screen flex-col bg-[#05070B] text-[#F1F5F9]">
      <TopNav
        activeSection={activeSection}
        activeRole={activeRole}
        showTtsLab={isSupabaseMode ? activeProfile?.role === 'admin' : activeRole === 'admin'}
        onNavigate={setActiveSection}
        onOpenCreateOrder={() => setCreateOrderOpen(true)}
      />

      {isProdMisconfigured && (
        <div
          role="alert"
          className="border-b border-red-500/50 bg-red-950/60 px-4 py-3 text-sm text-red-100"
        >
          <div className="mx-auto flex max-w-7xl items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
            <span>{configStatus?.error}</span>
          </div>
        </div>
      )}

      {isSupabaseMode && authUserEmail && (
        <div className="border-b border-[#16233B] bg-[#070C16] px-4 py-2 text-xs text-slate-300">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-4">
            <span>
              Sesión Supabase activa: <strong className="text-white">{authUserEmail}</strong> ·{' '}
              {activeProfile ? `${activeProfile.name} (${ROLE_LABELS[activeProfile.role]})` : 'Perfil pendiente'}
            </span>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex cursor-pointer items-center gap-1.5 text-slate-300 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Cerrar sesión</span>
            </button>
          </div>
        </div>
      )}

      <main className="flex-1">
        {activeSection === 'inicio' && (
          <HeroLanding
            metrics={metrics}
            onNavigate={setActiveSection}
            onOpenCreateOrder={() => setCreateOrderOpen(true)}
          />
        )}

        {activeSection !== 'inicio' && (needsSupabaseLogin || needsSupabaseOnboarding) ? (
          <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
            <AuthPanel
              userEmail={authUserEmail}
              needsProfile={needsSupabaseOnboarding}
              onAuthComplete={refreshCurrent}
            />
          </div>
        ) : (
          <>
            {activeSection === 'operacion' && (
              <OperationsWorkspace
                isSupabaseMode={isSupabaseMode}
                activeRole={activeRole}
                activeProfileId={activeProfileId}
                onChangeRole={handleChangeRole}
                profiles={profiles}
                riderPublicProfiles={riderPublicProfiles}
                locations={locations}
                orders={orders}
                weatherReport={weatherReport}
                liveWeather={liveWeather}
                liveWeatherLoading={liveWeatherLoading}
                liveWeatherError={liveWeatherError}
                lastSyncedAt={lastSyncedAt}
                realtimeStatus={realtimeStatus}
                loading={loading}
                error={error}
                onRetry={refreshCurrent}
                onRefreshNow={refreshCurrent}
                onRefreshLiveWeather={loadLiveWeather}
                onOpenCreateOrder={() => setCreateOrderOpen(true)}
                onGoToProfiles={() => setActiveSection('perfiles')}
                onAssignOrder={handleAssignOrder}
                onTransitionOrder={handleTransitionOrder}
                onUpdateWeather={handleUpdateWeather}
                onUpdateMyLocation={handleUpdateMyLocation}
                onSeedSandbox={handleSeedSandbox}
              />
            )}

            {activeSection === 'perfiles' && (
              <ProfilesView
                isSupabaseMode={isSupabaseMode}
                profiles={profiles}
                riderPublicProfiles={riderPublicProfiles}
                activeRole={activeRole}
                activeProfileId={activeProfileId}
                onCreateProfile={handleCreateProfile}
                onUpdateAvailability={handleUpdateAvailability}
                onSavePublicProfile={handleSavePublicProfile}
                onDeleteProfile={handleDeleteProfile}
              />
            )}

            {activeSection === 'piloto' && (
              <PilotRoadmapView
                metrics={metrics}
                persistenceMode={configStatus?.mode ?? 'local_dev'}
                onSeedSandbox={handleSeedSandbox}
                onClearSandbox={handleClearSandbox}
              />
            )}

            {activeSection === 'tts_lab' && (
              <TtsEvaluationLab
                activeRole={isSupabaseMode ? (activeProfile?.role ?? 'comercio') : activeRole}
              />
            )}
          </>
        )}
      </main>

      <footer className="border-t border-[#16233B] bg-[#05070B] py-6">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-3 px-4 text-xs text-slate-400 sm:flex-row sm:items-center sm:px-6 lg:px-8">
          <p>Delivery Plus · Piloto hiperlocal Villa Cabello, Posadas, Misiones</p>
          <p>
            {isSupabaseMode
              ? 'Conectado a Supabase Auth + RLS · Sin cobros reales activos'
              : 'Entorno de desarrollo local (sin credenciales de Supabase) · Sin cobros reales'}
          </p>
        </div>
      </footer>

      <CreateOrderModal
        isOpen={createOrderOpen}
        onClose={() => setCreateOrderOpen(false)}
        requesters={requesters}
        defaultWeather={weatherReport?.condition ?? 'despejado'}
        defaultRequesterId={
          activeRole === 'comercio' || activeRole === 'emprendedor'
            ? activeProfile?.id
            : undefined
        }
        onSubmit={handleCreateOrder}
        onGoToProfiles={() => setActiveSection('perfiles')}
      />
    </div>
  );
}
