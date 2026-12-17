"""AirSight Delhi dashboard. All naive source times are India local time."""
import hashlib
import json
import math
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Lock
from time import monotonic

import pandas as pd
import streamlit as st

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
from src.download_live_air_quality import PROCESSED, refresh

st.set_page_config(page_title="AirSight · Delhi", page_icon="🌬️", layout="wide")
st.html("""<style>
.stApp {background:#f5f7f6;color:#182f32;color-scheme:light}
header[data-testid=stHeader]{display:none}
.stMainBlockContainer{max-width:1260px;padding:0 4% 3rem}
</style>""")


def asset(name):
    return (HERE / name).read_text(encoding="utf8")


dashboard = st.components.v2.component(
    "airsight", html='<main id="app"></main>', css=asset("dashboard.css"),
    js=asset("dashboard.js"), isolate_styles=True,
)


class Updates:
    """Share one in-flight write across browser sessions without worker UI calls."""
    def __init__(self):
        self.pool = ThreadPoolExecutor(max_workers=1)
        self.lock = Lock()
        self.job = None
        self.started = float("-inf")

    def request(self, *, auto=False):
        with self.lock:
            if self.job and not self.job.done():
                return
            if auto and monotonic() - self.started < 3600:
                return
            if monotonic() - self.started < 30:
                st.toast("Please wait 30 seconds between refreshes.")
                return
            self.job = self.pool.submit(refresh)
            self.started = monotonic()


@st.cache_resource
def coordinator():
    return Updates()


updates = coordinator()


def read_json(name):
    try:
        obj = json.loads((PROCESSED / name).read_text(encoding="utf-8-sig"))
        return obj if isinstance(obj, dict) else {}
    except (ValueError, OSError):
        return {}


def csv(name, required):
    try:
        frame = pd.read_csv(PROCESSED / name)
        if set(required).issubset(frame.columns):
            return frame
    except (OSError, ValueError):
        pass
    return pd.DataFrame(columns=required)


def local_times(series):
    # Source files may mix Delhi wall times with explicit offsets.
    def parse(value):
        try:
            if not isinstance(value, str):
                return pd.NaT
            stamp = pd.Timestamp(value)
            if stamp.tzinfo is None:
                stamp = stamp.tz_localize("Asia/Kolkata")
            return stamp.tz_convert("Asia/Kolkata")
        except (ValueError, TypeError, OverflowError):
            return pd.NaT

    return pd.to_datetime(series.map(parse), utc=True, errors="coerce").dt.tz_convert("Asia/Kolkata")


def age(stamp):
    try:
        value = pd.Timestamp(stamp)
        if value.tzinfo is None or value > now:
            return float("inf")
        return (now - value).total_seconds() / 3600
    except (TypeError, ValueError, OverflowError):
        return float("inf")


def readings():
    frame = csv("live_cpcb_pm25.csv", ["station", "pm25", "timestamp"])
    frame["timestamp"] = local_times(frame.timestamp)
    frame["station"] = frame.station.astype("string").str.strip().replace("", pd.NA)
    frame["pm25"] = pd.to_numeric(frame.get("pm25_avg", frame.pm25), errors="coerce")
    frame = frame[frame.pm25.between(0, 10000) & (frame.timestamp <= now)]
    frame = frame.dropna(subset=["station"]).sort_values("timestamp").drop_duplicates("station", keep="last")
    frame["Updated (IST)"] = frame.timestamp.dt.tz_convert("Asia/Kolkata").dt.strftime("%d %b %Y, %H:%M")
    frame["Status"] = (now - frame.timestamp > pd.Timedelta(hours=3)).map({True: "Stale", False: "Recent"})
    return frame.sort_values("pm25", ascending=False)


def forecast():
    frame = csv("open_meteo_air_quality_forecast.csv", ["timestamp", "pm25_forecast", "pm10_forecast"])
    frame["timestamp"] = local_times(frame.timestamp).dt.tz_localize(None)
    start = now.floor("h").tz_localize(None)
    end = start.normalize() + pd.Timedelta(days=5)
    frame = frame[frame.timestamp.between(start, end, inclusive="left")
                  & frame.timestamp.eq(frame.timestamp.dt.floor("h"))].copy()
    for key in ["pm25_forecast", "pm10_forecast", "us_aqi"]:
        values = pd.to_numeric(frame.get(key, pd.Series(dtype=float)), errors="coerce")
        frame[key] = values.where(values.between(0, 10000))
    frame = frame[["timestamp", "pm25_forecast", "pm10_forecast", "us_aqi"]]
    return frame.dropna(thresh=2).groupby("timestamp", as_index=False).last()


def stations(frame):
    st.subheader("Delhi monitoring stations")
    st.caption("CPCB via data.gov.in · PM2.5 averages as reported by the source · Stale after 3 hours")
    if frame.empty:
        st.info("No station data available. Refresh to retry or configure DATAGOV_API_KEY on the server.")
        return
    if "stations" in failed:
        st.warning("The last station refresh failed. Showing the saved readings.")
    st.caption("The feed may omit units. Keep station values separate from the modelled US AQI.")
    names = st.multiselect("Search or compare stations", sorted(frame.station))
    if names:
        frame = frame[frame.station.isin(names)]
    recent = frame[frame.Status == "Recent"]
    stale = len(frame) - len(recent)
    if stale:
        st.caption(f"{stale} of {len(frame)} selected readings are stale and excluded from the summary.")
    a, b, c = st.columns(3)
    a.metric("Recent stations", len(recent))
    b.metric("Recent mean", f"{recent.pm25.mean():.1f}" if len(recent) else "—")
    c.metric("Recent peak", f"{recent.pm25.max():.1f}" if len(recent) else "—")
    if {"latitude", "longitude"} <= set(frame):
        points = frame[["latitude", "longitude"]].apply(pd.to_numeric, errors="coerce")
        points = points[points.latitude.between(28, 29) & points.longitude.between(76, 78)]
        if not points.empty:
            points["color"] = frame.loc[points.index, "Status"].map({"Recent": "#087d71", "Stale": "#90959a"})
            if st.toggle("Coordinate view · works without map tiles"):
                import altair as alt

                sites = frame.loc[points.index, ["station", "pm25", "Status", "Updated (IST)"]].join(
                    points[["latitude", "longitude"]]
                )
                plot = alt.Chart(sites).mark_circle(size=135).encode(
                    x=alt.X("longitude:Q", title="Longitude (°E)", scale=alt.Scale(zero=False)),
                    y=alt.Y("latitude:Q", title="Latitude (°N)", scale=alt.Scale(zero=False)),
                    color=alt.Color("Status:N", scale=alt.Scale(
                        domain=["Recent", "Stale"], range=["#087d71", "#90959a"])),
                    tooltip=["station:N", "pm25:Q", "Updated (IST):N", "Status:N"],
                ).interactive()
                st.altair_chart(plot, width="stretch")
            else:
                st.map(points, size=250, color="color", zoom=9)
            st.caption("Teal markers show recent readings. Grey markers show stale readings.")
    cols = ["station", "pm25", "pm25_min", "pm25_max", "Updated (IST)", "Status"]
    st.dataframe(frame[[c for c in cols if c in frame]], hide_index=True,
                 column_config={"station": "Station", "pm25": "PM2.5 average",
                                "pm25_min": "Minimum", "pm25_max": "Maximum"})
    st.download_button("Download selected stations", frame.to_csv(index=False), "delhi-stations.csv")


def research():
    st.subheader("Model comparison")
    st.caption("Historical 24-hour PM2.5 test set · Lower MAE and RMSE are better (µg/m³). Higher R² is better.")
    meta = read_json("evaluation_meta.json")
    try:
        raw = (PROCESSED / "results.json").read_bytes()
        results = json.loads(raw)
        if not isinstance(results, dict):
            results = {}
    except (OSError, ValueError):
        results = {}

    def score(row, key):
        try:
            value = float(row[key])
            if math.isfinite(value) and (value <= 1 if key == "R2" else value >= 0):
                return value
        except (KeyError, TypeError, ValueError, OverflowError):
            pass
        return None

    rows = [{"Model": k, **{m: score(row, m) for m in ("MAE", "RMSE", "R2")}}
            for k, row in results.items() if isinstance(row, dict) and score(row, "MAE") is not None]
    if rows:
        verified = (meta.get("protocol") == "time-safe-v1"
                    and meta.get("results_sha256") == hashlib.sha256(raw).hexdigest())
        if verified:
            st.caption(f"Chronological split · {meta.get('train_rows')} training rows · "
                       f"{meta.get('test_rows')} test rows · 24-hour label gap")
        else:
            st.warning("Unverified evaluation. Older runs may use future observations. "
                       "Rerun the pipeline from cleaning to confirm the split.")
        scores = pd.DataFrame(rows).sort_values("MAE")
        baseline = scores[scores.Model == "Baseline (Persistence)"]
        if not baseline.empty and baseline.iloc[0].MAE > 0:
            scores["MAE reduction (%)"] = (100 * (1 - scores.MAE / baseline.iloc[0].MAE)).round(2)
            st.caption("Positive percentages mean lower error than a forecast that repeats the current PM2.5.")
        st.dataframe(scores, hide_index=True, column_config={"R2": "R²"})
        st.download_button("Download scores", scores.to_csv(index=False), "model-comparison.csv")
    else:
        st.info("Run the training pipeline in README.md to compare model scores.")
    shap = ROOT / "data/external/shap_summary.png"
    if rows and shap.is_file():
        plot = shap.read_bytes()
        if verified and meta.get("shap_sha256") == hashlib.sha256(plot).hexdigest():
            st.image(plot, caption="Ridge global feature impact")
        else:
            st.caption("Saved SHAP plot hidden because it cannot be linked to this evaluation.")
    st.subheader("Historical AQI archive")
    df = csv("aqi_summary.csv", ["state", "area", "date", "aqi"])
    # Parse repeated archive dates once per distinct timestamp.
    dates = df.date.dropna().drop_duplicates()
    lookup = dict(zip(dates, local_times(dates).dt.tz_localize(None).dt.normalize()))
    df["date"] = df.date.map(lookup)
    df["aqi"] = pd.to_numeric(df.aqi, errors="coerce")
    df = df[df.aqi.between(0, 500)].dropna(subset=["date", "area"])
    if df.empty:
        st.info("Import an AQI archive with src/import_aqi_summary.py to explore city trends.")
        return
    for col in ("state", "area"):
        choice = st.selectbox(col.title(), ["All"] + sorted(df[col].dropna().unique()))
        if choice != "All":
            df = df[df[col] == choice]
    bounds = df.date.min().date(), df.date.max().date()
    if bounds[0] < bounds[1]:
        dates = st.date_input("Archive dates", value=bounds, min_value=bounds[0], max_value=bounds[1])
        if len(dates) != 2:
            st.info("Select both dates to view the archive.")
            return
        df = df[df.date.dt.date.between(*dates)]
    if df.empty:
        st.info("No records in this date range.")
        return
    st.caption(f"{len(df):,} records · Mean AQI {df.aqi.mean():.1f} · Highest {df.aqi.max():.0f}")
    st.line_chart(df.groupby("date").aqi.mean())
    st.dataframe(df.sort_values("date", ascending=False), hide_index=True)
    st.download_button("Download filtered archive", df.to_csv(index=False), "aqi-archive.csv")


now = pd.Timestamp.now(tz="Asia/Kolkata")
status = read_json("live_status.json")
attempt_age = age(status.get("attempted_at"))
if attempt_age >= 1:
    updates.request(auto=True)
if updates.job and updates.job.done():
    status = read_json("live_status.json")
failed = status.get("failed")
failed = [x for x in failed if x in ("stations", "forecast")] if isinstance(failed, list) else []
job = updates.job
busy = bool(job and not job.done())
page = st.session_state.get("page", "Overview")
live = readings()
hours = forecast()
stamp = status.get("forecast_at")
fresh = 0 <= age(stamp) <= 12
payload = dict(
    page=page, busy=busy, fresh=fresh,
    fetched=pd.Timestamp(stamp).tz_convert("Asia/Kolkata").strftime("%d %b, %H:%M") if age(stamp) < float("inf") else None,
    failed=failed, hour=now.strftime("%Y-%m-%dT%H"),
    rows=json.loads(hours.to_json(orient="records", date_format="iso")),
    stations=int((live.Status == "Recent").sum()), skyline=asset("skyline.svg"),
)
result = dashboard(data=payload, key="city", on_action_change=lambda: None)
if result.action:
    if result.action == "Refresh":
        updates.request()
    elif result.action in ("Overview", "Stations", "Research"):
        st.session_state.page = result.action
    st.rerun()
if page == "Stations":
    stations(live)
elif page == "Research":
    research()
elif not hours.empty:
    st.download_button("Download hourly CSV", hours.to_csv(index=False), "delhi-forecast-ist.csv")
st.caption("Academic prototype · Times in IST · Modelled US AQI differs from India’s national AQI. "
           "Forecast by [CAMS](https://atmosphere.copernicus.eu/) via [Open-Meteo](https://open-meteo.com/) · "
           "Stations via [data.gov.in](https://data.gov.in/).")
if not busy:
    # React to each freshness boundary, even between full clock hours.
    boundaries = [now.floor("h") + pd.Timedelta(hours=1)]
    if attempt_age < 1:
        boundaries.append(now + pd.Timedelta(hours=1 - attempt_age))
    if fresh:
        boundaries.append(now + pd.Timedelta(hours=12 - age(stamp)))
    recent_times = live.loc[live.Status == "Recent", "timestamp"]
    if not recent_times.empty:
        boundaries.append(recent_times.min() + pd.Timedelta(hours=3))
    deadline = min(boundaries)

    @st.fragment(run_every=60)
    def tick():
        clock = pd.Timestamp.now(tz="Asia/Kolkata")
        if clock > deadline or updates.job is not job:
            st.rerun()
    tick()
if busy:
    @st.fragment(run_every=2)
    def poll():
        if job.done():
            st.rerun()
    poll()
elif job and job.exception():
    st.warning("Refresh interrupted. Check snapshot storage and try again.")
