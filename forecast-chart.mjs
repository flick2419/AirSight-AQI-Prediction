// Interactive, dependency-free hourly forecast. Rows are consecutive UTC instants,
// with nulls for unavailable samples. Format labels in the requested city's zone.
let nextId = 0;
const measures = { us_aqi: "US AQI", pm25: "PM2.5", pm10: "PM10" };
const periods = [24, 48, 120];
const css = `
.afc{container-type:inline-size;color:var(--text);font-variant-numeric:tabular-nums;--ink:#5048ce;--curve:#625cf5;--sub:color-mix(in srgb,var(--muted) 68%,var(--text))}
[data-dark=true] .afc{--ink:#b7b3ff;--curve:#a19bff}
.afc .afc-line,.afc .afc-stats{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
.afc h2{margin:0;font:750 19px/1.3 var(--display,system-ui);letter-spacing:-.035em}
.afc .afc-controls{display:flex;gap:2px;border-radius:11px;padding:3px;background:var(--surface2,var(--soft));border:1px solid var(--line)}
.afc button{font:inherit;font-size:12px;line-height:1.35;font-weight:700;border:0;color:var(--sub);border-radius:8px;padding:8px 10px;background:transparent;cursor:pointer}
.afc .afc-controls button[aria-pressed=true]{background:var(--surface);color:var(--ink);box-shadow:0 1px 5px #121c4720}
.afc button:hover{color:var(--ink);background:var(--soft)}
.afc button:focus-visible,.afc .afc-plot:focus-within{outline:2px solid var(--curve);outline-offset:3px}
.afc .afc-readout{margin:14px 0 6px}
.afc .afc-readout strong{font-size:19px;letter-spacing:-.035em;color:var(--ink)}
.afc .afc-readout span{font-weight:650;font-size:12px}
.afc .afc-readout small,.afc .afc-stats small{display:block;font-size:12px;font-weight:500;color:var(--sub)}
.afc .afc-plot{position:relative;min-width:0;border-radius:8px}
.afc .afc-plot svg{width:100%;display:block;overflow:visible;font:500 11px var(--font,system-ui);fill:var(--sub)}
.afc .afc-plot input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:crosshair;touch-action:pan-y}
.afc .afc-tip{position:absolute;pointer-events:none;transform:translate(-50%,-50%);font-size:12px;line-height:1.2;color:var(--surface);background:var(--text);font-weight:750;white-space:nowrap;padding:6px 9px;border-radius:8px;box-shadow:0 3px 9px #1e234225}
.afc .afc-coverage{color:var(--sub);font-size:12px;margin:7px 0 11px;line-height:1.5}
.afc .afc-stats{align-items:stretch}
.afc .afc-stats button{background:var(--surface2,var(--soft));border:1px solid var(--line);padding:11px 13px;flex:1 1 115px;text-align:left;border-radius:12px;color:var(--text)}
.afc .afc-stats button:hover{border-color:var(--curve)}
.afc .afc-stats b{display:block;font-size:17px;margin:3px 0 1px;letter-spacing:-.025em}
.afc .afc-stats span{font-weight:550;font-size:12px}
.afc .afc-stats i{display:inline-block;font-style:normal;margin-right:5px;font-size:15px;line-height:1;color:var(--ink)}
.afc .afc-empty{display:grid;place-items:center;text-align:center;background:var(--surface2,var(--soft));color:var(--sub);min-height:170px;padding:24px;font-size:13px}
@container (max-width:360px){
  .afc .afc-controls{flex:1 0 100%}
  .afc .afc-controls button{flex:1;padding:9px 5px}
  .afc .afc-stats button{padding:9px;flex-basis:94px}
  .afc .afc-readout{margin-top:10px}
}`;

export function mountChart(
  container,
  {
    rows = [],
    timezone = "Asia/Kolkata",
    metric = "us_aqi",
    horizon = 24,
    onChange,
  } = {},
) {
  if (!Object.hasOwn(measures, metric)) metric = "us_aqi";
  if (!periods.includes(horizon)) horizon = 24;
  const id = "afc-" + ++nextId;
  const formatter = (options) =>
    new Intl.DateTimeFormat("en-GB", { timeZone: timezone, ...options });
  const date = formatter({ weekday: "short", day: "numeric", month: "short" });
  const weekday = formatter({ weekday: "short", day: "numeric" });
  const clock = formatter({
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const zone = formatter({ timeZoneName: "short" });
  const zoneName = (t) =>
    timezone === "Asia/Kolkata"
      ? "IST"
      : zone.formatToParts(t).find((p) => p.type === "timeZoneName").value;
  const stamp = (t) =>
    date.format(t) + " · " + clock.format(t) + " " + zoneName(t);
  const valid = (n) => Number.isFinite(n) && n >= 0;
  const unit = () => (metric === "us_aqi" ? "US AQI" : "µg/m³");
  const number = (v) => v.toFixed(metric === "us_aqi" ? 0 : 1);
  const root = document.createElement("section");
  root.className = "afc";
  root.setAttribute("aria-labelledby", id);
  const $ = (selector) => root.querySelector(selector);
  const controls = (
    name,
    options,
    label,
  ) => `<div class="afc-controls" role="group" aria-label="${label}">
    ${options.map(([v, title]) => `<button type="button" data-${name}="${v}">${title}</button>`).join("")}
    </div>`;
  root.innerHTML = `<style>${css}</style>
    <div class="afc-line"><h2 id="${id}">Hourly forecast</h2>
      ${controls("metric", Object.entries(measures), "Forecast measure")}</div>
    <div class="afc-line afc-readout">
      <div><strong></strong> <span></span><small></small></div>
      ${controls(
        "horizon",
        [
          [24, "24h"],
          [48, "48h"],
          [120, "5d"],
        ],
        "Forecast period",
      )}</div>
    <div class="afc-plot"></div>
    <div class="afc-coverage" role="status" id="${id}-coverage"></div>
    <div class="afc-stats"></div>`;
  container.replaceChildren(root);
  const plot = $(".afc-plot");
  let selected, width, inspect;
  const controlsList = root.querySelectorAll(".afc-controls button");
  controlsList.forEach((button) => {
    button.onclick = () => {
      if (button.getAttribute("aria-pressed") === "true") return;
      if (button.dataset.metric) metric = button.dataset.metric;
      else horizon = Number(button.dataset.horizon);
      draw();
      onChange?.({ metric, horizon });
    };
  });

  function draw() {
    width = plot.clientWidth;
    const focused = plot.matches(":focus-within");
    controlsList.forEach((button) =>
      button.setAttribute(
        "aria-pressed",
        String(
          button.dataset.metric === metric ||
            Number(button.dataset.horizon) === horizon,
        ),
      ),
    );
    const samples = rows.slice(0, horizon).map((r) => r?.[metric]);
    while (samples.length && !valid(samples.at(-1))) samples.pop();
    const points = samples.map((v, i) => ({ v, i })).filter((p) => valid(p.v));
    const stats = $(".afc-stats");
    const coverage = $(".afc-coverage");
    if (!points.length) {
      $(".afc-readout strong").textContent = "—";
      $(".afc-readout span").textContent = unit();
      $(".afc-readout small").textContent = "No forecast values";
      plot.replaceChildren();
      const empty = document.createElement("div");
      empty.className = "afc-empty";
      empty.textContent =
        "No hourly data available. Try another measure or refresh the forecast.";
      plot.append(empty);
      stats.replaceChildren();
      coverage.textContent = "0 of " + horizon + " hours available";
      return;
    }
    const last = samples.length - 1;
    const low = points.reduce((a, b) => (a.v <= b.v ? a : b));
    const high = points.reduce((a, b) => (a.v >= b.v ? a : b));
    coverage.textContent =
      points.length +
      " of " +
      horizon +
      " hours available" +
      (samples.length < horizon
        ? " · Ends " + stamp(rows[last].timestamp)
        : "") +
      (points.length < samples.length ? " · Gaps show missing hours" : "");
    stats.innerHTML = [low, high]
      .map(
        (p, i) => `<button type="button" data-jump="${p.i}">
      <small><i aria-hidden="true">${i ? "↗" : "↘"}</i>${i ? "Peak" : "Lowest"}</small>
      <b>${number(p.v)} <span>${unit()}</span></b><small>${stamp(rows[p.i].timestamp)}</small>
      </button>`,
      )
      .join("");

    // Round up to a readable grid interval while preserving sub-unit variation.
    const quantum = metric === "us_aqi" ? 1 : 0.1;
    const span = Math.max((high.v - low.v) / 3, quantum);
    const magnitude = 10 ** Math.floor(Math.log10(span));
    const step =
      [1, 2, 5, 10].map((n) => n * magnitude).find((n) => n >= span) ??
      10 * magnitude;
    const floor = Math.max(0, Math.floor((low.v + quantum * 1e-6) / step) - 1);
    const ceiling = Math.max(floor + 4, Math.ceil(high.v / step));
    const tick = (n) => String(Number((n * step).toFixed(2)));
    const w = Math.max(150, width),
      h = w < 430 ? 210 : 240;
    const start = 10 + tick(ceiling).length * 7;
    const end = w - 9,
      base = h - 40,
      top = 14;
    const x = (i) =>
      last ? start + ((end - start) * i) / last : (start + end) / 2;
    const y = (v) =>
      base - ((v / step - floor) * (base - top)) / (ceiling - floor);
    let axes = "",
      area = "",
      line = "",
      dots = "";
    for (let n = floor; n <= ceiling; n++) {
      const py = y(n * step);
      axes += `<path d="M${start} ${py}H${end}" stroke="var(--line)" stroke-dasharray="${n === floor ? "none" : "3 4"}"/>
        <text x="${start - 9}" y="${py + 4}" text-anchor="end">${tick(n)}</text>`;
    }
    const count = Math.min(
      last + 1,
      Math.max(2, Math.floor((end - start) / 78) + 1),
    );
    for (let n = 0; n < count; n++) {
      const i = count === 1 ? 0 : Math.round((n * last) / (count - 1));
      const t = rows[i].timestamp;
      const align =
        count === 1
          ? "middle"
          : n === 0
            ? "start"
            : n === count - 1
              ? "end"
              : "middle";
      axes += `<text x="${x(i)}" y="${base + 17}" text-anchor="${align}">${clock.format(t)}
        <tspan x="${x(i)}" dy="14">${weekday.format(t)}</tspan></text>`;
    }
    for (const { v, i } of points) {
      const first = !valid(samples[i - 1]),
        final = !valid(samples[i + 1]);
      const path = x(i) + " " + y(v) + " ";
      line += (first ? "M" : "L") + path;
      area +=
        (first ? "M" + x(i) + " " + base : "") +
        "L" +
        path +
        (final ? "L" + x(i) + " " + base + "Z" : "");
      if (first || final || (end - start) / last > 18) {
        dots += `<circle cx="${x(i)}" cy="${y(v)}" r="${first || final ? 3 : 2}" fill="var(--curve)"/>`;
      }
    }
    plot.innerHTML = `<svg aria-hidden="true" viewBox="0 0 ${w} ${h}">
      <defs><linearGradient id="${id}-wash" x2="0" y2="1"><stop stop-color="var(--curve)" stop-opacity=".25"/>
      <stop offset="1" stop-color="var(--curve)" stop-opacity=".02"/></linearGradient></defs>
      ${axes}<path d="${area}" fill="url(#${id}-wash)"/>
      <path d="${line}" fill="none" stroke="var(--curve)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
      ${dots}<g class="afc-marker"></g></svg>
      <div aria-hidden="true" class="afc-tip"></div>
      <input type="range" min="0" max="${last}" aria-label="Explore hourly forecast" aria-describedby="${id}-coverage">`;
    const slider = $("input");
    const tip = $(".afc-tip");
    inspect = (i) => {
      selected = i;
      slider.value = i;
      const v = samples[i];
      const has = valid(v);
      const px = x(i),
        py = has ? y(v) : base / 2;
      const value = has ? number(v) : "No data";
      const time = stamp(rows[i].timestamp);
      $(".afc-readout strong").textContent = value;
      $(".afc-readout span").textContent = has ? unit() : "";
      $(".afc-readout small").textContent = time;
      slider.setAttribute(
        "aria-valuetext",
        time + " · " + value + (has ? " " + unit() : ""),
      );
      $(".afc-marker").innerHTML =
        `<path d="M${px} ${top}V${base}" stroke="var(--curve)" stroke-dasharray="4 3"/>
        ${
          has
            ? `<circle cx="${px}" cy="${py}" r="10" fill="var(--curve)" opacity=".18"/>
        <circle cx="${px}" cy="${py}" r="5" stroke="var(--surface)" stroke-width="2" fill="var(--curve)"/>`
            : ""
        }`;
      tip.textContent = value;
      tip.style.left =
        "clamp(" +
        (start + 32) +
        "px," +
        (px / w) * 100 +
        "%,calc(100% - 36px))";
      tip.style.top = ((py < top + 30 ? py + 30 : py - 30) / h) * 100 + "%";
    };
    slider.oninput = () => inspect(Number(slider.value));
    const pointer = (event) => {
      const rect = plot.getBoundingClientRect();
      const index = Math.round(
        ((((event.clientX - rect.left) * w) / rect.width - start) * last) /
          (end - start),
      );
      const i = Math.min(last, Math.max(0, index));
      if (selected !== i) inspect(i);
    };
    slider.onpointerdown = (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      e.preventDefault();
      slider.focus({ preventScroll: true });
      slider.setPointerCapture(e.pointerId);
      pointer(e);
    };
    slider.onpointermove = (e) => {
      if (e.isPrimary) pointer(e);
    };
    stats.querySelectorAll("button").forEach(
      (b) =>
        (b.onclick = () => {
          inspect(Number(b.dataset.jump));
          slider.focus({ preventScroll: true });
        }),
    );
    inspect(selected <= last ? selected : points[0].i);
    if (focused) slider.focus({ preventScroll: true });
  }
  draw();
  const observer = new ResizeObserver(() => {
    if (root.isConnected && plot.clientWidth !== width) draw();
  });
  observer.observe(plot);
  return () => {
    observer.disconnect();
    root.remove();
  };
}
