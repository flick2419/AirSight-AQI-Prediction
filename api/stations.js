// Published Indian AQI snapshots. Parse only the public JSON, never execute page scripts.
const iitm = "https://ews.tropmet.res.in/";
const gnctd = "https://aqi.delhi.gov.in/";
const hour = 3600000;

function timestamp(value) {
  const t = String(value);
  const indian = /^(\d\d)-(\d\d)-(\d{4}) (\d\d:\d\d:\d\d)$/.exec(t);
  if (indian)
    return Date.parse(
      indian[3] +
        "-" +
        indian[2] +
        "-" +
        indian[1] +
        "T" +
        indian[4] +
        "+05:30",
    );
  if (/^\d{1,2} [A-Za-z]{3} \d{4}, \d\d:\d\d IST$/.test(t))
    return Date.parse(t.replace(",", "").replace(" IST", " +0530"));
  return /(?:Z|[+-]\d\d:\d\d)$/.test(t) ? Date.parse(t) : NaN;
}
function readAQI(value) {
  if (typeof value === "string" && !/^\d{1,3}$/.test(value.trim())) return null;
  if (typeof value !== "string" && typeof value !== "number") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 500 ? Math.round(n) : null;
}
function decode(html, govt = false, now = Date.now()) {
  const raw = govt
    ? html
    : html.match(/window\.EWS_CHAT\s*=\s*(\{[^\n]*?\})\s*;\s*<\/script>/)?.[1];
  if (!raw) throw Error("Missing snapshot");
  const data = govt ? html : JSON.parse(raw);
  const city = govt
    ? { time: data.last_updated, aqi: data.delhi?.current_aqi }
    : data;
  const reported = timestamp(city?.time);
  const aqi = readAQI(city?.aqi);
  const valid = (t) =>
    Number.isFinite(t) && t <= now + 5 * 60000 && now - t <= 24 * hour;
  const unique = new Map();
  for (const row of data.stations || []) {
    if (!row || typeof row !== "object") continue;
    const name = String(row?.station_name || row?.name || "")
      .trim()
      .slice(0, 120);
    const value = readAQI(row?.aqi_value ?? row?.aqi),
      at = timestamp(row?.last_reading_time ?? row?.time);
    const key = row.station_id || name;
    if (
      !name ||
      !valid(at) ||
      value === null ||
      row.is_reporting === false ||
      unique.get(key)?.timestamp >= at
    )
      continue;
    unique.set(key, {
      station: name,
      id: row.station_id || null,
      aqi: value,
      timestamp: at,
      district: String(row.district || "").slice(0, 60),
      pollutant: String(row.predominant_pollutant || row.param || "").slice(
        0,
        28,
      ),
    });
  }
  if (
    !unique.size ||
    !valid(reported) ||
    aqi === null ||
    (!govt && city.fromFeed !== true)
  )
    throw Error("Invalid or expired snapshot");
  return {
    source: govt ? "Delhi government" : "IITM AIRWISE",
    url: govt ? gnctd + "live" : iitm,
    scale: "India AQI",
    timestamp: reported,
    aqi,
    stations: [...unique.values()].sort((a, b) => b.aqi - a.aqi),
  };
}

const ist = (at) => new Date(at + 330 * 60000).toISOString().slice(0, 19);
async function json(url, timeout = 8500) {
  const r = await fetch(url, {
    signal: AbortSignal.timeout(timeout),
    headers: { Accept: "application/json" },
  });
  if (!r.ok) throw Error("Source unavailable");
  return r.json();
}
async function primary(now) {
  const at = new URLSearchParams({ at: ist(now - 60000) });
  const payload = await json(
    gnctd + "api/v1/aqi-analytics/public/live-aqi-at?" + at,
  );
  if (!payload.success) throw Error("No data");
  return decode(payload.data, true, now);
}
async function secondary() {
  const response = await fetch(iitm, { signal: AbortSignal.timeout(8500) });
  if (!response.ok) throw Error("No report");
  return decode(await response.text());
}
async function history(now) {
  const days = [now - 24 * hour, now].map((at) => ist(at).slice(0, 10));
  const data = await Promise.all(
    days.map((d) => json(gnctd + "history/" + d + ".json").catch(() => null)),
  );
  return Object.assign({}, ...data.map((day) => day?.hours || {}));
}
function withHistory(report, archive) {
  // Delhi's archive keys truncate UTC to the hour. Anchor labels to the actual observation time.
  const series = (key, latest, end) =>
    Array.from({ length: 25 }, (_, i) => {
      const t = end - (24 - i) * hour;
      const bucket = new Date(t).toISOString().slice(0, 13) + ":00Z";
      return i === 24 ? latest : key ? readAQI(archive[bucket]?.[key]) : null;
    });
  return {
    ...report,
    history: series("_delhi", report.aqi, report.timestamp),
    stations: report.stations.map((s) => ({
      ...s,
      history: series(s.id, s.aqi, s.timestamp),
    })),
  };
}
export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "GET only" });
  res.setHeader("Cache-Control", "no-store");
  const now = Date.now();
  const archive = history(now);
  const alternate = secondary().catch(() => null);
  let best = await primary(now).catch(() => null);
  if (!best || now - best.timestamp > 3 * hour) {
    const backup = await alternate;
    if (backup && (!best || backup.timestamp > best.timestamp)) best = backup;
  }
  if (!best)
    return res
      .status(503)
      .json({
        error: "No validated Delhi station report in the last 24 hours.",
        stations: [],
      });
  if (req.query?.refresh !== "1")
    res.setHeader(
      "Vercel-CDN-Cache-Control",
      "s-maxage=300, stale-while-revalidate=120",
    );
  return res
    .status(200)
    .json({ ...withHistory(best, await archive), fetchedAt: Date.now() });
}
export { decode, withHistory };
