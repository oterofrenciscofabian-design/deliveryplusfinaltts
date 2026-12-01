import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { formatLocalDateTime, VEHICLE_LABELS } from '../domain/dispatch';
import type { RiderLocationView } from '../domain/pilotPolicy';
import type { MapProviderAdapter } from '../infrastructure/mapAdapter';

// Centro operativo: Villa Cabello, Posadas, Misiones
const VILLA_CABELLO_CENTER: [number, number] = [-27.3671, -55.936];
const DEFAULT_ZOOM = 14;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

interface LeafletPilotMapProps {
  adapter: MapProviderAdapter;
  locations: RiderLocationView[];
}

export function LeafletPilotMap({ adapter, locations }: LeafletPilotMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);

  const visibleMarkers = locations.filter(
    (loc) =>
      loc.trackingActive &&
      loc.permissionState === 'granted' &&
      Number.isFinite(loc.lat) &&
      Number.isFinite(loc.lng) &&
      !(loc.lat === 0 && loc.lng === 0)
  );

  useEffect(() => {
    if (!adapter.enabled || !adapter.tileUrlTemplate || !containerRef.current) {
      return;
    }

    const map = L.map(containerRef.current, {
      center: VILLA_CABELLO_CENTER,
      zoom: DEFAULT_ZOOM,
      zoomControl: true,
    });

    L.tileLayer(adapter.tileUrlTemplate, {
      tileSize: adapter.tileSize,
      zoomOffset: adapter.zoomOffset,
      maxZoom: adapter.maxZoom,
      attribution: adapter.attribution ?? '',
    }).addTo(map);

    const layerGroup = L.layerGroup().addTo(map);
    mapRef.current = map;
    markersLayerRef.current = layerGroup;

    return () => {
      markersLayerRef.current = null;
      mapRef.current = null;
      map.remove();
    };
  }, [
    adapter.enabled,
    adapter.tileUrlTemplate,
    adapter.tileSize,
    adapter.zoomOffset,
    adapter.maxZoom,
    adapter.attribution,
  ]);

  useEffect(() => {
    const map = mapRef.current;
    const layerGroup = markersLayerRef.current;
    if (!map || !layerGroup) return;

    layerGroup.clearLayers();

    const coords: [number, number][] = [];
    for (const loc of visibleMarkers) {
      const isLive = loc.freshness.state === 'live';
      const stroke = isLive ? '#38BDF8' : '#F59E0B';
      const fill = isLive ? '#0EA5E9' : '#D97706';

      const marker = L.circleMarker([loc.lat, loc.lng], {
        radius: 9,
        color: stroke,
        weight: 2.5,
        fillColor: fill,
        fillOpacity: 0.85,
      });

      const vehicleText = loc.vehicle ? VEHICLE_LABELS[loc.vehicle] : 'Repartidor';
      const orderText = loc.activeOrderCode
        ? `Envío ${escapeHtml(loc.activeOrderCode)}`
        : 'Disponible sin envío asignado';
      const accuracyText =
        typeof loc.accuracyMeters === 'number' ? ` · ±${loc.accuracyMeters} m` : '';

      marker.bindPopup(
        `<div style="font-family:system-ui,sans-serif;font-size:12px;line-height:1.45;color:#0f172a;">
          <strong>${escapeHtml(loc.riderName)}</strong> (${escapeHtml(vehicleText)})<br/>
          <span>${orderText}</span><br/>
          <span>${escapeHtml(loc.freshness.label)}${escapeHtml(accuracyText)}</span><br/>
          <span>Última lectura: ${escapeHtml(formatLocalDateTime(loc.recordedAt))}</span>
        </div>`
      );

      marker.addTo(layerGroup);
      coords.push([loc.lat, loc.lng]);
    }

    if (coords.length === 1) {
      map.setView(coords[0], 15);
    } else if (coords.length > 1) {
      map.fitBounds(L.latLngBounds(coords), { padding: [36, 36], maxZoom: 16 });
    } else {
      map.setView(VILLA_CABELLO_CENTER, DEFAULT_ZOOM);
    }
  }, [visibleMarkers]);

  return (
    <div className="relative overflow-hidden rounded-xl border border-[#16233B] bg-[#050A14]">
      <div
        ref={containerRef}
        className="h-72 w-full sm:h-80"
        aria-label="Mapa operativo de Villa Cabello, Posadas"
      />
      {visibleMarkers.length === 0 && (
        <div className="pointer-events-none absolute inset-x-3 bottom-3 z-[400] rounded-lg border border-[#1E3356] bg-[#080F1D]/90 px-3.5 py-2.5 text-xs text-slate-200 backdrop-blur">
          Sin ubicaciones activas autorizadas en este momento. No se muestran marcadores ficticios.
        </div>
      )}
    </div>
  );
}
