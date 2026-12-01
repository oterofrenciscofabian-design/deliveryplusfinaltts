import { useState, type FormEvent } from 'react';
import { Trash2, UserPlus, AlertCircle, ShieldCheck, Eye, EyeOff } from 'lucide-react';
import {
  AVAILABILITY_LABELS,
  ROLE_LABELS,
  VEHICLE_LABELS,
  formatLocalDateTime,
  validateCreateProfileInput,
  type PilotProfile,
  type RiderAvailability,
  type UserRole,
  type VehicleType,
} from '../domain/dispatch';
import type { RiderPublicProfileView } from '../domain/pilotPolicy';
import { RiderPublicProfileModal } from './RiderPublicProfileModal';

interface ProfilesViewProps {
  isSupabaseMode?: boolean;
  profiles: PilotProfile[];
  riderPublicProfiles: RiderPublicProfileView[];
  activeRole: UserRole;
  activeProfileId: string;
  onCreateProfile: (payload: {
    name: string;
    role: UserRole;
    phone: string;
    zone: string;
    vehicle?: VehicleType;
    rainGearReady?: boolean;
  }) => Promise<void>;
  onUpdateAvailability: (
    profileId: string,
    availability: RiderAvailability,
    rainGearReady?: boolean
  ) => Promise<void>;
  onSavePublicProfile: (
    riderId: string,
    payload: { displayName: string; photoUrl: string | null; publicConsent: boolean }
  ) => Promise<void>;
  onDeleteProfile: (profileId: string) => Promise<void>;
}

export function ProfilesView({
  isSupabaseMode = false,
  profiles,
  riderPublicProfiles,
  activeRole,
  activeProfileId,
  onCreateProfile,
  onUpdateAvailability,
  onSavePublicProfile,
  onDeleteProfile,
}: ProfilesViewProps) {
  const [name, setName] = useState('');
  const [role, setRole] = useState<UserRole>('comercio');
  const [phone, setPhone] = useState('');
  const [zone, setZone] = useState('Villa Cabello, Posadas');
  const [vehicle, setVehicle] = useState<VehicleType>('moto');
  const [rainGearReady, setRainGearReady] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [editingRider, setEditingRider] = useState<PilotProfile | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);

    const validation = validateCreateProfileInput({ name, role, phone, zone });
    if (!validation.valid) {
      setFormError(validation.errors.join(' '));
      return;
    }

    setSubmitting(true);
    try {
      await onCreateProfile({
        name: name.trim(),
        role,
        phone: phone.trim(),
        zone: zone.trim(),
        vehicle: role === 'repartidor' ? vehicle : undefined,
        rainGearReady: role === 'repartidor' ? rainGearReady : undefined,
      });
      setName('');
      setPhone('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'No se pudo crear el perfil.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(id: string) {
    setActionError(null);
    try {
      await onDeleteProfile(id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo eliminar el perfil.');
    }
  }

  const editingPublicView = editingRider
    ? riderPublicProfiles.find((rp) => rp.profileId === editingRider.id) ?? null
    : null;

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6 lg:px-8">
      <div className="border-b border-[#16233B] pb-6">
        <p className="text-xs font-medium text-[#38BDF8]">
          Participantes reales del piloto · Escala inicial Villa Cabello
        </p>
        <h1 className="mt-1 text-2xl font-bold text-white sm:text-3xl">
          Perfiles y disponibilidad
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-400">
          Registrá comercios, emprendedores, repartidores u operadores del piloto. Cada repartidor
          decide explícitamente si comparte su ficha pública acotada para envíos asignados.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Formulario de alta (en Supabase cada cuenta Auth tiene su propio perfil 1:1 al registrarse) */}
        <div className="lg:col-span-5">
          {isSupabaseMode && profiles.some((p) => p.id === activeProfileId) ? (
            <div className="space-y-3 rounded-xl border border-[#16233B] bg-[#080F1D] p-6">
              <div className="flex items-center gap-2 border-b border-[#16233B] pb-3">
                <UserPlus className="h-5 w-5 text-[#38BDF8]" aria-hidden="true" />
                <h2 className="text-lg font-bold text-white">Alta vinculada a Supabase Auth</h2>
              </div>
              <p className="text-xs leading-relaxed text-slate-300">
                Con RLS activo, cada cuenta de correo tiene un único perfil propio en{' '}
                <code className="text-[#38BDF8]">public.profiles</code>. Para sumar otro comercio,
                emprendedor o repartidor de prueba, cerrá sesión y creá una nueva cuenta desde el
                acceso inicial.
              </p>
              <p className="text-xs leading-relaxed text-slate-400">
                El rol <strong className="text-slate-200">Operación (admin)</strong> solo puede
                otorgarse desde el SQL Editor de Supabase y nunca desde el cliente.
              </p>
            </div>
          ) : (
            <form
              onSubmit={handleSubmit}
              className="space-y-4 rounded-xl border border-[#16233B] bg-[#080F1D] p-6"
            >
              <div className="flex items-center gap-2 border-b border-[#16233B] pb-3">
                <UserPlus className="h-5 w-5 text-[#38BDF8]" aria-hidden="true" />
                <h2 className="text-lg font-bold text-white">Registrar perfil</h2>
              </div>

            {formError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-950/40 px-3 py-2.5 text-xs text-red-200"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
                <span>{formError}</span>
              </div>
            )}

            <div>
              <label htmlFor="profile-name" className="block text-sm font-medium text-slate-200">
                Nombre o razón social
              </label>
              <input
                id="profile-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej: Autoservicio Villa Cabello / Lucas Fernández"
                className="mt-1.5 w-full rounded-lg border border-[#1E3356] bg-[#050A14] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-[#38BDF8] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="profile-role" className="block text-sm font-medium text-slate-200">
                  Rol en el piloto
                </label>
                <select
                  id="profile-role"
                  value={role}
                  onChange={(e) => setRole(e.target.value as UserRole)}
                  className="mt-1.5 w-full rounded-lg border border-[#1E3356] bg-[#050A14] px-3.5 py-2.5 text-sm text-white focus:border-[#38BDF8] focus:outline-none"
                >
                  <option value="comercio">Comercio</option>
                  <option value="emprendedor">Emprendedor</option>
                  <option value="repartidor">Repartidor</option>
                  <option value="admin">Operación / Admin</option>
                </select>
              </div>

              <div>
                <label htmlFor="profile-phone" className="block text-sm font-medium text-slate-200">
                  Teléfono / WhatsApp
                </label>
                <input
                  id="profile-phone"
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="Ej: 3764-000000"
                  className="mt-1.5 w-full rounded-lg border border-[#1E3356] bg-[#050A14] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="profile-zone" className="block text-sm font-medium text-slate-200">
                Zona o dirección de referencia
              </label>
              <input
                id="profile-zone"
                type="text"
                value={zone}
                onChange={(e) => setZone(e.target.value)}
                placeholder="Ej: Chacra 149, Villa Cabello"
                className="mt-1.5 w-full rounded-lg border border-[#1E3356] bg-[#050A14] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-[#38BDF8] focus:outline-none"
              />
            </div>

            {role === 'repartidor' && (
              <div className="space-y-3 rounded-lg border border-[#16233B] bg-[#050A14] p-4">
                <div>
                  <label
                    htmlFor="profile-vehicle"
                    className="block text-xs font-medium text-slate-200"
                  >
                    Vehículo principal
                  </label>
                  <select
                    id="profile-vehicle"
                    value={vehicle}
                    onChange={(e) => setVehicle(e.target.value as VehicleType)}
                    className="mt-1.5 w-full rounded-lg border border-[#1E3356] bg-[#080F1D] px-3 py-2 text-sm text-white focus:border-[#38BDF8] focus:outline-none"
                  >
                    {(Object.keys(VEHICLE_LABELS) as VehicleType[]).map((v) => (
                      <option key={v} value={v}>
                        {VEHICLE_LABELS[v]}
                      </option>
                    ))}
                  </select>
                </div>

                <label className="flex cursor-pointer items-center gap-2.5 text-xs text-slate-200">
                  <input
                    type="checkbox"
                    checked={rainGearReady}
                    onChange={(e) => setRainGearReady(e.target.checked)}
                    className="h-4 w-4 rounded border-[#243B61] bg-[#080F1D] accent-[#0EA5E9]"
                  />
                  <span>Cuenta con equipo de lluvia / protección preparada</span>
                </label>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full cursor-pointer rounded-lg bg-[#0EA5E9] px-4 py-2.5 text-sm font-semibold text-[#04101F] transition-colors hover:bg-[#38BDF8] disabled:opacity-50"
            >
              {submitting ? 'Registrando...' : 'Guardar perfil'}
            </button>
          </form>
          )}
        </div>

        {/* Nómina actual */}
        <div className="space-y-4 lg:col-span-7">
          {actionError && (
            <div
              role="alert"
              className="rounded-lg border border-red-500/40 bg-red-950/40 px-4 py-3 text-xs text-red-200"
            >
              {actionError}
            </div>
          )}

          {profiles.length === 0 ? (
            <div className="rounded-xl border border-[#16233B] bg-[#080F1D] p-8 text-center">
              <p className="text-base font-semibold text-white">
                No hay perfiles registrados todavía
              </p>
              <p className="mt-2 text-sm text-slate-400">
                Completá el formulario de la izquierda para dar de alta tu primer comercio,
                emprendedor o repartidor del piloto en Villa Cabello.
              </p>
            </div>
          ) : (
            <div className="space-y-3" data-testid="profiles-list">
              {profiles.map((prof) => {
                const publicProfile =
                  prof.role === 'repartidor'
                    ? riderPublicProfiles.find((rp) => rp.profileId === prof.id) ?? null
                    : null;
                const canConfigurePublic =
                  prof.role === 'repartidor' &&
                  (activeRole === 'admin' ||
                    (activeRole === 'repartidor' && activeProfileId === prof.id));

                return (
                  <div
                    key={prof.id}
                    className="rounded-xl border border-[#16233B] bg-[#080F1D] p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                          <span className="font-medium text-[#38BDF8]">
                            {ROLE_LABELS[prof.role]}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{prof.zone}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{prof.phone}</span>
                          {prof.isSandboxTest && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-amber-300">Registro de prueba</span>
                            </>
                          )}
                        </div>
                        <h3 className="mt-1 text-base font-semibold text-white">{prof.name}</h3>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleDelete(prof.id)}
                        aria-label={`Eliminar perfil ${prof.name}`}
                        className="cursor-pointer rounded-lg p-2 text-slate-400 hover:bg-[#10203B] hover:text-red-300"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>

                    {prof.role === 'repartidor' && (
                      <div className="mt-3 space-y-3 border-t border-[#16233B] pt-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="text-slate-400">
                            Vehículo:{' '}
                            <span className="text-slate-200">
                              {prof.vehicle ? VEHICLE_LABELS[prof.vehicle] : 'Moto'}
                            </span>
                            <span aria-hidden="true"> · </span>
                            <span>
                              {prof.rainGearReady
                                ? 'Equipo de lluvia listo'
                                : 'Sin equipo de lluvia'}
                            </span>
                            <span aria-hidden="true"> · </span>
                            <span className="font-mono tabular-nums">
                              Señal: {formatLocalDateTime(prof.availabilityUpdatedAt)}
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            <label htmlFor={`avail-${prof.id}`} className="sr-only">
                              Disponibilidad de {prof.name}
                            </label>
                            <select
                              id={`avail-${prof.id}`}
                              value={prof.availability ?? 'disponible'}
                              onChange={(e) =>
                                onUpdateAvailability(
                                  prof.id,
                                  e.target.value as RiderAvailability,
                                  prof.rainGearReady
                                )
                              }
                              className="rounded-lg border border-[#1E3356] bg-[#050A14] px-2.5 py-1.5 text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                            >
                              {(Object.keys(AVAILABILITY_LABELS) as RiderAvailability[]).map(
                                (st) => (
                                  <option key={st} value={st}>
                                    {AVAILABILITY_LABELS[st]}
                                  </option>
                                )
                              )}
                            </select>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#132038] pt-2.5">
                          <div className="flex items-center gap-2 text-slate-300">
                            {publicProfile?.publicConsent ? (
                              <>
                                <Eye className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                                <span>
                                  Ficha pública activa ({publicProfile.displayName}) ·{' '}
                                  {publicProfile.statsNotice}
                                </span>
                              </>
                            ) : (
                              <>
                                <EyeOff className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                                <span className="text-slate-400">
                                  Ficha pública oculta (sin consentimiento activo)
                                </span>
                              </>
                            )}
                          </div>

                          {canConfigurePublic && (
                            <button
                              type="button"
                              onClick={() => setEditingRider(prof)}
                              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#243B61] bg-[#050A14] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-[#38BDF8]/60 hover:text-white"
                            >
                              <ShieldCheck className="h-3.5 w-3.5 text-[#38BDF8]" aria-hidden="true" />
                              <span>Configurar ficha pública</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {editingRider && (
        <RiderPublicProfileModal
          rider={editingRider}
          existingView={editingPublicView}
          onClose={() => setEditingRider(null)}
          onSave={onSavePublicProfile}
        />
      )}
    </div>
  );
}
