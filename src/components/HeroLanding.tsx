import { useState } from 'react';
import { ArrowRight, MapPin, ShieldCheck, Users, CloudRain, Mic } from 'lucide-react';
import type { PilotMetrics } from '../domain/dispatch';
import type { AppSection } from './TopNav';

interface HeroLandingProps {
  metrics: PilotMetrics | null;
  onNavigate: (section: AppSection) => void;
  onOpenCreateOrder: () => void;
}

export function HeroLanding({ metrics, onNavigate, onOpenCreateOrder }: HeroLandingProps) {
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [boardImgFailed, setBoardImgFailed] = useState(false);

  return (
    <div className="space-y-16 pb-16">
      {/* Hero principal: estilo azul oscuro y negro con imagen de marca */}
      <section className="relative overflow-hidden border-b border-[#16233B] bg-[#05070B]">
        <div className="mx-auto grid max-w-7xl grid-cols-1 items-stretch gap-10 px-4 py-12 sm:px-6 lg:grid-cols-12 lg:px-8 lg:py-16">
          <div className="flex flex-col justify-center lg:col-span-6">
            <p className="text-sm font-medium text-[#38BDF8]">
              Piloto Villa Cabello · Posadas, Misiones
            </p>
            <h1 className="mt-3 max-w-xl text-balance text-4xl font-bold tracking-tight text-white sm:text-5xl">
              Logística hiperlocal clara para comercios, emprendedores y repartidores.
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-300">
              Delivery Plus conecta envíos reales de barrio con seguimiento transparente,
              asignación ordenada según disponibilidad y clima, e historial auditable de cada
              entrega.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() => onNavigate('operacion')}
                className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap shrink-0 rounded-lg bg-[#0EA5E9] px-5 py-3 text-sm font-semibold text-[#04101F] transition-colors hover:bg-[#38BDF8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#38BDF8]"
              >
                <span>Abrir centro operativo</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onOpenCreateOrder}
                className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap shrink-0 rounded-lg border border-[#243B61] bg-[#0A1324] px-5 py-3 text-sm font-medium text-slate-100 transition-colors hover:border-[#38BDF8]/60 hover:bg-[#0F1E38]"
              >
                Crear primer envío
              </button>
            </div>

            {/* Estado real del piloto (solo cifras verificadas del servidor) */}
            <div className="mt-10 grid grid-cols-3 gap-6 border-t border-[#16233B] pt-6">
              <div>
                <p className="text-xs text-slate-400">Perfiles cargados</p>
                <p className="mt-1 font-mono text-2xl font-semibold text-white tabular-nums">
                  {metrics ? metrics.totalProfiles : '—'}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Repartidores disponibles</p>
                <p className="mt-1 font-mono text-2xl font-semibold text-[#38BDF8] tabular-nums">
                  {metrics ? metrics.ridersAvailable : '—'}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Envíos en curso</p>
                <p className="mt-1 font-mono text-2xl font-semibold text-white tabular-nums">
                  {metrics ? metrics.ordersPending + metrics.ordersInProgress : '—'}
                </p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="relative h-full min-h-[340px] overflow-hidden rounded-xl border border-[#1B2E4E] bg-[#080F1D]">
              {!heroImgFailed ? (
                <img
                  src="/assets/aistudio/Imagen_de_ChatGPT_25_nov_2026__18_16_56_6e9777cf.png"
                  alt="Repartidor de Delivery Plus con estética azul oscuro y negro"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroImgFailed(true)}
                  className="h-full max-h-[520px] w-full object-cover object-center"
                />
              ) : (
                <div className="flex h-full min-h-[360px] flex-col items-center justify-center bg-gradient-to-br from-[#0B1528] to-[#05070B] p-8 text-center">
                  <MapPin className="h-10 w-10 text-[#38BDF8]" aria-hidden="true" />
                  <p className="mt-3 text-base font-semibold text-white">
                    Delivery Plus · Villa Cabello
                  </p>
                </div>
              )}
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#05070B] via-[#05070B]/30 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 p-6">
                <p className="text-xs font-medium text-[#38BDF8]">
                  Identidad visual del piloto
                </p>
                <p className="mt-1 text-sm text-slate-200">
                  Operación local en Posadas · Sin datos simulados ni métricas inventadas.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Qué está operativo hoy vs qué queda en etapa futura */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-7">
            <div>
              <h2 className="text-2xl font-bold text-white">
                01. Qué podés probar hoy en este MVP
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-400">
                Diseñado para validar la operación real en Villa Cabello (~1 comercio, 4
                emprendedores y 3 repartidores) antes de agregar costos fijos o pagos reales.
              </p>
            </div>

            <div className="divide-y divide-[#16233B] rounded-xl border border-[#16233B] bg-[#080F1D]">
              <div className="flex items-start gap-4 p-5">
                <Users className="mt-0.5 h-5 w-5 shrink-0 text-[#38BDF8]" aria-hidden="true" />
                <div>
                  <h3 className="text-base font-semibold text-white">
                    Perfiles separados y permisos por rol
                  </h3>
                  <p className="mt-1 text-sm text-slate-300">
                    Probá la vista como Operación, Comercio, Emprendedor o Repartidor. Cada rol ve
                    únicamente los envíos y acciones que le corresponden.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-4 p-5">
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#38BDF8]" aria-hidden="true" />
                <div>
                  <h3 className="text-base font-semibold text-white">
                    Estados validados por servidor e historial auditable
                  </h3>
                  <p className="mt-1 text-sm text-slate-300">
                    Cada cambio de estado queda guardado con hora local, actor responsable y motivo
                    obligatorio en cancelaciones o reclamos.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-4 p-5">
                <CloudRain className="mt-0.5 h-5 w-5 shrink-0 text-[#38BDF8]" aria-hidden="true" />
                <div>
                  <h3 className="text-base font-semibold text-white">
                    Condición climática declarada y sugerencia de asignación
                  </h3>
                  <p className="mt-1 text-sm text-slate-300">
                    Ante lluvia o tormenta, el sistema sugiere repartidores con vehículo cerrado o
                    equipo de lluvia, sin bloquear automáticamente a nadie.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-col justify-between space-y-6 lg:col-span-5">
            <div className="overflow-hidden rounded-xl border border-[#16233B] bg-[#080F1D]">
              {!boardImgFailed ? (
                <img
                  src="/assets/aistudio/Imagen_de_ChatGPT_25_nov_2026__18_17_37_ede6c81b.png"
                  alt="Visión de ecosistema Delivery Plus en Posadas Misiones"
                  referrerPolicy="no-referrer"
                  onError={() => setBoardImgFailed(true)}
                  className="aspect-square w-full object-cover object-center"
                />
              ) : (
                <div className="flex aspect-square items-center justify-center bg-[#0A1324] p-6 text-center text-sm text-slate-400">
                  Visión de producto Delivery Plus
                </div>
              )}
              <div className="border-t border-[#16233B] p-5">
                <div className="flex items-center gap-2 text-xs font-medium text-[#38BDF8]">
                  <Mic className="h-4 w-4" aria-hidden="true" />
                  <span>Visión futura (no activa en este MVP)</span>
                </div>
                <p className="mt-2 text-sm text-slate-300">
                  Los asistentes de voz (Valentina IA y Mateo IA), la billetera digital y el mapa
                  nacional quedan separados del MVP operativo hasta validar el piloto y definir
                  proveedores reales.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('piloto')}
                  className="mt-4 cursor-pointer text-sm font-medium text-[#38BDF8] hover:underline"
                >
                  Ver estado de decisiones pendientes →
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
