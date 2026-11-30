import { useState, type FormEvent } from 'react';
import { X, AlertCircle } from 'lucide-react';
import {
  WEATHER_LABELS,
  validateCreateOrderInput,
  type OrderUrgency,
  type PilotProfile,
  type WeatherCondition,
} from '../domain/dispatch';

interface CreateOrderModalProps {
  isOpen: boolean;
  onClose: () => void;
  requesters: PilotProfile[];
  defaultWeather: WeatherCondition;
  defaultRequesterId?: string;
  onSubmit: (payload: {
    requesterId: string;
    pickupAddress: string;
    dropoffAddress: string;
    packageDescription: string;
    urgency: OrderUrgency;
    weatherCondition: WeatherCondition;
    notes: string;
  }) => Promise<void>;
  onGoToProfiles: () => void;
}

export function CreateOrderModal({
  isOpen,
  onClose,
  requesters,
  defaultWeather,
  defaultRequesterId,
  onSubmit,
  onGoToProfiles,
}: CreateOrderModalProps) {
  const [requesterId, setRequesterId] = useState(defaultRequesterId ?? requesters[0]?.id ?? '');
  const [pickupAddress, setPickupAddress] = useState('');
  const [dropoffAddress, setDropoffAddress] = useState('');
  const [packageDescription, setPackageDescription] = useState('');
  const [urgency, setUrgency] = useState<OrderUrgency>('normal');
  const [weatherCondition, setWeatherCondition] = useState<WeatherCondition>(defaultWeather);
  const [notes, setNotes] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!isOpen) return null;

  const effectiveRequesterId =
    requesterId && requesters.some((r) => r.id === requesterId)
      ? requesterId
      : defaultRequesterId && requesters.some((r) => r.id === defaultRequesterId)
        ? defaultRequesterId
        : requesters[0]?.id ?? '';

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);

    const validation = validateCreateOrderInput({
      requesterId: effectiveRequesterId,
      pickupAddress,
      dropoffAddress,
      packageDescription,
    });
    if (!validation.valid) {
      setErrorMsg(validation.errors.join(' '));
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit({
        requesterId: effectiveRequesterId,
        pickupAddress: pickupAddress.trim(),
        dropoffAddress: dropoffAddress.trim(),
        packageDescription: packageDescription.trim(),
        urgency,
        weatherCondition,
        notes: notes.trim(),
      });
      setPickupAddress('');
      setDropoffAddress('');
      setPackageDescription('');
      setNotes('');
      setUrgency('normal');
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo registrar el envío.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-order-title"
    >
      <div className="w-full max-w-lg rounded-xl border border-[#1E3356] bg-[#080F1D] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-[#16233B] pb-4">
          <div>
            <h2 id="create-order-title" className="text-xl font-bold text-white">
              Nuevo envío en el piloto
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              Villa Cabello · Posadas, Misiones
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar formulario de nuevo envío"
            className="cursor-pointer rounded-lg p-2 text-slate-400 hover:bg-[#0F1D36] hover:text-white"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {requesters.length === 0 ? (
          <div className="mt-6 space-y-4 rounded-lg border border-[#1E3356] bg-[#0B1528] p-5">
            <p className="text-sm text-slate-200">
              Todavía no hay ningún comercio, emprendedor u operador registrado para solicitar un envío.
            </p>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onGoToProfiles();
                }}
                className="cursor-pointer rounded-lg bg-[#0EA5E9] px-4 py-2 text-sm font-semibold text-[#04101F] hover:bg-[#38BDF8]"
              >
                Registrar primer perfil
              </button>
              <button
                type="button"
                onClick={onClose}
                className="cursor-pointer rounded-lg border border-[#243B61] px-4 py-2 text-sm font-medium text-slate-300 hover:bg-[#10203B]"
              >
                Cancelar
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {errorMsg && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-red-500/40 bg-red-950/40 px-3.5 py-3 text-sm text-red-200"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div>
              <label htmlFor="order-requester" className="block text-sm font-medium text-slate-200">
                Solicitante (comercio o emprendedor)
              </label>
              <select
                id="order-requester"
                value={effectiveRequesterId}
                onChange={(e) => setRequesterId(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-[#1E3356] bg-[#050A14] px-3.5 py-2.5 text-sm text-white focus:border-[#38BDF8] focus:outline-none"
              >
                {requesters.map((req) => (
                  <option key={req.id} value={req.id}>
                    {req.name} ({req.role})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="order-pickup" className="block text-sm font-medium text-slate-200">
                  Dirección de retiro
                </label>
                <input
                  id="order-pickup"
                  type="text"
                  value={pickupAddress}
                  onChange={(e) => setPickupAddress(e.target.value)}
                  placeholder="Ej: Av. López y Planes 5420"
                  className="mt-1.5 w-full rounded-lg border border-[#1E3356] bg-[#050A14] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="order-dropoff" className="block text-sm font-medium text-slate-200">
                  Dirección de entrega
                </label>
                <input
                  id="order-dropoff"
                  type="text"
                  value={dropoffAddress}
                  onChange={(e) => setDropoffAddress(e.target.value)}
                  placeholder="Ej: Chacra 148 Torre 2"
                  className="mt-1.5 w-full rounded-lg border border-[#1E3356] bg-[#050A14] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="order-package" className="block text-sm font-medium text-slate-200">
                Detalle del paquete
              </label>
              <input
                id="order-package"
                type="text"
                value={packageDescription}
                onChange={(e) => setPackageDescription(e.target.value)}
                placeholder="Ej: Caja mediana con panificados, mantener derecha"
                className="mt-1.5 w-full rounded-lg border border-[#1E3356] bg-[#050A14] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-[#38BDF8] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="order-urgency" className="block text-sm font-medium text-slate-200">
                  Prioridad
                </label>
                <select
                  id="order-urgency"
                  value={urgency}
                  onChange={(e) => setUrgency(e.target.value as OrderUrgency)}
                  className="mt-1.5 w-full rounded-lg border border-[#1E3356] bg-[#050A14] px-3.5 py-2.5 text-sm text-white focus:border-[#38BDF8] focus:outline-none"
                >
                  <option value="normal">Normal</option>
                  <option value="urgente">Urgente</option>
                </select>
              </div>

              <div>
                <label htmlFor="order-weather" className="block text-sm font-medium text-slate-200">
                  Clima observado en zona
                </label>
                <select
                  id="order-weather"
                  value={weatherCondition}
                  onChange={(e) => setWeatherCondition(e.target.value as WeatherCondition)}
                  className="mt-1.5 w-full rounded-lg border border-[#1E3356] bg-[#050A14] px-3.5 py-2.5 text-sm text-white focus:border-[#38BDF8] focus:outline-none"
                >
                  {(Object.keys(WEATHER_LABELS) as WeatherCondition[]).map((w) => (
                    <option key={w} value={w}>
                      {WEATHER_LABELS[w]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="order-notes" className="block text-sm font-medium text-slate-200">
                Indicaciones para el repartidor (opcional)
              </label>
              <textarea
                id="order-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Ej: Llamar al llegar, portón azul."
                className="mt-1.5 w-full rounded-lg border border-[#1E3356] bg-[#050A14] px-3.5 py-2 text-sm text-white placeholder:text-slate-500 focus:border-[#38BDF8] focus:outline-none"
              />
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
                disabled={submitting}
                className="cursor-pointer rounded-lg bg-[#0EA5E9] px-5 py-2 text-sm font-semibold text-[#04101F] transition-colors hover:bg-[#38BDF8] disabled:opacity-50"
              >
                {submitting ? 'Guardando...' : 'Registrar envío'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
