import type { WeatherCondition } from './dispatch';

export interface ObservedWeatherData {
  locationName: string;
  temperatureC: number;
  feelsLikeC: number;
  humidityPct: number;
  windKmh: number;
  conditionId: number;
  description: string;
  mappedCondition: WeatherCondition;
  observedAt: string;
}

export interface ForecastSlotData {
  forecastAt: string;
  temperatureC: number;
  precipitationProbabilityPct: number;
  description: string;
  mappedCondition: WeatherCondition;
}

export interface OperationalWeatherAdvice {
  level: 'normal' | 'precaucion' | 'alerta';
  title: string;
  summary: string;
  isOperationalAdvice: true;
}

export interface LiveWeatherPayload {
  status: 'live' | 'unavailable';
  displayLabel: string;
  provider: 'OpenWeather';
  attributionText: string;
  attributionUrl: string;
  commercialNote: string;
  fetchedAt: string;
  error: string | null;
  observed: ObservedWeatherData | null;
  forecast: ForecastSlotData[];
  operationalAdvice: OperationalWeatherAdvice | null;
}

export const OPENWEATHER_ATTRIBUTION_TEXT = 'Datos meteorológicos proporcionados por OpenWeather';
export const OPENWEATHER_ATTRIBUTION_URL = 'https://openweathermap.org/';
export const OPENWEATHER_COMMERCIAL_NOTE =
  'Plan Free estándar (Current Weather + Forecast 5d/3h, hasta 60 req/min y 1M/mes; uso comercial permitido bajo ODbL con atribución visible).';

export function mapOpenWeatherCodeToCondition(weatherId: number): WeatherCondition {
  // 2xx = Thunderstorm, 3xx = Drizzle, 5xx = Rain
  if (weatherId >= 200 && weatherId < 300) {
    return 'tormenta';
  }
  if (weatherId >= 502 && weatherId < 600) {
    return 'tormenta';
  }
  if ((weatherId >= 300 && weatherId < 400) || (weatherId >= 500 && weatherId <= 501)) {
    return 'lluvia_ligera';
  }
  return 'despejado';
}

export function deriveOperationalWeatherAdvice(
  observed: ObservedWeatherData | null,
  forecast: ForecastSlotData[]
): OperationalWeatherAdvice | null {
  if (!observed) {
    return null;
  }

  const upcomingStorm = forecast.some((slot) => slot.mappedCondition === 'tormenta');
  const upcomingRain = forecast.some(
    (slot) =>
      slot.mappedCondition === 'lluvia_ligera' || slot.precipitationProbabilityPct >= 50
  );

  if (observed.mappedCondition === 'tormenta' || upcomingStorm || observed.windKmh >= 45) {
    return {
      level: 'alerta',
      title: 'Priorizar vehículos cerrados y resguardo en base',
      summary:
        'Se observa tormenta, viento fuerte o probabilidad alta en las próximas horas. Sugerí asignación a repartidores con auto o equipo impermeable verificado y confirmá tiempos antes de despachar.',
      isOperationalAdvice: true,
    };
  }

  if (observed.mappedCondition === 'lluvia_ligera' || upcomingRain) {
    return {
      level: 'precaucion',
      title: 'Preparar equipo de lluvia en base Villa Cabello',
      summary:
        'Hay lluvia ligera o chance relevante de precipitaciones en las próximas horas. Priorizá repartidores con equipo de lluvia listo sin bloquear turnos ni pedidos.',
      isOperationalAdvice: true,
    };
  }

  return {
    level: 'normal',
    title: 'Operación normal sin alertas climáticas',
    summary:
      'Las condiciones observadas y próximas no muestran lluvia ni ráfagas intensas para la zona.',
    isOperationalAdvice: true,
  };
}

export function parseOpenWeatherResponses(params: {
  currentJson: Record<string, unknown>;
  forecastJson?: Record<string, unknown> | null;
  fetchedAtIso?: string;
}): LiveWeatherPayload {
  const fetchedAt = params.fetchedAtIso ?? new Date().toISOString();
  const c = params.currentJson;

  const main = (c.main ?? {}) as Record<string, unknown>;
  const wind = (c.wind ?? {}) as Record<string, unknown>;
  const weatherArr = Array.isArray(c.weather) ? (c.weather as Record<string, unknown>[]) : [];
  const primary = weatherArr[0] ?? {};

  if (typeof main.temp !== 'number') {
    throw new Error('La respuesta de OpenWeather no contiene temperatura observada válida.');
  }

  const conditionId = typeof primary.id === 'number' ? primary.id : 800;
  const descriptionRaw =
    typeof primary.description === 'string' && primary.description.trim().length > 0
      ? primary.description.trim()
      : 'Sin descripción';
  const description = descriptionRaw.charAt(0).toUpperCase() + descriptionRaw.slice(1);

  const dtSec = typeof c.dt === 'number' ? c.dt : Math.floor(Date.now() / 1000);
  const windMs = typeof wind.speed === 'number' ? wind.speed : 0;

  const observed: ObservedWeatherData = {
    locationName:
      typeof c.name === 'string' && c.name.trim().length > 0
        ? `${c.name.trim()}, Misiones`
        : 'Villa Cabello, Posadas',
    temperatureC: Math.round(main.temp * 10) / 10,
    feelsLikeC:
      typeof main.feels_like === 'number'
        ? Math.round(main.feels_like * 10) / 10
        : Math.round(main.temp * 10) / 10,
    humidityPct: typeof main.humidity === 'number' ? Math.round(main.humidity) : 0,
    windKmh: Math.round(windMs * 3.6),
    conditionId,
    description,
    mappedCondition: mapOpenWeatherCodeToCondition(conditionId),
    observedAt: new Date(dtSec * 1000).toISOString(),
  };

  const forecastList = Array.isArray(params.forecastJson?.list)
    ? (params.forecastJson?.list as Record<string, unknown>[])
    : [];

  const forecast: ForecastSlotData[] = forecastList.slice(0, 4).flatMap((item) => {
    const fMain = (item.main ?? {}) as Record<string, unknown>;
    const fWeatherArr = Array.isArray(item.weather)
      ? (item.weather as Record<string, unknown>[])
      : [];
    const fPrimary = fWeatherArr[0] ?? {};
    if (typeof item.dt !== 'number' || typeof fMain.temp !== 'number') {
      return [];
    }
    const fId = typeof fPrimary.id === 'number' ? fPrimary.id : 800;
    const fDescRaw =
      typeof fPrimary.description === 'string' && fPrimary.description.trim().length > 0
        ? fPrimary.description.trim()
        : 'Sin descripción';
    const fDesc = fDescRaw.charAt(0).toUpperCase() + fDescRaw.slice(1);
    const pop = typeof item.pop === 'number' ? Math.round(item.pop * 100) : 0;

    return [
      {
        forecastAt: new Date(item.dt * 1000).toISOString(),
        temperatureC: Math.round(fMain.temp * 10) / 10,
        precipitationProbabilityPct: Math.min(100, Math.max(0, pop)),
        description: fDesc,
        mappedCondition: mapOpenWeatherCodeToCondition(fId),
      },
    ];
  });

  return {
    status: 'live',
    displayLabel: observed.description,
    provider: 'OpenWeather',
    attributionText: OPENWEATHER_ATTRIBUTION_TEXT,
    attributionUrl: OPENWEATHER_ATTRIBUTION_URL,
    commercialNote: OPENWEATHER_COMMERCIAL_NOTE,
    fetchedAt,
    error: null,
    observed,
    forecast,
    operationalAdvice: deriveOperationalWeatherAdvice(observed, forecast),
  };
}

export function buildUnavailableWeatherPayload(errorMessage: string): LiveWeatherPayload {
  return {
    status: 'unavailable',
    displayLabel: 'Clima no disponible',
    provider: 'OpenWeather',
    attributionText: OPENWEATHER_ATTRIBUTION_TEXT,
    attributionUrl: OPENWEATHER_ATTRIBUTION_URL,
    commercialNote: OPENWEATHER_COMMERCIAL_NOTE,
    fetchedAt: new Date().toISOString(),
    error: errorMessage,
    observed: null,
    forecast: [],
    operationalAdvice: null,
  };
}
