"""AirSight Delhi dashboard. All naive source times are India local time."""
import json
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
        self.started = -1000

    def request(self):
        with self.lock:
            if self.job and not self.job.done():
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


def age(stamp):
    try:
        value = pd.Timestamp(stamp)
        if value.tzinfo is None:
            return float("inf")
        return (now - value).total_seconds() / 3600
    except (TypeError, ValueError):
        return float("inf")


def readings():
    frame = csv("live_cpcb_pm25.csv", ["station", "pm25", "timestamp"])
    frame["timestamp"] = pd.to_datetime(frame.timestamp, errors="coerce", format="mixed")
    if frame.timestamp.dt.tz is None:
        frame["timestamp"] = frame.timestamp.dt.tz_localize("Asia/Kolkata")
    frame["pm25"] = pd.to_numeric(frame.get("pm25_avg", frame.pm25), errors="coerce")
    frame = frame[frame.pm25.between(0, 10000) & (frame.timestamp <= now)]
    frame = frame.dropna(subset=["station"]).sort_values("timestamp").drop_duplicates("station", keep="last")
    frame["Updated (IST)"] = frame.timestamp.dt.tz_convert("Asia/Kolkata").dt.strftime("%d %b %Y, %H:%M")
    frame["Status"] = frame.timestamp.map(lambda x: "Stale" if age(x) > 3 else "Recent")
    return frame.sort_values("pm25", ascending=False)


def forecast():
    frame = csv("open_meteo_air_quality_forecast.csv", ["timestamp", "pm25_forecast", "pm10_forecast"])
    frame["timestamp"] = pd.to_datetime(frame.timestamp, errors="coerce", format="mixed")
    if frame.timestamp.dt.tz is not None:
        frame["timestamp"] = frame.timestamp.dt.tz_convert("Asia/Kolkata").dt.tz_localize(None)
    start = now.floor("h").tz_localize(None)
    frame = frame[frame.timestamp.between(start, start + pd.Timedelta(hours=119))].copy()
    for key in ["pm25_forecast", "pm10_forecast", "us_aqi"]:
        values = pd.to_numeric(frame.get(key, pd.Series(dtype=float)), errors="coerce")
        frame[key] = values.where(values.between(0, 10000))
    return frame.sort_values("timestamp").drop_duplicates("timestamp")


def stations(frame):
    st.subheader("Delhi monitoring stations")
    st.caption("CPCB via data.gov.in · Reported PM2.5 averages in µg/m³ · Stale after 3 hours")
    if frame.empty:
        st.info("No station data available. Refresh to retry or configure DATAGOV_API_KEY on the server.")
        return
    names = st.multiselect("Search or compare stations", sorted(frame.station))
    if names:
        frame = frame[frame.station.isin(names)]
    recent = frame[frame.Status == "Recent"]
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
    st.dataframe(frame[[c for c in cols if c in frame]], hide_index=True)
    st.download_button("Download selected stations", frame.to_csv(index=False), "delhi-stations.csv")


def research():
    st.subheader("Model comparison")
    st.caption("Historical 24-hour PM2.5 test set · Lower MAE and RMSE are better (µg/m³). Higher R² is better.")
    results = read_json("results.json")
    rows = [{"Model": k, **{m: row.get(m) for m in ("MAE", "RMSE", "R2")}}
            for k, row in results.items() if isinstance(row, dict) and "MAE" in row]
    if rows:
        st.dataframe(pd.DataFrame(rows).sort_values("MAE"), hide_index=True)
    else:
        st.info("Run the training pipeline in README.md to compare model scores.")
    shap = ROOT / "data/external/shap_summary.png"
    if shap.exists():
        st.image(str(shap), caption="Ridge global feature impact")
    st.subheader("Historical AQI archive")
    df = csv("aqi_summary.csv", ["state", "area", "date", "aqi"])
    df["date"] = pd.to_datetime(df.date, errors="coerce")
    df["aqi"] = pd.to_numeric(df.aqi, errors="coerce")
    df = df.dropna(subset=["date", "aqi"])
    if df.empty:
        st.info("Import an AQI archive with src/import_aqi_summary.py to explore city trends.")
        return
    for col in ("state", "area"):
        choice = st.selectbox(col.title(), ["All"] + sorted(df[col].dropna().unique()))
        if choice != "All":
            df = df[df[col] == choice]
    st.caption(f"{len(df):,} records · Mean AQI {df.aqi.mean():.1f} · Highest {df.aqi.max():.0f}")
    st.line_chart(df.groupby("date").aqi.mean())
    st.dataframe(df.sort_values("date", ascending=False), hide_index=True)


now = pd.Timestamp.now(tz="Asia/Kolkata")
status = read_json("live_status.json")
if age(status.get("attempted_at")) > 1 and monotonic() - updates.started >= 3600:
    updates.request()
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
    failed=status.get("failed", []), hour=now.strftime("%Y-%m-%dT%H"),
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
    @st.fragment(run_every=60)
    def tick():
        clock = pd.Timestamp.now(tz="Asia/Kolkata")
        if clock.floor("h") != now.floor("h") or (updates.job is not job):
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
