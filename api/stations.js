const endpoint = "https://api.data.gov.in/resource/3b01bcb8-0b14-4abf-b6f2-c1bfd384ba69";

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  const apiKey = process.env.DATAGOV_API_KEY || "579b464db66ec23bdd0000017f40c5a4";
  try {
    const url = new URL(endpoint);
    url.search = new URLSearchParams({ "api-key": apiKey, format: "json", limit: "100", "filters[city]": "Delhi", "filters[pollutant_id]": "PM2.5" });
    const response = await fetch(url, { headers: { accept: "application/json" } });
    if (!response.ok) throw new Error("CPCB unavailable");
    const payload = await response.json();
    const stations = (payload.records || []).map(row => ({ station: String(row.station || "").trim(), pm25: Number(row.pollutant_avg), timestamp: row.last_update, latitude: Number(row.latitude), longitude: Number(row.longitude) })).filter(row => row.station && Number.isFinite(row.pm25));
    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
    return res.status(200).json({ stations, fetchedAt: new Date().toISOString(), source: "CPCB via data.gov.in" });
  } catch { return res.status(503).json({ stations: [], error: "CPCB station data is temporarily unavailable." }); }
}
