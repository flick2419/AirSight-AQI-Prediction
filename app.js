import {
  cities,
  HOUR,
  scaleIndia,
  scaleUS,
  band,
  forecastURL,
  worldURL,
  parseForecast,
  readWorld,
  getJSON,
} from "./air-data.mjs";
import { mountChart } from "./forecast-chart.mjs";
const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const number = (x, precision = 0) =>
  Number.isFinite(x) ? x.toFixed(precision) : "—";
const ist = "Asia/Kolkata";
const format = (at, zone, options) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: zone, ...options }).format(at);
const clock = (at, zone = ist) =>
  format(at, zone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const day = (at, zone) =>
  format(at, zone, { weekday: "short", day: "numeric", month: "short" });
const stamp = (at, zone = ist) =>
  day(at, zone) + " · " + clock(at, zone) + (zone === ist ? " IST" : " local");
const stale = (at) => Date.now() - at > 3 * HOUR;
const labels = { us_aqi: "US AQI", pm25: "PM2.5", pm10: "PM10" };
const byId = (id) => cities.find((c) => c.id === id) || cities[0];
function read(k) {
  try {
    return JSON.parse(localStorage.getItem("air3." + k));
  } catch {
    return null;
  }
}
function write(k, v) {
  try {
    localStorage.setItem("air3." + k, JSON.stringify(v));
  } catch {}
}
const nav = {
  overview: ["Overview", "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"],
  forecast: ["Hourly forecast", "M3 3v18h18M6 15l4-6 4 3 6-8"],
  stations: [
    "Delhi stations",
    "M12 21v-7m-4 7 4-11 4 11M6 4a9 9 0 0 0 0 13M18 4a9 9 0 0 1 0 13M9 7a5 5 0 0 0 0 7M15 7a5 5 0 0 1 0 7",
  ],
  map: ["World map", "M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15"],
  ranking: ["City ranking", "M3 21V11h6v10zm6 0V4h6v17zm6 0V8h6v13z"],
  health: [
    "Health & impact",
    "M12 21 4 13C-3 6 7 0 12 6c5-6 15 0 8 7zM4 11h5l2-3 2 6 2-3h5",
  ],
  guide: ["Delhi guide", "M12 6Q8 3 3 5v14q5-2 9 1 4-3 9-1V5q-5-2-9 1v14"],
  sources: [
    "Data sources",
    "M3 6a9 3 0 1 0 18 0 9 3 0 1 0-18 0v12a9 3 0 1 0 18 0V6M3 12a9 3 0 1 0 18 0",
  ],
};
const icon = (d) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
$("nav").innerHTML = Object.entries(nav)
  .map(
    ([key, [title, d]]) =>
      `${key === "overview" ? "<small>Dashboard</small>" : key === "map" ? "<small>Explore</small>" : key === "health" ? "<small>Learn</small>" : ""}<a class="nav" href="#${key}">${icon(d)}${title}</a>`,
  )
  .join("");
let city = byId(new URL(location.href).searchParams.get("city")),
  view,
  rows = [],
  report,
  world = [],
  metric = "us_aqi",
  horizon = 24;
let selected = "",
  filter = "",
  order = "high",
  rankOrder = "high",
  dispose,
  controller,
  loading = false;
const worldPage = () => view === "map" || view === "ranking";
const snapshot = new Map();
function validate(key, data) {
  if (key === "stations") {
    if (
      !Number.isInteger(data?.aqi) ||
      data.aqi < 0 ||
      data.aqi > 500 ||
      !Number.isFinite(data.timestamp) ||
      data.timestamp > Date.now() + 300000 ||
      Date.now() - data.timestamp > 24 * HOUR ||
      !Array.isArray(data.history) ||
      !data.stations?.length
    )
      throw Error();
    const validRow = (r) =>
      Number.isInteger(r?.aqi) &&
      r.aqi >= 0 &&
      r.aqi <= 500 &&
      Number.isFinite(r.timestamp) &&
      Array.isArray(r.history) &&
      r.history.length === 25 &&
      r.history.every(
        (v) => v === null || (Number.isInteger(v) && v >= 0 && v <= 500),
      );
    if (
      !validRow(data) ||
      !Array.isArray(data.stations) ||
      !data.stations.every(validRow)
    )
      throw Error("Invalid station data");
    return data;
  }
  if (key === "world") {
    const group = readWorld(cities, data);
    if (!group.some((c) => c.aqi !== null)) throw Error();
    return group;
  }
  const forecast = parseForecast(data);
  if (!forecast.length) throw Error();
  return forecast;
}
function saved(key, empty) {
  const stored = snapshot.get(key) || read(key);
  if (
    !stored ||
    !Number.isFinite(stored.savedAt) ||
    Date.now() - stored.savedAt > (key === "stations" ? 24 : 12) * HOUR
  )
    return empty;
  try {
    return validate(key, stored.data);
  } catch {
    return empty;
  }
}
function restore() {
  report = saved("stations", null);
  rows = saved(city.id, []);
  world = saved("world", []);
}
async function request(key, manual, signal) {
  const stations = key === "stations";
  const endpoint = new URL(
    stations ? "/api/stations" : "/api/forecast",
    location.origin,
  );
  if (!stations) endpoint.searchParams.set("city", key);
  if (manual) endpoint.searchParams.set("refresh", "1");
  let data, valid;
  try {
    data = await getJSON(endpoint, signal, stations ? 13000 : 9800);
    valid = validate(key, data);
  } catch (e) {
    if (signal.aborted || stations) throw e;
    data = await getJSON(
      key === "world" ? worldURL(cities) : forecastURL(byId(key)),
      signal,
      7000,
    );
    valid = validate(key, data);
  }
  if (signal.aborted) return;
  const before = saved(key, null);
  if (stations && before && before.timestamp > valid.timestamp)
    throw Error("Earlier report");
  // A transient archive outage must not erase values that have already been observed.
  if (stations && before) {
    const merge = (a, b) => {
      if (!b) return;
      const offset = (a.timestamp - b.timestamp) / HOUR;
      if (Number.isInteger(offset))
        a.history = a.history.map((v, i) => v ?? b.history[i + offset] ?? null);
    };
    merge(data, before);
    data.stations.forEach((a) =>
      merge(
        a,
        before.stations.find((b) => stationKey(a) === stationKey(b)),
      ),
    );
  }
  const savedValue = { data, savedAt: Date.now() };
  snapshot.set(key, savedValue);
  write(key, savedValue);
  return (
    !before ||
    JSON.stringify(before) !==
      JSON.stringify(valid, (k, v) =>
        k === "fetchedAt" ? before?.fetchedAt : v,
      )
  );
}
async function refresh(manual = false) {
  controller?.abort();
  controller = new AbortController();
  const { signal } = controller;
  loading = true;
  $("refresh").disabled = true;
  $("status").className = "";
  $("status").textContent = manual
    ? "Refreshing readings…"
    : "Checking sources…";
  const keys = worldPage()
    ? ["world"]
    : view === "stations"
      ? ["stations"]
      : city.id === "0"
        ? [city.id, "stations"]
        : [city.id];
  const results = await Promise.allSettled(
    keys.map(async (key) => {
      const changed = await request(key, manual, signal);
      if (!signal.aborted && !manual && keys.length > 1) {
        restore();
        if (
          (key === "stations" && !$("observed")) ||
          (key === city.id && !$("chart"))
        )
          render();
      }
      return changed;
    }),
  );
  if (signal.aborted) return;
  loading = false;
  $("refresh").disabled = false;
  restore();
  const failures = keys
    .filter((_, i) => results[i].status === "rejected")
    .map((k) =>
      k === "stations"
        ? "Delhi stations"
        : k === "world"
          ? "World data"
          : "Forecast",
    );
  const changed = results.some((r) => r.value);
  const checked = format(Date.now(), city.timezone, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  $("status").className = failures.length ? "warning" : "success";
  const text = failures.length
    ? failures.join(" & ") + " offline · showing available data"
    : manual
      ? changed
        ? "Data updated"
        : "No new readings"
      : "Checked";
  $("status").textContent =
    text + " · " + checked + (city.timezone === ist ? " IST" : " " + city.name);
  render();
}
const pill = (v, scale) => {
  const b = band(v, scale);
  return `<span class="pill" style="--shade:${b.color}">${b.label}</span>`;
};
const tag = (s) => `<span class="tag">${s}</span>`;
const card = (html, cls = "") =>
  `<article class="card ${cls}">${html}</article>`;
const pending = (name) =>
  card(
    `<h2>${name}</h2><p>${loading ? "Checking for the latest readings…" : "No recent data available. Use Refresh to try again."}</p>`,
    "pending",
  );
const stationKey = (s) => String(s.id || s.station);
function observed(s = report) {
  if (!s) return pending("Delhi observations");
  const change = Number.isFinite(s.history[0]) ? s.aqi - s.history[0] : null;
  const title = s === report ? "Delhi average" : esc(s.station);
  return card(
    `<div id="observed" class="between"><h2>${title}</h2>${tag(stale(s.timestamp) ? "Delayed report" : "India AQI")}</div>
 <div class="reading"><b>${s.aqi}</b>${pill(s.aqi, scaleIndia)}<span>${change === null ? "" : (change > 0 ? "+" : "") + change + " vs 24h ago"}</span></div>
 <div class="tiny">${esc(report.source)} · ${stamp(s.timestamp)}${stale(s.timestamp) ? " · Over 3 hours old" : ""}</div>
 <div id="history"></div>
 <div class="between footrow">${s === report ? `<span>${report.stations.length} reporting stations</span>` : `<span>${esc(s.district)} ${esc(s.pollutant)}</span>`}
 ${view === "stations" ? '<button class="link" data-export="history">Export history ↓</button>' : '<a href="#stations">Explore stations →</a>'}</div>`,
    "observations",
  );
}
function mountHistory(s) {
  const host = $("history");
  if (!host) return;
  const a = s.history,
    values = a.filter(Number.isFinite);
  if (values.length < 2) {
    host.innerHTML = "<p>Hourly history unavailable for this report.</p>";
    return;
  }
  const bottom = Math.max(0, Math.min(...values) - 2),
    top = Math.max(...values) + 2;
  const x = (i) => (i / 24) * 100,
    y = (v) => 91 - (81 * (v - bottom)) / (top - bottom);
  let line = "",
    points = "",
    area = "",
    first;
  a.forEach((v, i) => {
    if (!Number.isFinite(v)) return;
    const start = !Number.isFinite(a[i - 1]);
    if (start) first = i;
    const segment = (start ? "M" : "L") + x(i) + " " + y(v);
    line += segment;
    area += segment;
    if (!Number.isFinite(a[i + 1])) area += "V100H" + x(first) + "Z";
    points += `<i style="left:${x(i)}%;top:${y(v)}%"></i>`;
  });
  const time = (i) => s.timestamp - (24 - i) * HOUR;
  host.innerHTML = `<div class="between"><strong>Past 24 hours${report.source === "IITM AIRWISE" ? " · Delhi government" : ""}</strong><output id="readout"></output></div>
 <div class="spark"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="shade" x2="0" y2="1"><stop stop-color="var(--curve)" stop-opacity=".32"/><stop offset="1" stop-color="var(--curve)" stop-opacity=".02"/></linearGradient></defs><path d="${area}" fill="url(#shade)"/><path d="${line}" stroke="var(--curve)" stroke-width="2.5" vector-effect="non-scaling-stroke" stroke-linejoin="round" fill="none"/></svg>${points}
 <div class="cursor"></div><input type="range" aria-label="Explore past 24 hours of India AQI" min="0" max="24" value="24"></div>
 <div class="between tiny">${[0, 6, 12, 18, 24].map((i) => `<span>${clock(time(i))}</span>`).join("")}</div>`;
  const slider = host.querySelector("input");
  function show(i) {
    slider.value = i;
    const text = stamp(time(i)).replace(" IST", "") + " · " + (a[i] ?? "Gap");
    $("readout").textContent = text;
    slider.setAttribute("aria-valuetext", text + " India AQI");
    host.querySelector(".cursor").style.left = x(i) + "%";
    host
      .querySelectorAll(".spark i")
      .forEach((dot) =>
        dot.classList.toggle("selected", dot.style.left === x(i) + "%"),
      );
  }
  slider.oninput = () => show(+slider.value);
  slider.onpointermove = (e) => {
    if (e.pointerType === "mouse") {
      const rect = slider.getBoundingClientRect();
      show(
        Math.max(
          0,
          Math.min(24, Math.round(((e.clientX - rect.left) * 24) / rect.width)),
        ),
      );
    }
  };
  show(24);
}

function model() {
  const r = rows[0];
  if (!r) return pending("Current model estimate");
  const level = band(r.us_aqi);
  return card(
    `<div class="between"><h2>Model estimate</h2>${tag("US AQI")}</div>
 <div class="reading"><b>${number(r.us_aqi)}</b>${pill(r.us_aqi)}</div>
 <div class="tiny">CAMS · ${stamp(r.timestamp, city.timezone)}</div>
 <div class="scale">${level.position === null ? "" : `<i style="left:${level.position}%"></i>`}</div><div class="between tiny">${[0, 50, 100, 150, 200, 300, 500].map((v) => `<span>${v}</span>`).join("")}</div>
 <div class="pollutants">${["pm25", "pm10"].map((k) => `<div>${labels[k]}<br><strong>${number(r[k], 1)}</strong> <small>µg/m³</small></div>`).join("")}</div>
 <a href="#sources">${city.id === "0" ? "Why do the two readings differ?" : "How is this forecast made?"} ↗</a>`,
    "model",
  );
}
function daily() {
  const groups = new Map(),
    vals = [];
  for (const r of rows) {
    const key = day(r.timestamp, city.timezone);
    if (!groups.has(key)) groups.set(key, []);
    if (Number.isFinite(r[metric])) {
      groups.get(key).push(r[metric]);
      vals.push(r[metric]);
    }
  }
  const min = Math.min(...vals),
    span = Math.max(...vals) - min || 1;
  const unit = metric === "us_aqi" ? "US AQI" : labels[metric] + " · µg/m³";
  return `<div class="between"><h2>Daily range</h2>${tag(unit)}</div>
 <p>Low to high across available forecast hours.</p>${[...groups]
   .map(([name, v]) => {
     const low = Math.min(...v),
       high = Math.max(...v),
       dp = metric === "us_aqi" ? 0 : 1;
     return `<div class="day"><span>${name}<small>${v.length} hours</small></span>${v.length ? `<b>${number(low, dp)}</b><div class="range"><i style="left:${((low - min) / span) * 96}%;width:${4 + (96 * (high - low)) / span}%"></i></div><b>${number(high, dp)}</b>` : "<span>—</span>"}</div>`;
   })
   .join(
     "",
   )}<div class="footrow between"><span>${city.name} local time</span><button class="link" data-export="forecast">Export CSV ↓</button></div>`;
}
const forecast = () =>
  rows.length
    ? `<div class="split"><article class="card" id="chart"></article><article class="card" id="days">${daily()}</article></div>`
    : pending("Hourly forecast");
function hourly() {
  if (!rows.length) return "";
  return card(`<div class="between"><h2>Hourly data</h2>${tag(city.name + " local time")}</div>
 <div class="table"><table><thead><tr><th>Time</th><th>US AQI</th><th>PM2.5 (µg/m³)</th><th>PM10 (µg/m³)</th></tr></thead><tbody>${rows
   .slice(0, horizon)
   .map(
     (r) =>
       `<tr><td>${stamp(r.timestamp, city.timezone)}</td><td>${number(r.us_aqi)}</td><td>${number(r.pm25, 1)}</td><td>${number(r.pm10, 1)}</td></tr>`,
   )
   .join("")}</tbody></table></div>`);
}
const chosen = () =>
  report?.stations.find((s) => stationKey(s) === selected) || report;
function stations() {
  if (!report) return pending("Delhi station network");
  return `<div class="split station-grid"><div>${observed(chosen())}
 ${card(`<h2>India AQI bands</h2>${scaleGuide(scaleIndia)}<p>Reports over 3 hours old are flagged. Select a station to inspect its available hourly readings.</p>`)}</div>
 ${card(`<div class="between"><h2>Monitoring stations</h2><button class="link" data-export="stations">CSV ↓</button></div>
 <div class="filters"><input id="filter" type="search" placeholder="Station or district" aria-label="Filter stations" value="${esc(filter)}"><select id="order" aria-label="Station order"><option value="high">Highest AQI</option><option value="low">Lowest AQI</option><option value="az">A to Z</option></select></div>
 <div id="station-list"></div>`)}</div>`;
}
function matching() {
  return (report?.stations || [])
    .filter((s) =>
      (s.station + " " + s.district)
        .toLowerCase()
        .includes(filter.trim().toLowerCase()),
    )
    .sort((a, b) =>
      order === "az"
        ? a.station.localeCompare(b.station)
        : order === "high"
          ? b.aqi - a.aqi
          : a.aqi - b.aqi,
    );
}
function listStations() {
  const filtered = matching();
  $("station-list").innerHTML =
    `<button class="station" data-station="" aria-pressed="${chosen() === report}"><b>Delhi average</b><strong>${report.aqi}</strong></button><div class="tiny">${filtered.length} of ${report.stations.length} stations · India AQI</div><div class="station-scroll">${filtered.map((s) => `<button class="station" aria-pressed="${chosen() === s}" data-station="${esc(stationKey(s))}"><span>${esc(s.station)}<small>${clock(s.timestamp)} IST ${stale(s.timestamp) ? " · Delayed" : ""} · ${esc(s.pollutant) || band(s.aqi, scaleIndia).label}</small></span><strong>${s.aqi}</strong></button>`).join("") || "<p>No stations matched.</p>"}</div>`;
}
function rank() {
  const sorted = world
    .filter((c) => c.aqi !== null)
    .sort((a, b) => (rankOrder === "high" ? b.aqi - a.aqi : a.aqi - b.aqi));
  if (!sorted.length) return pending("Global estimates");
  return card(`<div class="between"><h2>${sorted.length} cities reporting</h2><select id="rank" aria-label="Ranking order"><option value="high">Highest first</option><option value="low">Lowest first</option></select></div>
 <p>Modelled US AQI · ${stamp(sorted[0].at)} · ${cities.length} cities tracked</p>
 ${sorted.map((c, i) => `<button class="rank" data-city="${c.id}"><span>${i + 1}</span><span>${c.name}<small>${c.country} · ${clock(c.at, c.timezone)} local</small></span><strong>${c.aqi}</strong>${pill(c.aqi)}<span>↗</span></button>`).join("")}`);
}
function scaleGuide(scale) {
  return scale
    .map(
      ([end, label, color], i) =>
        `<div class="between legend"><span><i style="background:${color}"></i>${label}</span><b>${i ? scale[i - 1][0] + 1 : 0}–${end}</b></div>`,
    )
    .join("");
}
const article = (title, copy, link = "", label = "") =>
  card(
    `<h2>${title}</h2><p>${copy}</p>${link ? `<a href="${link}">${label} ↗</a>` : ""}`,
  );
const sources = () => `<div class="tiles">
 ${article("Delhi observations", "The Delhi government publishes the city and station India AQI values. We show the reported city number and use the government’s hourly archive for the preceding 24 hours. Updates follow the reporting network.", "https://aqi.delhi.gov.in/live", "Delhi AQI dashboard")}
 ${article("Backup observations", "When the primary report is missing or delayed, we check IITM AIRWISE. Individual station histories may be unavailable on this feed. We flag reports older than three hours and reject reports older than 24 hours.", "https://ews.tropmet.res.in/", "IITM AIRWISE")}
 ${article("Forecast and world map", "Open-Meteo provides Copernicus Atmosphere Monitoring Service model estimates for city coordinates. The model predicts regional conditions and can miss local pollution spikes. A new check can return the same forecast.", "https://open-meteo.com/en/docs/air-quality-api", "Open-Meteo documentation")}
 ${article("Why the readings differ", "India AQI and US AQI use different thresholds and averaging rules. Delhi’s headline comes from monitoring stations. The US AQI forecast comes from a model. Compare trends within each scale.", "https://www.airnow.gov/aqi/aqi-basics/", "US AQI guide")}
 ${article("Refresh and missing values", "Refresh requests a new check. Visible tabs check every 10 minutes. The time on a reading is the source time. If a request fails, the last usable response may be shown from this device. Gaps indicate missing values.")}
 ${article("Project history", "Airsight AQI Prediction started as a college machine learning project in Streamlit. The production dashboard now runs on Vercel. Its current forecasts come from CAMS. The original training pipeline remains in the repository for research.", "https://github.com/flick2419/delhi_air_quality", "Source code")}
 </div>`;
function pages() {
  if (view === "overview")
    return `<div class="split">${city.id === "0" ? observed() : article(city.name + ", " + city.country, "Hourly model estimates for " + city.name + " in local time. Station observations and history are available for Delhi.", "#forecast", "See all hours")}${model()}</div>${forecast()}`;
  if (view === "forecast")
    return forecast() + `<div id="hours">${hourly()}</div>`;
  if (view === "stations") return stations();
  if (view === "ranking") return rank();
  if (view === "map")
    return world.length
      ? `<div id="map"></div><div class="map-note between"><span>Modelled US AQI · ${world.filter((c) => c.aqi !== null).length} of ${cities.length} cities · ${stamp(world.find((c) => c.aqi !== null).at)}</span><a href="#ranking">View ranking →</a></div>`
      : pending("World map");
  if (view === "health")
    return `<div class="tiles">${card("<h2>India AQI</h2>" + scaleGuide(scaleIndia))}${card("<h2>US AQI</h2>" + scaleGuide(scaleUS))}
 ${article("Planning outdoor activity", "Check your local advisory before strenuous activity. When levels rise, consider a shorter or less intense session, or move indoors. Children, older adults and people with heart or lung conditions can be more sensitive.", "https://www.airnow.gov/aqi/aqi-basics/", "AirNow guidance")}
 ${article("Finding a lower hour", "Select a time range in the forecast and choose Lowest. Compare that hour with your local station before going outside. A lower value can still be unhealthy.", "#forecast", "Explore the forecast")}</div>`;
  if (view === "guide")
    return `<div class="tiles">${article("Start close to home", "Look up the nearest Delhi station by name or district. Compare neighbouring monitors and check their reporting times.", "#stations", "Find a station")}
 ${article("Read the past day", "Move along the observation chart or use the arrow keys to inspect hourly readings. The 24-hour change uses the same hour yesterday if it is available.", "#stations", "Inspect history")}
 ${article("Understand the particles", "PM2.5 and PM10 measure the mass of fine and inhalable particles in a cubic metre of air. Their concentration is different from the unitless AQI.", "https://www.epa.gov/pm-pollution/particulate-matter-pm-basics", "Particle guide")}
 ${article("Check the local outlook", "Weather and emissions affect how pollution moves across Delhi NCR. Check IITM’s air quality early warning system for regional forecasts and context.", "https://ews.tropmet.res.in/", "Regional outlook")}</div>`;
  return sources();
}

function render() {
  dispose?.();
  dispose = null;
  $("crumb").textContent = nav[view][0];
  $("title").textContent =
    view === "overview"
      ? city.name + " air quality"
      : view === "forecast"
        ? city.name + " forecast"
        : nav[view][0];
  $("cityName").textContent = city.name;
  $("country").textContent = city.country;
  $("initials").textContent =
    city.id === "0" ? "DL" : city.name.slice(0, 2).toUpperCase();
  document
    .querySelectorAll("#nav a")
    .forEach((a) =>
      a.hash === "#" + view
        ? a.setAttribute("aria-current", "page")
        : a.removeAttribute("aria-current"),
    );
  $("view").innerHTML = pages();
  if ($("chart"))
    dispose = mountChart($("chart"), {
      rows,
      timezone: city.timezone,
      metric,
      horizon,
      onChange: (options) => {
        ({ metric, horizon } = options);
        $("days").innerHTML = daily();
        if ($("hours")) $("hours").innerHTML = hourly();
      },
    });
  mountHistory(view === "stations" ? chosen() : report);
  if ($("filter")) {
    $("order").value = order;
    $("order").onchange = (e) => {
      order = e.target.value;
      listStations();
    };
    $("filter").oninput = (e) => {
      filter = e.target.value;
      listStations();
    };
    listStations();
  }
  if ($("rank")) {
    $("rank").value = rankOrder;
    $("rank").onchange = (e) => {
      rankOrder = e.target.value;
      render();
      $("rank").focus();
    };
  }
  const el = $("map");
  if (el)
    import("./world-map.mjs")
      .then(({ mountMap }) => {
        if (el.isConnected)
          dispose = mountMap(el, {
            cities: world,
            selected: city.id,
            onSelect: (c) => choose(c.id),
          });
      })
      .catch(() => {
        el.innerHTML = "<p>Map unavailable. Try the city ranking.</p>";
      });
}
function download(type) {
  let list;
  if (type === "stations")
    list = [
      ["Station", "District", "India AQI", "Leading pollutant", "Reported UTC"],
      ...matching().map((s) => [
        s.station,
        s.district,
        s.aqi,
        s.pollutant,
        new Date(s.timestamp).toISOString(),
      ]),
    ];
  else if (type === "history") {
    const s = chosen();
    list = [
      ["Location", "Time UTC", "India AQI"],
      ...s.history.map((v, i) => [
        s.station || "Delhi",
        new Date(s.timestamp - (24 - i) * HOUR).toISOString(),
        v,
      ]),
    ];
  } else
    list = [
      ["City", "Time UTC", "US AQI", "PM2.5 (µg/m³)", "PM10 (µg/m³)"],
      ...rows.map((r) => [
        city.name,
        new Date(r.timestamp).toISOString(),
        r.us_aqi,
        r.pm25,
        r.pm10,
      ]),
    ];
  const csv = list
    .map((line) =>
      line
        .map(
          (v) =>
            '"' +
            String(v ?? "")
              .replace(/^\s*[=+@-]/, "'$&")
              .replaceAll('"', '""') +
            '"',
        )
        .join(","),
    )
    .join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }),
  );
  a.download = "airsight-" + type + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function drawer(open) {
  $("sidebar").classList.toggle("open", open);
  $("scrim").hidden = !open;
  $("openNav").setAttribute("aria-expanded", String(open));
  document.querySelector("main").inert = open;
  $("sidebar").inert = !open && matchMedia("(max-width: 900px)").matches;
  if (open) $("closeNav").focus();
}
function route() {
  const page = location.hash.slice(1);
  if (page === "view" && view) {
    $("view").focus();
    return;
  }
  view = Object.hasOwn(nav, page) ? page : "overview";
  city =
    view === "stations"
      ? cities[0]
      : byId(new URL(location.href).searchParams.get("city"));
  drawer(false);
  restore();
  refresh();
  render();
  window.scrollTo(0, 0);
}
function choose(id) {
  const url = new URL(location.href);
  if (id === "0") url.searchParams.delete("city");
  else url.searchParams.set("city", id);
  url.hash = "overview";
  history.pushState(null, "", url);
  $("suggest").hidden = true;
  $("query").value = "";
  $("query").blur();
  route();
}
const norm = (s) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
function suggest() {
  const q = norm($("query").value.trim());
  const matches = cities
    .filter((c) =>
      norm(
        c.name + " " + c.country + (c.id === "0" ? " new delhi" : ""),
      ).includes(q),
    )
    .sort(
      (a, b) =>
        Number(norm(b.name).startsWith(q)) - Number(norm(a.name).startsWith(q)),
    );
  $("suggest").hidden = false;
  $("suggest").innerHTML =
    matches
      .map(
        (c) =>
          `<button type="button" data-city="${c.id}">${c.name}<small>${c.country}</small></button>`,
      )
      .join("") || "<p>No tracked city found.</p>";
}
document.addEventListener("click", (e) => {
  const item = e.target.closest("[data-city],[data-export],[data-station]");
  if (item?.hasAttribute("data-city")) choose(item.dataset.city);
  if (item?.dataset.export) download(item.dataset.export);
  if (item?.hasAttribute("data-station")) {
    selected = item.dataset.station;
    const list = document.querySelector(".station-scroll"),
      scroll = list.scrollTop;
    render();
    document.querySelector(".station-scroll").scrollTop = scroll;
    document
      .querySelector(".station[aria-pressed=true]")
      ?.focus({ preventScroll: true });
    if (matchMedia("(max-width: 1120px)").matches) window.scrollTo(0, 0);
  }
  if (!e.target.closest("#search")) $("suggest").hidden = true;
  if (e.target.closest("#sidebar a")) drawer(false);
});
$("query").onfocus = $("query").oninput = suggest;
$("search").onsubmit = (e) => {
  e.preventDefault();
  suggest();
  $("suggest").querySelector("button")?.click();
};
$("search").onkeydown = (e) => {
  const buttons = [...$("suggest").querySelectorAll("button")];
  if (["ArrowUp", "ArrowDown"].includes(e.key)) {
    e.preventDefault();
    const i = buttons.indexOf(e.target) + (e.key === "ArrowUp" ? -1 : 1);
    (buttons[i] || $("query")).focus();
  }
};
$("search").onfocusout = (e) => {
  if (!$("search").contains(e.relatedTarget)) $("suggest").hidden = true;
};
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (!$("scrim").hidden) {
      drawer(false);
      $("openNav").focus();
    }
    $("suggest").hidden = true;
  }
});
$("cityPick").onclick = () => {
  drawer(false);
  $("query").focus();
  suggest();
};
$("openNav").onclick = () => drawer(true);
$("closeNav").onclick = $("scrim").onclick = () => {
  drawer(false);
  $("openNav").focus();
};
matchMedia("(max-width: 900px)").onchange = () => drawer(false);
function theme(dark) {
  document.documentElement.dataset.dark = dark;
  $("theme").innerHTML =
    icon(
      dark
        ? "M12 7a5 5 0 1 0 0 10 5 5 0 1 0 0-10M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1"
        : "M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12Z",
    ) + (dark ? "Light mode" : "Dark mode");
  write("dark", dark);
}
theme(read("dark") ?? true);
$("theme").onclick = () =>
  theme(document.documentElement.dataset.dark !== "true");
$("refresh").onclick = () => refresh(true);
window.addEventListener("popstate", route);
let lastCheck = Date.now();
function tick() {
  if (document.hidden || loading) return;
  if (
    Date.now() - lastCheck >= 600000 ||
    (rows.length && Date.now() >= rows[0].timestamp + HOUR)
  ) {
    lastCheck = Date.now();
    refresh();
  }
}
setInterval(tick, 30000);
document.addEventListener("visibilitychange", tick);
route();
