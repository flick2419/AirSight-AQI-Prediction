// The API returns absolute instants. Formatting, day boundaries and display use the selected city.
export const HOUR = 3600000;
export const cities = [
  ["Delhi", "India", 28.6139, 77.209, "Asia/Kolkata"],
  ["Noida", "India", 28.5355, 77.391, "Asia/Kolkata"],
  ["Greater Noida", "India", 28.4744, 77.504, "Asia/Kolkata"],
  ["Gurugram", "India", 28.4595, 77.0266, "Asia/Kolkata"],
  ["Ghaziabad", "India", 28.6692, 77.4538, "Asia/Kolkata"],
  ["Mumbai", "India", 19.076, 72.8777, "Asia/Kolkata"],
  ["Kolkata", "India", 22.5726, 88.3639, "Asia/Kolkata"],
  ["Hanoi", "Vietnam", 21.0285, 105.8542, "Asia/Ho_Chi_Minh"],
  ["Ho Chi Minh City", "Vietnam", 10.8231, 106.6297, "Asia/Ho_Chi_Minh"],
  ["Da Nang", "Vietnam", 16.0544, 108.2022, "Asia/Ho_Chi_Minh"],
  ["Haiphong", "Vietnam", 20.8449, 106.6881, "Asia/Ho_Chi_Minh"],
  ["Can Tho", "Vietnam", 10.0452, 105.7469, "Asia/Ho_Chi_Minh"],
  ["Hue", "Vietnam", 16.4637, 107.5909, "Asia/Ho_Chi_Minh"],
  ["Ha Long", "Vietnam", 20.951, 107.08, "Asia/Ho_Chi_Minh"],
  ["Nha Trang", "Vietnam", 12.2388, 109.1967, "Asia/Ho_Chi_Minh"],
  ["Lahore", "Pakistan", 31.52, 74.3587, "Asia/Karachi"],
  ["Karachi", "Pakistan", 24.86, 67.01, "Asia/Karachi"],
  ["Beijing", "China", 39.9042, 116.4074, "Asia/Shanghai"],
  ["Shanghai", "China", 31.2304, 121.4737, "Asia/Shanghai"],
  ["Guangzhou", "China", 23.1291, 113.2644, "Asia/Shanghai"],
  ["Tokyo", "Japan", 35.6762, 139.6503, "Asia/Tokyo"],
  ["Seoul", "South Korea", 37.5665, 126.978, "Asia/Seoul"],
  ["Bangkok", "Thailand", 13.7563, 100.5018, "Asia/Bangkok"],
  ["Chiang Mai", "Thailand", 18.7883, 98.9853, "Asia/Bangkok"],
  ["Jakarta", "Indonesia", -6.2088, 106.8456, "Asia/Jakarta"],
  ["Singapore", "Singapore", 1.3521, 103.8198, "Asia/Singapore"],
  ["Kuala Lumpur", "Malaysia", 3.139, 101.6869, "Asia/Kuala_Lumpur"],
  ["Manila", "Philippines", 14.5995, 120.9842, "Asia/Manila"],
  ["Kabul", "Afghanistan", 34.5553, 69.2075, "Asia/Kabul"],
  ["Baghdad", "Iraq", 33.3152, 44.3661, "Asia/Baghdad"],
  ["Dubai", "United Arab Emirates", 25.2048, 55.2708, "Asia/Dubai"],
  ["Cairo", "Egypt", 30.0444, 31.2357, "Africa/Cairo"],
  ["London", "United Kingdom", 51.5074, -0.1278, "Europe/London"],
  ["Paris", "France", 48.8566, 2.3522, "Europe/Paris"],
  ["Berlin", "Germany", 52.52, 13.405, "Europe/Berlin"],
  ["New York", "United States", 40.7128, -74.006, "America/New_York"],
  ["Los Angeles", "United States", 34.0522, -118.2437, "America/Los_Angeles"],
  ["Mexico City", "Mexico", 19.4326, -99.1332, "America/Mexico_City"],
  ["São Paulo", "Brazil", -23.5505, -46.6333, "America/Sao_Paulo"],
  ["Sydney", "Australia", -33.8688, 151.2093, "Australia/Sydney"],
].map(([name, country, lat, lon, timezone], i) => ({
  id: String(i),
  name,
  country,
  lat,
  lon,
  timezone,
  aqi: null,
}));
export const n = (v) => (Number.isFinite(v) && v >= 0 && v <= 10000 ? v : null);
export const cleanAQI = (v) => (n(v) === null ? null : Math.round(v));
export const scaleIndia = [
  [50, "Good", "#187046"],
  [100, "Satisfactory", "#57811c"],
  [200, "Moderate", "#93630a"],
  [300, "Poor", "#c2561c"],
  [400, "Very poor", "#c43b4b"],
  [500, "Severe", "#88233f"],
];
export const scaleUS = [
  [50, "Good", "#177344"],
  [100, "Moderate", "#93630a"],
  [150, "Unhealthy for sensitive groups", "#bb5418"],
  [200, "Unhealthy", "#bc3547"],
  [300, "Very unhealthy", "#79449b"],
  [500, "Hazardous", "#812544"],
];
export function band(v, scale = scaleUS) {
  if (n(v) === null)
    return { label: "Unavailable", color: "#667389", position: null };
  let i = scale.findIndex((x) => v <= x[0]);
  if (i === -1) i = 5;
  const [end, label, color] = scale[i],
    start = scale[i - 1]?.[0] || 0;
  return {
    label,
    color,
    position: Math.min(100, ((i + (v - start) / (end - start)) * 100) / 6),
  };
}
export function forecastURL(city) {
  const params = new URLSearchParams({
    latitude: city.lat,
    longitude: city.lon,
    hourly: "pm2_5,pm10,us_aqi",
    forecast_days: "5",
    timeformat: "unixtime",
    timezone: city.timezone,
  });
  return "https://air-quality-api.open-meteo.com/v1/air-quality?" + params;
}
export function parseForecast(data, now = Date.now()) {
  const h = data?.hourly,
    ts = h?.time;
  if (
    !Array.isArray(ts) ||
    !ts.length ||
    !["us_aqi", "pm2_5", "pm10"].every(
      (k) => Array.isArray(h[k]) && h[k].length === ts.length,
    )
  )
    throw Error("Incomplete forecast");
  const grid = new Map();
  ts.forEach((t, i) => {
    if (
      !Number.isSafeInteger(t) ||
      grid.has(t * 1000) ||
      (t - ts[0]) % 3600 !== 0
    )
      throw Error("Invalid hourly timestamp");
    grid.set(t * 1000, {
      timestamp: t * 1000,
      us_aqi: cleanAQI(h.us_aqi[i]),
      pm25: n(h.pm2_5[i]),
      pm10: n(h.pm10[i]),
    });
  });
  return align([...grid.values()], now);
}
export function align(rows, now = Date.now()) {
  if (!Array.isArray(rows) || !rows.length) return [];
  const anchor = rows[0].timestamp;
  const start = anchor + Math.floor((now - anchor) / HOUR) * HOUR;
  const map = new Map(rows.map((r) => [r.timestamp, r]));
  const out = Array.from({ length: 120 }, (_, i) => {
    const timestamp = start + i * HOUR,
      r = map.get(timestamp);
    return {
      timestamp,
      us_aqi: cleanAQI(r?.us_aqi),
      pm25: n(r?.pm25),
      pm10: n(r?.pm10),
    };
  });
  while (
    out.length &&
    ["us_aqi", "pm25", "pm10"].every((k) => out.at(-1)[k] === null)
  )
    out.pop();
  return out;
}
export async function getJSON(url, signal, timeout = 11000) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal?.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, timeout);
  try {
    const r = await fetch(url, {
      cache: "no-store",
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!r.ok) throw Error("Source returned " + r.status);
    return await r.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}
export const worldURL = (group) =>
  "https://air-quality-api.open-meteo.com/v1/air-quality?" +
  new URLSearchParams({
    latitude: group.map((x) => x.lat).join(","),
    longitude: group.map((x) => x.lon).join(","),
    current: "us_aqi,pm2_5",
    timeformat: "unixtime",
    timezone: "GMT",
  });
export function readWorld(group, payload, now = Date.now()) {
  if (!Array.isArray(payload) || payload.length !== group.length)
    throw Error("Missing cities");
  return group.map((city, i) => {
    const p = payload[i],
      r = p?.current,
      at = r?.time * 1000;
    if (
      !Number.isFinite(p?.latitude) ||
      !Number.isFinite(p?.longitude) ||
      !Number.isFinite(at) ||
      at > now + 300000 ||
      now - at > 3 * HOUR ||
      Math.abs(p.latitude - city.lat) > 1 ||
      Math.abs(p.longitude - city.lon) > 1
    )
      return { ...city, aqi: null };
    return { ...city, aqi: cleanAQI(r.us_aqi), pm25: n(r.pm2_5), at };
  });
}
