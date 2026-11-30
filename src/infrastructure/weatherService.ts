import {
  buildUnavailableWeatherPayload,
  parseOpenWeatherResponses,
  type LiveWeatherPayload,
} from '../domain/weather.ts';

const WEATHER_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutos para cuidar cuota comercial

let cachedWeather: { expiresAt: number; payload: LiveWeatherPayload } | null = null;

function readOpenWeatherConfig() {
  const apiKey = (process.env.OPENWEATHER_API_KEY ?? '').trim();
  const lat = (process.env.PILOT_WEATHER_LAT ?? '-27.3671').trim();
  const lon = (process.env.PILOT_WEATHER_LON ?? '-55.9360').trim();
  const isPlaceholder =
    apiKey.length === 0 || apiKey === 'MY_OPENWEATHER_API_KEY' || apiKey.startsWith('YOUR_');

  return { apiKey, lat, lon, isPlaceholder };
}

export function clearWeatherCacheForTest() {
  cachedWeather = null;
}

export async function getPilotLiveWeather(): Promise<LiveWeatherPayload> {
  const { apiKey, lat, lon, isPlaceholder } = readOpenWeatherConfig();

  if (isPlaceholder) {
    return buildUnavailableWeatherPayload(
      'Falta configurar OPENWEATHER_API_KEY en el servidor (solo variable privada, nunca en el cliente).'
    );
  }

  const now = Date.now();
  if (cachedWeather && cachedWeather.expiresAt > now) {
    return cachedWeather.payload;
  }

  try {
    const currentUrl = new URL('https://api.openweathermap.org/data/2.5/weather');
    currentUrl.searchParams.set('lat', lat);
    currentUrl.searchParams.set('lon', lon);
    currentUrl.searchParams.set('units', 'metric');
    currentUrl.searchParams.set('lang', 'es');
    currentUrl.searchParams.set('appid', apiKey);

    const forecastUrl = new URL('https://api.openweathermap.org/data/2.5/forecast');
    forecastUrl.searchParams.set('lat', lat);
    forecastUrl.searchParams.set('lon', lon);
    forecastUrl.searchParams.set('units', 'metric');
    forecastUrl.searchParams.set('lang', 'es');
    forecastUrl.searchParams.set('cnt', '4');
    forecastUrl.searchParams.set('appid', apiKey);

    const [currentRes, forecastRes] = await Promise.all([
      fetch(currentUrl.toString(), { signal: AbortSignal.timeout(6000) }),
      fetch(forecastUrl.toString(), { signal: AbortSignal.timeout(6000) }),
    ]);

    if (!currentRes.ok) {
      const errBody = await currentRes.json().catch(() => ({})) as Record<string, unknown>;
      const providerMsg =
        typeof errBody.message === 'string' ? errBody.message : `HTTP ${currentRes.status}`;
      return buildUnavailableWeatherPayload(
        `OpenWeather devolvió error (${currentRes.status}): ${providerMsg}`
      );
    }

    const currentJson = (await currentRes.json()) as Record<string, unknown>;
    const forecastJson = forecastRes.ok
      ? ((await forecastRes.json()) as Record<string, unknown>)
      : null;

    const payload = parseOpenWeatherResponses({
      currentJson,
      forecastJson,
      fetchedAtIso: new Date().toISOString(),
    });

    cachedWeather = {
      expiresAt: now + WEATHER_CACHE_TTL_MS,
      payload,
    };

    return payload;
  } catch (err) {
    const safeMsg =
      err instanceof Error
        ? err.message.replace(/appid=[^&\s]+/gi, 'appid=[OCULTO]')
        : 'Error de red al consultar OpenWeather.';
    return buildUnavailableWeatherPayload(`No se pudo consultar OpenWeather: ${safeMsg}`);
  }
}
