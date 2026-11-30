import { useState, type FormEvent } from 'react';
import { AlertCircle, Eye, EyeOff, ShieldCheck, X } from 'lucide-react';
import { VEHICLE_LABELS, formatLocalDateTime, type PilotProfile } from '../domain/dispatch';
import {
  validateRiderPublicProfileInput,
  type RiderPublicProfileView,
} from '../domain/pilotPolicy';

interface RiderPublicProfileModalProps {
  rider: PilotProfile | null;
  existingView: RiderPublicProfileView | null;
  onClose: () => void;
  onSave: (
    riderId: string,
    payload: { displayName: string; photoUrl: string | null; publicConsent: boolean }
  ) => Promise<void>;
}

export function RiderPublicProfileModal({
  rider,
  existingView,
  onClose,
  onSave,
}: RiderPublicProfileModalProps) {
  const [displayName, setDisplayName] = useState(
    existingView?.displayName ?? rider?.name ?? ''
  );
  const [photoUrl, setPhotoUrl] = useState(existingView?.photoUrl ?? '');
  const [publicConsent, setPublicConsent] = useState(existingView?.publicConsent ?? false);
  const [photoPreviewBroken, setPhotoPreviewBroken] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!rider) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!rider) return;
    setErrorMsg(null);

    const validation = validateRiderPublicProfileInput({
      displayName,
      photoUrl: photoUrl.trim() || null,
      publicConsent,
    });
    if (!validation.valid || !validation.normalized) {
      setErrorMsg(validation.errors.join(' '));
      return;
    }

    setSaving(true);
    try {
      await onSave(rider.id, validation.normalized);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo guardar el consentimiento público.'
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="public-profile-modal-title"
    >
      <div className="w-full max-w-lg rounded-xl border border-[#1E3356] bg-[#080F1D] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-[#16233B] pb-4">
          <div>
            <h2 id="public-profile-modal-title" className="text-lg font-bold text-white">
              Ficha pública y consentimiento
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Repartidor: <span className="text-slate-200">{rider.name}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar configuración de ficha pública"
            className="cursor-pointer rounded-lg p-2 text-slate-400 hover:bg-[#0F1D36] hover:text-white"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-950/40 px-3 py-2.5 text-xs text-red-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="space-y-1.5 border-b border-[#16233B] pb-4 text-xs text-slate-300">
            <p className="font-medium text-white">Qué datos se comparten y cuáles quedan privados</p>
            <p>
              Visible solo para solicitantes con envío asignado:{' '}
              <span className="text-slate-100">
                nombre visible, foto opcional HTTPS, vehículo ({rider.vehicle ? VEHICLE_LABELS[rider.vehicle] : 'Moto'}), equipo de lluvia y entregas reales (únicamente con 5 o más entregas confirmadas).
              </span>
            </p>
            <p className="text-slate-400">
              Nunca visible a terceros: teléfono ({rider.phone}), domicilio/zona privada, ingresos ni ubicación fuera de un envío activo.
            </p>
          </div>

          <div>
            <label htmlFor="public-display-name" className="block text-sm font-medium text-slate-200">
              Nombre visible en envíos
            </label>
            <input
              id="public-display-name"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Ej: Lucas F."
              className="mt-1.5 w-full rounded-lg border border-[#1E3356] bg-[#050A14] px-3.5 py-2 text-sm text-white placeholder:text-slate-500 focus:border-[#38BDF8] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="public-photo-url" className="block text-sm font-medium text-slate-200">
              URL de foto opcional (solo https://)
            </label>
            <input
              id="public-photo-url"
              type="url"
              value={photoUrl}
              onChange={(e) => {
                setPhotoUrl(e.target.value);
                setPhotoPreviewBroken(false);
              }}
              placeholder="https://..."
              className="mt-1.5 w-full rounded-lg border border-[#1E3356] bg-[#050A14] px-3.5 py-2 text-sm text-white placeholder:text-slate-500 focus:border-[#38BDF8] focus:outline-none"
            />
          </div>

          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-[#1E3356] bg-[#050A14] p-3.5 text-xs text-slate-200">
            <input
              id="public-consent-checkbox"
              type="checkbox"
              checked={publicConsent}
              onChange={(e) => setPublicConsent(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-[#243B61] bg-[#080F1D] accent-[#0EA5E9]"
            />
            <span>
              <strong className="block font-semibold text-white">
                Autorizo mostrar esta ficha pública acotada
              </strong>
              Solo podrán verla los comercios o emprendedores mientras tengan un envío asignado conmigo. Puedo revocar este permiso en cualquier momento.
            </span>
          </label>

          {/* Vista previa acotada (sin bordes anidados múltiples) */}
          <div className="border-t border-[#16233B] pt-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-300">
                {publicConsent ? (
                  <Eye className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                ) : (
                  <EyeOff className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                )}
                <span>
                  {publicConsent ? 'Vista previa visible en envíos asignados' : 'Ficha oculta para solicitantes'}
                </span>
              </span>
              {existingView?.consentUpdatedAt && (
                <span className="font-mono tabular-nums">
                  {formatLocalDateTime(existingView.consentUpdatedAt)}
                </span>
              )}
            </div>

            <div className="mt-3 flex items-center gap-3 text-xs">
              {photoUrl.trim().startsWith('https://') && !photoPreviewBroken ? (
                <img
                  src={photoUrl.trim()}
                  alt={`Foto de ${displayName || rider.name}`}
                  referrerPolicy="no-referrer"
                  onError={() => setPhotoPreviewBroken(true)}
                  className="h-10 w-10 rounded-lg border border-[#1E3356] object-cover"
                />
              ) : (
                <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#1E3356] bg-[#0B1528] font-semibold text-[#38BDF8]">
                  {(displayName.trim() || rider.name).slice(0, 2).toUpperCase()}
                </div>
              )}
              <div>
                <p className="text-sm font-semibold text-white">
                  {displayName.trim() || rider.name}
                </p>
                <p className="text-slate-400">
                  {rider.vehicle ? VEHICLE_LABELS[rider.vehicle] : 'Moto'} ·{' '}
                  {rider.rainGearReady ? 'Equipo de lluvia listo' : 'Sin equipo de lluvia'} ·{' '}
                  {existingView?.statsNotice ??
                    'Todavía no hay historial suficiente para mostrar estadísticas.'}
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-[#16233B] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded-lg border border-[#243B61] px-4 py-2 text-sm font-medium text-slate-300 hover:bg-[#10203B]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#0EA5E9] px-4 py-2 text-sm font-semibold text-[#04101F] hover:bg-[#38BDF8] disabled:opacity-50"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>{saving ? 'Guardando...' : 'Guardar consentimiento'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
