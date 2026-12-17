// Run offline with node --test tests/production.test.mjs (Node 22+).
import test from "node:test";
import assert from "node:assert/strict";
import stations, { decode, withHistory } from "../api/stations.js";
import forecast from "../api/forecast.js";
import {
  HOUR,
  align,
  band,
  cities,
  forecastURL,
  parseForecast,
  readWorld,
  scaleIndia,
} from "../air-data.mjs";

const hour = Date.parse("2026-12-17T18:30:00Z"); // Midnight in Delhi.
const now = hour + 40 * 60000;
const iso = (ms) => new Date(ms).toISOString();
const station = (value, time = hour) => ({
  station_id: "A",
  station_name: "North",
  aqi_value: value,
  last_reading_time: iso(time),
});
const snapshot = (at = hour) => ({
  last_updated: iso(at),
  delhi: { current_aqi: 150 },
  stations: [station(90, at)],
});
const hourly = (hours, values) => ({
  hourly: {
    time: hours.map((h) => (hour + h * HOUR) / 1000),
    us_aqi: values,
    pm2_5: values,
    pm10: values,
  },
});

test("City request uses local timezone and absolute seconds", () => {
  const url = new URL(forecastURL(cities.find((c) => c.name === "Delhi")));
  assert.equal(url.searchParams.get("timezone"), "Asia/Kolkata");
  assert.equal(url.searchParams.get("timeformat"), "unixtime");
});

test("Keep the current half-offset hour, zero and gaps, trimming only empty tails", () => {
  const data = hourly([-1, 0, 2, 3, 4, 5], [83, 0, 32.7, null, null, null]);
  data.hourly.pm10 = [94, 0, 51.2, 55, null, null];
  const rows = parseForecast(data, now);
  assert.deepEqual(
    rows.map((r) => r.timestamp),
    [hour, hour + HOUR, hour + 2 * HOUR, hour + 3 * HOUR],
  );
  assert.deepEqual(
    rows.map((r) => r.us_aqi),
    [0, null, 33, null],
  );
  assert.deepEqual(
    rows.map((r) => r.pm10),
    [0, null, 51.2, 55],
  );
  assert.equal(align(rows, hour + HOUR)[0].us_aqi, null);
  assert.deepEqual(align(rows, hour + 4 * HOUR), []);
});

test("Duplicate timestamps, mismatched arrays and expired forecasts", () => {
  assert.throws(() => parseForecast(hourly([0, 0], [1, 2]), now));
  assert.throws(() => parseForecast(hourly([0], [1, 2]), now));
  assert.deepEqual(parseForecast(hourly([-2, -1], [20, 30]), now), []);
});

test("India and US bands are distinct and never label missing data as good", () => {
  assert.equal(band(125, scaleIndia).label, "Moderate");
  assert.equal(band(125).label, "Unhealthy for sensitive groups");
  assert.equal(band(null).position, null);
  assert.equal(band(0).position, 0);
});

test("Global readings reject stale, future and wrong-location values independently", () => {
  const city = cities[0];
  const sample = (at, latitude = city.lat) => ({
    latitude,
    longitude: city.lon,
    current: { time: at / 1000, us_aqi: 0, pm2_5: 0 },
  });
  const data = [
    sample(now),
    sample(now - 4 * HOUR),
    sample(now + HOUR),
    sample(now, 0),
  ];
  const rows = readWorld(
    data.map(() => city),
    data,
    now,
  );
  assert.deepEqual(
    rows.map((r) => r.aqi),
    [0, null, null, null],
  );
});

test("Indian station timestamps, deduplication, missing readings and history gaps", () => {
  const data = snapshot();
  data.last_updated = "18-12-2026 00:00:00";
  data.stations = [
    station("0"),
    station(180, hour - HOUR),
    station(null),
    { ...station(20), station_id: "B", is_reporting: false },
  ];
  const report = decode(data, true, now);
  assert.equal(report.timestamp, hour);
  assert.deepEqual(
    report.stations.map((s) => s.aqi),
    [0],
  );
  const full = withHistory(report, {
    "2026-12-17T16:00Z": { _delhi: 99, A: "0" },
  });
  assert.equal(full.history.length, 25);
  assert.deepEqual(full.history.slice(-3), [99, null, 150]);
  assert.deepEqual(full.stations[0].history.slice(-3), [0, null, 0]);
});

test("Expired or future city snapshots and stations without valid AQI are rejected", () => {
  for (const at of [now - 25 * HOUR, now + HOUR]) {
    assert.throws(() =>
      decode({ ...snapshot(), last_updated: iso(at) }, true, now),
    );
    assert.throws(() =>
      decode({ ...snapshot(), stations: [station(21, at)] }, true, now),
    );
  }
  for (const value of [null, "", "NA", false, -1, 501]) {
    assert.throws(() =>
      decode({ ...snapshot(), stations: [station(value)] }, true, now),
    );
  }
});

// Real handlers, stubbed clock and fetch. No calls reach external providers.
async function request(t, handler, provider, query = {}) {
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", provider);
  const res = {
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(code) {
      this.code = code;
      return this;
    },
    json(body) {
      this.body = body;
    },
  };
  await handler({ method: "GET", query }, res);
  return res;
}

test("A fresher verified IITM report replaces a stale primary even if history fails", async (t) => {
  const backup = {
    time: "18 Dec 2026, 00:00 IST",
    aqi: 70,
    fromFeed: true,
    stations: [station(42)],
  };
  const res = await request(
    t,
    stations,
    async (url) => {
      if (url.includes("/history/")) throw Error("No archive");
      if (url.includes("tropmet"))
        return new Response(
          "<script>window.EWS_CHAT = " + JSON.stringify(backup) + ";</script>",
        );
      return Response.json({ success: true, data: snapshot(hour - 6 * HOUR) });
    },
    { refresh: "1" },
  );
  assert.equal(res.code, 200);
  assert.equal(res.body.source, "IITM AIRWISE");
  assert.equal(res.body.timestamp, hour);
  assert.equal(res.body.stations[0].history.at(-1), 42);
  assert.equal(res.headers["Vercel-CDN-Cache-Control"], undefined);
});

test("No fabricated readings when all station feeds fail", async (t) => {
  const res = await request(t, stations, async () => {
    throw Error("Offline");
  });
  assert.equal(res.code, 503);
  assert.deepEqual(res.body.stations, []);
});

test("Forecast endpoint rejects a successful HTTP response with no usable data", async (t) => {
  const res = await request(
    t,
    forecast,
    async () => Response.json(hourly([0, 1], [null, null])),
    { city: "0" },
  );
  assert.equal(res.code, 503);
});

test("Off-grid samples must not disappear silently", () => {
  const data = hourly([0, 1], [10, 15]);
  data.hourly.time[1] += 1;
  assert.throws(() => parseForecast(data, now));
});

test("World values without coordinates cannot be attributed to a city", () => {
  const unknown = { current: { time: now / 1000, us_aqi: 123 } };
  assert.equal(readWorld([cities[0]], [unknown], now)[0].aqi, null);
});

test("A null station row does not discard a valid report", () => {
  const data = snapshot();
  data.stations.unshift(null);
  assert.deepEqual(
    decode(data, true, now).stations.map((s) => s.aqi),
    [90],
  );
});
