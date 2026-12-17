import { land, borders } from "./world-land.mjs";

const bands = [
  [50, "Good", "#13794e"],
  [100, "Moderate", "#ffce53"],
  [150, "Unhealthy for sensitive groups", "#b84c08"],
  [200, "Unhealthy", "#c22944"],
  [300, "Very unhealthy", "#7b3c9c"],
  [Infinity, "Hazardous", "#762238"],
  [null, "Unavailable", "#596478"],
];

const css = `
.as-map{--ocean:#eff5ff;--coast:#c4d1e7;--border:#f6f8ff;background:var(--surface);color:var(--text);border:1px solid var(--line);border-radius:20px;overflow:hidden;container-type:inline-size}
[data-dark=true] .as-map{--ocean:#101a30;--coast:#334a6c;--border:#1d3050}
.as-map *{box-sizing:border-box}
.as-map header,.as-map .wm-tools,.as-map footer,.as-map .wm-scale,.as-map .wm-options{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.as-map header,.as-map footer{padding:14px 18px;justify-content:space-between;gap:12px}
.as-map button,.as-map select{font:inherit;color:inherit;cursor:pointer;line-height:1.3;border-radius:10px;background:var(--surface);border:1px solid var(--line);min-height:40px;padding:8px 12px;max-width:100%;font-weight:600}
.as-map button:disabled{opacity:.45;cursor:default}
.as-map button:enabled:hover{background:var(--soft)}
.as-map :focus-visible{outline:3px solid var(--primary);outline-offset:2px}
.as-map .wm-tools{gap:5px}
.as-map .wm-tools button{min-width:40px;padding:6px 10px}
.as-map .wm-tools .wm-zoom{font-size:20px}
.as-map .wm-tools output{min-width:44px;text-align:center;font-variant-numeric:tabular-nums;font-size:12px}
.as-map .wm-view{height:clamp(270px,51cqi,600px);position:relative;overflow:hidden;isolation:isolate;cursor:grab;background:var(--ocean);touch-action:none;user-select:none;outline-offset:-4px}
.as-map .wm-view:active{cursor:grabbing}
.as-map .wm-view>svg,.as-map .wm-pins{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.as-map button.wm-pin{transform:translate(-50%,-50%);display:flex;align-items:center;justify-content:center;gap:3px;position:absolute;min-height:0;height:35px;min-width:35px;padding:0 5px;border-radius:22px;border:2px solid var(--surface);background:var(--paint);color:var(--ink,#fff);box-shadow:0 2px 6px #14264342;font:700 12px/1.1 var(--font,system-ui);touch-action:none}
.as-map button.wm-pin:hover{background:var(--paint)}
.as-map button.wm-group{--paint:var(--surface);--ink:var(--text);border-color:var(--primary)}
.as-map button.wm-pin[aria-current=true]{box-shadow:0 0 0 3px var(--primary),0 3px 14px #241e7966;z-index:1}
.as-map button.wm-pin:is(:hover,:focus-visible){z-index:3;transform:translate(-50%,-50%) scale(1.12)}
.as-map .wm-info{font-size:13px;padding:11px 18px;background:var(--soft);min-height:42px;overflow-wrap:anywhere}
.as-map .wm-options{padding:12px 18px}
.as-map .wm-options:empty{display:none}
.as-map .wm-scale{gap:6px 15px;margin-top:6px}
.as-map .wm-scale span{display:inline-flex;align-items:center;gap:6px}
.as-map .wm-scale i{display:block;width:11px;height:11px;border-radius:50%;box-shadow:0 0 0 1px #80808030}
.as-map footer{margin:0;color:var(--text);letter-spacing:normal;font-size:12px;align-items:baseline;line-height:1.65}
.as-map footer small{font-size:12px}
.as-map select{min-width:0;text-overflow:ellipsis}
@container (max-width:580px){.as-map header,.as-map footer{padding:12px}.as-map select{width:100%}.as-map .wm-tools{width:100%;justify-content:space-between}.as-map .wm-tools button{font-size:13px}.as-map .wm-info{padding:10px 12px}.as-map .wm-view{height:310px}}
@media(forced-colors:active){.as-map .wm-pin{forced-color-adjust:none}.as-map .wm-view>svg{forced-color-adjust:none}}
`;

function reading(city) {
  const value =
    Number.isFinite(city.aqi) && city.aqi >= 0 ? Math.round(city.aqi) : null;
  const band =
    value === null ? bands.at(-1) : bands.find(([limit]) => value <= limit);
  const label = [city.name, city.country].filter(Boolean).join(", ");
  return {
    value,
    band,
    text:
      label +
      " · " +
      (value === null ? "AQI unavailable" : value + " US AQI · " + band[1]),
  };
}

const clamp = (x, min, max) => Math.min(max, Math.max(min, x));

/** Render a locally hosted Natural Earth basemap in geographic coordinates. */
export function mountMap(container, { cities, selected, onSelect }) {
  const root = document.createElement("section");
  root.className = "as-map";
  root.setAttribute("aria-label", "City air quality map");
  root.innerHTML = `<style>${css}</style>
    <header><select aria-label="Open a city overview"><option value="">Open a city overview…</option></select>
      <div class="wm-tools">
        <button type="button" data-control="world">World</button>
        <button type="button" data-control="focus">My city</button>
        <button type="button" class="wm-zoom" data-control="out" aria-label="Zoom out">−</button>
        <output aria-label="Zoom level"></output>
        <button type="button" class="wm-zoom" data-control="in" aria-label="Zoom in">+</button>
      </div>
    </header>
    <div class="wm-view" tabindex="0" role="group" aria-label="City map. Use arrow keys to pan, plus and minus to zoom, or Home to reset.">
      <svg aria-hidden="true" preserveAspectRatio="none">
        <path fill="var(--coast)" fill-rule="evenodd" d="${land}"/>
        <path fill="none" stroke="var(--border)" stroke-width="1" vector-effect="non-scaling-stroke" d="${borders}"/>
      </svg>
      <div class="wm-pins"></div>
    </div>
    <div class="wm-info"></div><div class="wm-options"></div>
    <footer><div><b>US AQI</b><div class="wm-scale"></div></div>
    <small>Drag or use arrow keys to pan · Basemap by Natural Earth</small></footer>`;
  container.replaceChildren(root);
  const $ = (selector) => root.querySelector(selector);
  const view = $(".wm-view"),
    map = $("svg"),
    pins = $(".wm-pins"),
    picker = $("select");
  const info = $(".wm-info"),
    options = $(".wm-options");
  const entries = cities
    .filter(
      (c) =>
        Number.isFinite(c.lat) &&
        Math.abs(c.lat) <= 90 &&
        Number.isFinite(c.lon) &&
        Math.abs(c.lon) <= 180,
    )
    .map((city) => ({
      city,
      ...reading(city),
      x: (city.lon + 180) * 16,
      y: (90 - city.lat) * 16,
    }));
  const current = entries.find((p) => p.city.id === selected);
  const focus = $('[data-control="focus"]');
  focus.hidden = !current;
  if (current) focus.textContent = current.city.name;
  entries.forEach((p, i) => picker.add(new Option(p.text, String(i))));
  picker.disabled = !entries.length;
  picker.onchange = () => {
    if (picker.value !== "") {
      const p = entries[Number(picker.value)];
      picker.value = "";
      onSelect(p.city);
    }
  };
  bands.forEach(([limit, label, paint], i) => {
    const item = document.createElement("span"),
      dot = document.createElement("i");
    dot.style.background = paint;
    const range =
      limit === null
        ? ""
        : limit === Infinity
          ? "301+ "
          : (i ? bands[i - 1][0] + 1 : 0) + "–" + limit + " ";
    item.append(dot, range + label);
    $(".wm-scale").append(item);
  });

  const MAX = 256;
  let centerX = 2880,
    centerY = 1440,
    zoom = 1,
    scale,
    width,
    height;
  const hint = entries.length
    ? "Select an AQI marker for details. Group counts zoom into nearby cities."
    : "No city locations available.";
  function recenter(x, y, z) {
    zoom = clamp(z, 1, MAX);
    centerX = x;
    centerY = y;
    render();
  }
  function zoomBy(factor, x = width / 2, y = height / 2) {
    const next = clamp(zoom * factor, 1, MAX);
    const shift = (1 - zoom / next) / scale;
    recenter(
      centerX + (x - width / 2) * shift,
      centerY + (y - height / 2) * shift,
      next,
    );
  }
  function selectGroup(group) {
    if (group.length === 1) return onSelect(group[0].city);
    const xs = group.map((p) => p.x),
      ys = group.map((p) => p.y);
    const mid = (a) => (Math.min(...a) + Math.max(...a)) / 2;
    const span = (a) => Math.max(...a) - Math.min(...a);
    if (zoom < MAX && (span(xs) || span(ys))) {
      const fit =
        Math.min(width / (span(xs) || 1), height / (span(ys) || 1)) / scale;
      recenter(mid(xs), mid(ys), zoom * Math.max(2, fit * 0.58));
      view.focus({ preventScroll: true });
    } else {
      options.replaceChildren();
      for (const point of group) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = point.text;
        button.onclick = () => onSelect(point.city);
        options.append(button);
      }
      options.firstChild.focus();
    }
  }
  function render() {
    width = view.clientWidth;
    height = view.clientHeight;
    if (!width || !height) return;
    scale =
      Math.max(0.001, Math.min((width - 42) / 5760, (height - 42) / 2880)) *
      zoom;
    const spanX = width / scale,
      spanY = height / scale;
    const bound = (v, size, span) =>
      span >= size
        ? size / 2
        : clamp(v, span / 2 - 24 / scale, size - span / 2 + 24 / scale);
    centerX = bound(centerX, 5760, spanX);
    centerY = bound(centerY, 2880, spanY);
    map.setAttribute(
      "viewBox",
      [centerX - spanX / 2, centerY - spanY / 2, spanX, spanY].join(" "),
    );
    $("output").textContent = +zoom.toFixed(1) + "×";
    $('[data-control="out"]').disabled = zoom <= 1;
    $('[data-control="in"]').disabled = zoom >= MAX;
    options.replaceChildren();
    info.textContent = hint;
    const groups = [];
    // Group nearby pins on screen. Never average air quality across a group.
    for (const point of entries) {
      const x = (point.x - centerX) * scale + width / 2,
        y = (point.y - centerY) * scale + height / 2;
      if (x < 0 || x > width || y < 0 || y > height) continue;
      const close = groups.find((g) => Math.hypot(x - g.x, y - g.y) < 46);
      if (close) close.items.push(point);
      else groups.push({ x, y, items: [point] });
    }
    pins.replaceChildren();
    groups.forEach(({ x, y, items }) => {
      const p = items[0],
        grouped = items.length > 1;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "wm-pin";
      button.style.left = x + "px";
      button.style.top = y + "px";
      if (items.includes(current)) button.setAttribute("aria-current", "true");
      if (grouped) {
        button.classList.add("wm-group");
        button.innerHTML =
          '<svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><circle cx="6" cy="2" r="2"/><circle cx="2" cy="9" r="2"/><circle cx="10" cy="9" r="2"/></svg>' +
          items.length;
      } else {
        button.style.setProperty("--paint", p.band[2]);
        if (p.band[0] === 100) button.style.setProperty("--ink", "#35260b");
        button.textContent = p.value ?? "—";
      }
      const label = grouped
        ? items.length +
          " cities · " +
          items
            .slice(0, 4)
            .map((p) => p.city.name)
            .join(", ") +
          (items.length > 4 ? "…" : "")
        : p.text;
      button.setAttribute(
        "aria-label",
        (grouped ? "Explore " : "Open ") + label,
      );
      button.onfocus = button.onpointerenter = () => {
        info.textContent = label;
      };
      button.onblur = button.onpointerleave = () => {
        info.textContent = hint;
      };
      button.onclick = () => selectGroup(items);
      pins.append(button);
    });
  }
  const reset = () => recenter(2880, 1440, 1);
  $('[data-control="world"]').onclick = reset;
  focus.onclick = () => {
    if (current) recenter(current.x, current.y, 32);
  };
  $('[data-control="out"]').onclick = () => zoomBy(0.5);
  $('[data-control="in"]').onclick = () => zoomBy(2);
  view.onkeydown = (e) => {
    const arrows = {
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
    };
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const dir = arrows[e.key];
    if (dir)
      recenter(
        centerX + (dir[0] * width) / (4 * scale),
        centerY + (dir[1] * height) / (4 * scale),
        zoom,
      );
    else if (e.key === "Home") reset();
    else if (["+", "=", "-"].includes(e.key)) zoomBy(e.key === "-" ? 0.5 : 2);
    else return;
    e.preventDefault();
    view.focus({ preventScroll: true });
  };
  const touches = new Map();
  const distance = () => {
    const [a, b] = [...touches.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  view.onpointerdown = (e) => {
    if (e.button !== 0 || e.target.closest("button")) return;
    view.setPointerCapture(e.pointerId);
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  view.onpointermove = (e) => {
    const prev = touches.get(e.pointerId);
    if (!prev) return;
    const old = touches.size === 2 ? distance() : 0;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (old) {
      const [a, b] = [...touches.values()],
        rect = view.getBoundingClientRect();
      zoomBy(
        distance() / old,
        (a.x + b.x) / 2 - rect.left,
        (a.y + b.y) / 2 - rect.top,
      );
    } else
      recenter(
        centerX + (prev.x - e.clientX) / scale,
        centerY + (prev.y - e.clientY) / scale,
        zoom,
      );
  };
  view.onlostpointercapture =
    view.onpointerup =
    view.onpointercancel =
      (e) => touches.delete(e.pointerId);
  view.ondblclick = (e) => {
    if (e.target.closest("button")) return;
    const rect = view.getBoundingClientRect();
    zoomBy(2, e.clientX - rect.left, e.clientY - rect.top);
  };
  const resize = new ResizeObserver(render);
  resize.observe(view);
  render();
  return () => {
    resize.disconnect();
    touches.clear();
    root.remove();
  };
}
