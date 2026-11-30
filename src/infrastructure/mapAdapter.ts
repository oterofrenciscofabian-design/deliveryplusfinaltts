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
  attribution: string | null;
  disabledReason: string;
  alternatives: MapProviderAlternative[];
  formatSignalState: (params: {
    permissionState: 'granted' | 'denied' | 'unavailable';
    trackingActive: boolean;
    recordedAt?: string | null;
  }) => LocationFreshnessResult;
}

/**
 * Adaptador desacoplado de mapa para el piloto.
 * Mantiene los tiles desactivados hasta aprobar proveedor comercial y validar tracking en dispositivos reales.
 * No usa tile.openstreetmap.org porque la Tile Usage Policy de OSM prohíbe depender de sus servidores públicos en operación comercial.
 */
export const DISABLED_PILOT_MAP_ADAPTER: MapProviderAdapter = {
  id: 'disabled-awaiting-commercial-tiles',
  name: 'Leaflet (desactivado hasta aprobar proveedor de tiles)',
  enabled: false,
  commercialApproved: false,
  tileUrlTemplate: null,
  attribution: null,
  disabledReason:
    'Mapa interactivo desactivado intencionalmente: no se utilizan tiles públicos de OpenStreetMap para uso comercial y aún no hay proveedor pago aprobado ni pruebas en teléfonos reales.',
  alternatives: [
    {
      provider: 'Stadia Maps (tiles vectoriales/raster OSM)',
      startingCostUsdMonth: 'Desde USD 20 / mes (plan Starter comercial)',
      commercialAllowedOnFreeTier: false,
      notes: 'Plan gratuito no habilitado para uso comercial; requiere clave/dominio autorizado.',
    },
    {
      provider: 'MapTiler Cloud',
      startingCostUsdMonth: 'Desde USD 30 / mes (plan Flex/commercial)',
      commercialAllowedOnFreeTier: false,
      notes: 'Plan gratuito limitado a desarrollo/no comercial.',
    },
  ],
  formatSignalState(params) {
    return classifyLocationFreshness(params);
  },
};
