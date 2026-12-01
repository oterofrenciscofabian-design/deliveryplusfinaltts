import { classifyLocationFreshness, type LocationFreshnessResult } from '../domain/pilotPolicy';

export interface MapProviderAlternative {
  provider: string;
  startingCostUsdMonth: string;
  commercialAllowedOnFreeTier: boolean;
  notes: string;
}

export interface MapProviderAdapter {
  id: string;
  name: string;
  enabled: boolean;
  commercialApproved: boolean;
  tileUrlTemplate: string | null;
  tileSize: number;
  zoomOffset: number;
  maxZoom: number;
  attribution: string | null;
  disabledReason: string;
  alternatives: MapProviderAlternative[];
  formatSignalState: (params: {
    permissionState: 'granted' | 'denied' | 'unavailable';
    trackingActive: boolean;
    recordedAt?: string | null;
  }) => LocationFreshnessResult;
}

const PILOT_MAP_ALTERNATIVES: MapProviderAlternative[] = [
  {
    provider: 'MapTiler Cloud (Flex USD 30/mes — pendiente de habilitación)',
    startingCostUsdMonth: 'USD 30 / mes (25.000 sesiones + 500.000 requests; excedente USD 2,50 / 1.000 sesiones)',
    commercialAllowedOnFreeTier: false,
    notes:
      'Requiere aprobar pruebas reales de GPS, restringir VITE_MAPTILER_API_KEY en Allowed HTTP Origins, fijar spending limit y activar VITE_MAP_TILES_ENABLED=true.',
  },
  {
    provider: 'Stadia Maps (alternativa evaluada)',
    startingCostUsdMonth: 'Desde USD 20 / mes (plan Starter comercial)',
    commercialAllowedOnFreeTier: false,
    notes: 'Alternativa comercial si cambiás de proveedor.',
  },
];

function isMapTilerKeyConfigured(rawKey: string): boolean {
  const key = rawKey.trim();
  return (
    key.length > 0 &&
    key !== 'YOUR_MAPTILER_PUBLIC_KEY' &&
    key !== 'MY_MAPTILER_API_KEY' &&
    key !== 'OPCIONAL_REEMPLAZAR_CON_TU_CLAVE_MAPTILER'
  );
}

/**
 * Resuelve el adaptador comercial Leaflet + MapTiler Cloud (Flex USD 30/mes).
 * Permanece desactivado hasta que VITE_MAP_TILES_ENABLED='true' y exista VITE_MAPTILER_API_KEY.
 * Nunca usa tile.openstreetmap.org porque la política de OSM prohíbe su uso comercial directo.
 */
export function resolvePilotMapAdapter(
  explicitKey?: string,
  explicitTilesEnabled?: boolean
): MapProviderAdapter {
  const viteEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const rawKey = explicitKey ?? (viteEnv?.VITE_MAPTILER_API_KEY ?? '');
  const tilesEnabled =
    explicitTilesEnabled ?? String(viteEnv?.VITE_MAP_TILES_ENABLED ?? '').toLowerCase() === 'true';

  if (!tilesEnabled) {
    return {
      id: 'maptiler-locked-pending-tests',
      name: 'Leaflet + MapTiler Cloud (desactivado hasta pruebas reales)',
      enabled: false,
      commercialApproved: true,
      tileUrlTemplate: null,
      tileSize: 512,
      zoomOffset: -1,
      maxZoom: 20,
      attribution: null,
      disabledReason:
        'El mapa permanece desactivado hasta completar las pruebas de Auth/RLS (4 roles), permisos reales de ubicación, señales autorizadas y detección de señal vencida, y habilitar VITE_MAP_TILES_ENABLED=true.',
      alternatives: PILOT_MAP_ALTERNATIVES,
      formatSignalState(params) {
        return classifyLocationFreshness(params);
      },
    };
  }

  if (!isMapTilerKeyConfigured(rawKey)) {
    return {
      id: 'maptiler-awaiting-key',
      name: 'Leaflet + MapTiler Cloud (esperando VITE_MAPTILER_API_KEY)',
      enabled: false,
      commercialApproved: true,
      tileUrlTemplate: null,
      tileSize: 512,
      zoomOffset: -1,
      maxZoom: 20,
      attribution: null,
      disabledReason:
        'Falta configurar VITE_MAPTILER_API_KEY (clave pública de cliente restringida por Allowed HTTP Origins y con límite de gasto mensual en MapTiler Cloud).',
      alternatives: PILOT_MAP_ALTERNATIVES,
      formatSignalState(params) {
        return classifyLocationFreshness(params);
      },
    };
  }

  const encodedKey = encodeURIComponent(rawKey.trim());
  return {
    id: 'maptiler-cloud-flex',
    name: 'Leaflet + MapTiler Cloud (comercial)',
    enabled: true,
    commercialApproved: true,
    tileUrlTemplate: `https://api.maptiler.com/maps/streets-v2-dark/{z}/{x}/{y}.png?key=${encodedKey}`,
    tileSize: 512,
    zoomOffset: -1,
    maxZoom: 20,
    attribution:
      '&copy; <a href="https://www.maptiler.com/copyright/" target="_blank" rel="noopener noreferrer">MapTiler</a> &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>',
    disabledReason: '',
    alternatives: PILOT_MAP_ALTERNATIVES,
    formatSignalState(params) {
      return classifyLocationFreshness(params);
    },
  };
}

export const DISABLED_PILOT_MAP_ADAPTER = resolvePilotMapAdapter('', false);
