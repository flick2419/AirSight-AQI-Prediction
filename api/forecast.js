import {
  cities,
  forecastURL,
  worldURL,
  parseForecast,
  readWorld,
} from "../air-data.mjs";

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).end();
  res.setHeader("Cache-Control", "no-store");
  const city = cities.find((c) => c.id === req.query.city);
  const world = req.query.city === "world";
  if (!city && !world) return res.status(400).json({ error: "Unknown city" });
  try {
    const r = await fetch(world ? worldURL(cities) : forecastURL(city), {
      signal: AbortSignal.timeout(8500),
    });
    if (!r.ok) throw Error();
    const data = await r.json();
    const readings = world ? readWorld(cities, data) : parseForecast(data);
    if (!readings.length || (world && !readings.some((r) => r.aqi !== null)))
      throw Error();
    if (req.query.refresh !== "1")
      res.setHeader(
        "Vercel-CDN-Cache-Control",
        "s-maxage=600, stale-while-revalidate=120",
      );
    return res.status(200).json(data);
  } catch {
    return res.status(503).json({ error: "Forecast unavailable" });
  }
}
