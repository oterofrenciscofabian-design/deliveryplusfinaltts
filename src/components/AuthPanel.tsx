import { useState, type FormEvent } from 'react';
import { AlertCircle, Lock, LogOut } from 'lucide-react';
import { getBrowserSupabaseClient } from '../infrastructure/supabaseClient';
import { createProfile } from '../services/pilotApi';
import type { UserRole, VehicleType } from '../domain/dispatch';

interface AuthPanelProps {
  userEmail: string | null;
  needsProfile: boolean;
  onAuthComplete: () => Promise<void>;
}

export function AuthPanel({ userEmail, needsProfile, onAuthComplete }: AuthPanelProps) {
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // Campos de alta inicial de perfil (solo roles permitidos en auto-registro)
  const [name, setName] = useState('');
  const [role, setRole] = useState<Exclude<UserRole, 'admin'>>('comercio');
  const [phone, setPhone] = useState('');
  const [zone, setZone] = useState('Villa Cabello, Posadas');
  const [vehicle, setVehicle] = useState<VehicleType>('moto');
  const [rainGearReady, setRainGearReady] = useState(true);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const supabase = getBrowserSupabaseClient();
  if (!supabase) return null;

  async function handleAuthSubmit(e: FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    setErrorMsg(null);
    setInfoMsg(null);

    if (!email.trim() || password.length < 6) {
      setErrorMsg('Ingresá un correo válido y una contraseña de al menos 6 caracteres.');
      return;
    }

    setBusy(true);
    try {
      if (authMode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) throw error;
        await onAuthComplete();
      } else {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
        });
        if (error) throw error;
        if (!data.session) {
          setInfoMsg(
            'Cuenta creada. Revisá tu correo para confirmar el registro antes de iniciar sesión.'
          );
        } else {
          await onAuthComplete();
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error de autenticación.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateOwnProfile(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setBusy(true);
    try {
      await createProfile({
        name: name.trim(),
        role,
        phone: phone.trim(),
        zone: zone.trim(),
        vehicle: role === 'repartidor' ? vehicle : undefined,
        rainGearReady: role === 'repartidor' ? rainGearReady : undefined,
      });
      await onAuthComplete();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo completar tu perfil.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    if (!supabase) return;
    await supabase.auth.signOut();
    await onAuthComplete();
  }

  if (userEmail && needsProfile) {
    return (
      <div className="mx-auto max-w-lg rounded-xl border border-[#1E3356] bg-[#080F1D] p-6">
        <div className="flex items-center justify-between gap-3 border-b border-[#16233B] pb-4">
          <div>
            <h2 className="text-lg font-bold text-white">Completá tu perfil en Delivery Plus</h2>
            <p className="mt-1 text-xs text-slate-400">Sesión iniciada como {userEmail}</p>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#243B61] px-3 py-1.5 text-xs text-slate-300 hover:bg-[#10203B]"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Salir</span>
          </button>
        </div>

        <form onSubmit={handleCreateOwnProfile} className="mt-5 space-y-4">
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-950/40 px-3 py-2.5 text-xs text-red-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div>
            <label htmlFor="onboard-name" className="block text-sm font-medium text-slate-200">
              Nombre o nombre del comercio
            </label>
            <input
              id="onboard-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej: Despensa San Marcos"
              className="mt-1.5 w-full rounded-lg border border-[#1E3356] bg-[#050A14] px-3.5 py-2 text-sm text-white"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="onboard-role" className="block text-sm font-medium text-slate-200">
                Tu rol
              </label>
              <select
                id="onboard-role"
                value={role}
                onChange={(e) => setRole(e.target.value as Exclude<UserRole, 'admin'>)}
                className="mt-1.5 w-full rounded-lg border border-[#1E3356] bg-[#050A14] px-3.5 py-2 text-sm text-white"
              >
                <option value="comercio">Comercio</option>
                <option value="emprendedor">Emprendedor</option>
                <option value="repartidor">Repartidor</option>
              </select>
            </div>

            <div>
              <label htmlFor="onboard-phone" className="block text-sm font-medium text-slate-200">
                Teléfono de contacto
              </label>
              <input
                id="onboard-phone"
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="3764-000000"
                className="mt-1.5 w-full rounded-lg border border-[#1E3356] bg-[#050A14] px-3.5 py-2 text-sm text-white"
              />
            </div>
          </div>

          <div>
            <label htmlFor="onboard-zone" className="block text-sm font-medium text-slate-200">
              Zona / dirección base
            </label>
            <input
              id="onboard-zone"
              type="text"
              value={zone}
              onChange={(e) => setZone(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-[#1E3356] bg-[#050A14] px-3.5 py-2 text-sm text-white"
            />
          </div>

          {role === 'repartidor' && (
            <div className="space-y-2.5 rounded-lg border border-[#16233B] bg-[#050A14] p-3.5">
              <div>
                <label
                  htmlFor="onboard-vehicle"
                  className="block text-xs font-medium text-slate-200"
                >
                  Vehículo
                </label>
                <select
                  id="onboard-vehicle"
                  value={vehicle}
                  onChange={(e) => setVehicle(e.target.value as VehicleType)}
                  className="mt-1 w-full rounded-lg border border-[#1E3356] bg-[#080F1D] px-3 py-2 text-sm text-white"
                >
                  <option value="moto">Moto</option>
                  <option value="bici">Bicicleta</option>
                  <option value="auto">Auto</option>
                  <option value="pie">A pie</option>
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={rainGearReady}
                  onChange={(e) => setRainGearReady(e.target.checked)}
                  className="h-4 w-4 accent-[#0EA5E9]"
                />
                <span>Tengo equipo de lluvia listo</span>
              </label>
            </div>
          )}

          <p className="text-xs text-slate-400">
            El rol de Operación (Admin) solo puede asignarse directamente desde la administración
            de la base de datos por seguridad.
          </p>

          <button
            type="submit"
            disabled={busy}
            className="w-full cursor-pointer rounded-lg bg-[#0EA5E9] px-4 py-2.5 text-sm font-semibold text-[#04101F] hover:bg-[#38BDF8] disabled:opacity-50"
          >
            {busy ? 'Guardando...' : 'Guardar mi perfil'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md rounded-xl border border-[#1E3356] bg-[#080F1D] p-6">
      <div className="flex items-center gap-2.5 border-b border-[#16233B] pb-4">
        <Lock className="h-5 w-5 text-[#38BDF8]" aria-hidden="true" />
        <div>
          <h2 className="text-lg font-bold text-white">Acceso autenticado · Supabase</h2>
          <p className="text-xs text-slate-400">
            Cada cuenta ve y opera únicamente lo autorizado por RLS.
          </p>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-1 rounded-lg border border-[#16233B] bg-[#050A14] p-1">
        <button
          type="button"
          onClick={() => setAuthMode('login')}
          className={`cursor-pointer rounded-md py-1.5 text-xs font-medium ${
            authMode === 'login' ? 'bg-[#0EA5E9] text-[#04101F] font-semibold' : 'text-slate-300'
          }`}
        >
          Iniciar sesión
        </button>
        <button
          type="button"
          onClick={() => setAuthMode('signup')}
          className={`cursor-pointer rounded-md py-1.5 text-xs font-medium ${
            authMode === 'signup' ? 'bg-[#0EA5E9] text-[#04101F] font-semibold' : 'text-slate-300'
          }`}
        >
          Crear cuenta
        </button>
      </div>

      <form onSubmit={handleAuthSubmit} className="mt-4 space-y-4">
        {errorMsg && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-950/40 px-3 py-2.5 text-xs text-red-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}
        {infoMsg && (
          <div className="rounded-lg border border-[#38BDF8]/40 bg-[#0B1C36] px-3 py-2.5 text-xs text-slate-100">
            {infoMsg}
          </div>
        )}

        <div>
          <label htmlFor="auth-email" className="block text-sm font-medium text-slate-200">
            Correo electrónico
          </label>
          <input
            id="auth-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="nombre@ejemplo.com"
            className="mt-1.5 w-full rounded-lg border border-[#1E3356] bg-[#050A14] px-3.5 py-2.5 text-sm text-white"
          />
        </div>

        <div>
          <label htmlFor="auth-password" className="block text-sm font-medium text-slate-200">
            Contraseña
          </label>
          <input
            id="auth-password"
            type="password"
            autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Mínimo 6 caracteres"
            className="mt-1.5 w-full rounded-lg border border-[#1E3356] bg-[#050A14] px-3.5 py-2.5 text-sm text-white"
          />
        </div>

        <button
          type="submit"
          disabled={busy}
          className="w-full cursor-pointer rounded-lg bg-[#0EA5E9] px-4 py-2.5 text-sm font-semibold text-[#04101F] hover:bg-[#38BDF8] disabled:opacity-50"
        >
          {busy
            ? 'Procesando...'
            : authMode === 'login'
              ? 'Entrar con Supabase Auth'
              : 'Registrar cuenta'}
        </button>
      </form>
    </div>
  );
}
