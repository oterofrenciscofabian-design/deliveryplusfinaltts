import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUnavailableWeatherPayload,
  parseOpenWeatherResponses,
} from './weather';

test('parseOpenWeatherResponses parses observed + forecast and separates operational advice', () => {
  const payload = parseOpenWeatherResponses({
    currentJson: {
      name: 'Posadas',
      dt: 1796040000,
      main: { temp: 24.4, feels_like: 25.1, humidity: 82 },
      wind: { speed: 5.5 },
      weather: [{ id: 500, description: 'lluvia ligera' }],
    },
    forecastJson: {
      list: [
        {
          dt: 1796050800,
          main: { temp: 22.8 },
          pop: 0.75,
          weather: [{ id: 201, description: 'tormenta con lluvia' }],
        },
      ],
    },
    fetchedAtIso: '2026-11-30T12:00:00.000Z',
  });

  assert.equal(payload.status, 'live');
  assert.equal(payload.provider, 'OpenWeather');
  assert.equal(payload.attributionUrl, 'https://openweathermap.org/');
  assert.equal(payload.observed?.temperatureC, 24.4);
  assert.equal(payload.observed?.windKmh, 20);
  assert.equal(payload.observed?.mappedCondition, 'lluvia_ligera');
  assert.equal(payload.forecast.length, 1);
  assert.equal(payload.forecast[0].precipitationProbabilityPct, 75);
  assert.equal(payload.operationalAdvice?.isOperationalAdvice, true);
  assert.equal(payload.operationalAdvice?.level, 'alerta');
});

test('buildUnavailableWeatherPayload returns explicit Clima no disponible with real error', () => {
  const unavailable = buildUnavailableWeatherPayload('Falta configurar OPENWEATHER_API_KEY.');
  assert.equal(unavailable.status, 'unavailable');
  assert.equal(unavailable.displayLabel, 'Clima no disponible');
  assert.equal(unavailable.observed, null);
  assert.equal(unavailable.forecast.length, 0);
  assert.ok(unavailable.error?.includes('OPENWEATHER_API_KEY'));
});
