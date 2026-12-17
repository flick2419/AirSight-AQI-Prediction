"""Fetch verified live Delhi PM2.5 observations and a CAMS forecast.

Primary source:
  CPCB real-time resource via India's data.gov.in API.
Forecast source:
  Open-Meteo Air Quality API, based on CAMS atmospheric composition models.
"""

import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import NamedTemporaryFile

import pandas as pd
import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

ROOT = Path(__file__).resolve().parents[1]
PROCESSED = ROOT / "data" / "processed"
DATAGOV_RESOURCE = (
    "https://api.data.gov.in/resource/"
    "3b01bcb8-0b14-4abf-b6f2-c1bfd384ba69"
)
# Public documented sample key for low-volume demo use; a dedicated key is preferred.
DATAGOV_DEMO_KEY = "579b464db66ec23bdd000001cdd3946e44ce4aad7209ff7b23ac571b"
OPEN_METEO_URL = "https://air-quality-api.open-meteo.com/v1/air-quality"


def fetch_live_cpcb():
    api_key = os.environ.get("DATAGOV_API_KEY", DATAGOV_DEMO_KEY)

    with requests.Session() as session:
        records = _station_records(session, api_key)
    return _station_frame(records)


def _station_records(session, api_key):
    records = []
    offset = 0
    page_size = 100
    total = 0
    session.mount(
        "https://",
        HTTPAdapter(
            max_retries=Retry(
                total=1, respect_retry_after_header=False,
                backoff_factor=1.0,
                status_forcelist=(502, 503, 504),
                allowed_methods=("GET",),
            )
        ),
    )

    while True:
        params = {
            "api-key": api_key,
            "format": "json",
            "limit": page_size,
            "offset": offset,
            "filters[city]": "Delhi",
            "filters[pollutant_id]": "PM2.5",
        }
        response = session.get(DATAGOV_RESOURCE, params=params, timeout=(4, 10))
        response.raise_for_status()
        payload = response.json()
        if payload.get("status") != "ok":
            raise RuntimeError("CPCB request unsuccessful")
        total = int(payload.get("total") or total)
        page = payload.get("records", [])
        if not isinstance(page, list) or (not page and offset < total):
            raise ValueError("Incomplete CPCB response")
        records.extend(page)
        offset += len(page)
        if total > 5000 or offset > 5000 or (total and offset > total):
            raise ValueError("Unexpected pagination")
        if (total and offset == total) or (not total and len(page) < page_size):
            return records


def _station_frame(records):
    frame = pd.DataFrame(records)
    required = {"station", "city", "state", "pollutant_id", "pollutant_avg", "last_update"}
    if frame.empty or not required.issubset(frame):
        raise ValueError("Missing CPCB station fields")

    # Validate upstream filters too. Unfiltered rows would mix different pollutants.
    for name in ("station", "state", "city", "pollutant_id"):
        frame[name] = frame[name].astype("string").str.strip()
    frame = frame[
        frame.station.ne("") & frame.city.str.casefold().eq("delhi")
        & frame.state.str.casefold().eq("delhi")
        & frame.pollutant_id.str.upper().eq("PM2.5")
    ].copy()
    frame["timestamp"] = pd.to_datetime(
        frame["last_update"], format="%d-%m-%Y %H:%M:%S", errors="coerce"
    )
    frame["timestamp"] = frame["timestamp"].dt.tz_localize(
        "Asia/Kolkata", ambiguous="NaT", nonexistent="shift_forward"
    )
    frame = frame[frame.timestamp <= pd.Timestamp.now(tz="Asia/Kolkata")].copy()
    for column, limits in {
        "pollutant_min": (0, 10000), "pollutant_max": (0, 10000),
        "pollutant_avg": (0, 10000), "latitude": (-90, 90), "longitude": (-180, 180)
    }.items():
        values = pd.to_numeric(frame.get(column, pd.Series(dtype=float)), errors="coerce")
        frame[column] = values.where(values.between(*limits))

    frame = frame.rename(columns={
        "pollutant_min": "pm25_min",
        "pollutant_max": "pm25_max",
        "pollutant_avg": "pm25_avg",
    })
    # A midpoint of two extrema is not a measured average.
    frame["pm25"] = frame["pm25_avg"]
    frame["source"] = "CPCB via data.gov.in"
    # Only carry a unit when the provider explicitly reports one.
    frame["unit"] = frame.get("unit", pd.NA)
    frame = frame.dropna(subset=["station", "timestamp", "pm25"])
    frame = frame[
        [
            "timestamp", "station", "state", "city", "latitude", "longitude",
            "pm25", "pm25_min", "pm25_max", "pm25_avg", "pollutant_id",
            "source", "unit",
        ]
    ].sort_values(["timestamp", "station"], ascending=[False, True])
    # One vote per station in city-level summary statistics.
    frame = frame.drop_duplicates(subset=["station"], keep="first")
    if frame.empty:
        raise RuntimeError("CPCB records contained no usable PM2.5 averages.")
    return frame


def fetch_open_meteo_forecast():
    params = {
        "latitude": 28.6139,
        "longitude": 77.2090,
        "current": "pm2_5,pm10,us_aqi,european_aqi",
        "hourly": "pm2_5,pm10,us_aqi",
        "forecast_days": 5,
        "timezone": "Asia/Kolkata",
    }
    response = requests.get(OPEN_METEO_URL, params=params, timeout=(5, 15))
    response.raise_for_status()
    payload = response.json()
    return _forecast_frame(payload), payload.get("current", {})


def _forecast_frame(payload):
    # Timestamps in the CSV are naive IST, matching the dashboard and old snapshots.
    if payload.get("utc_offset_seconds", 19800) != 19800:
        raise ValueError("Unexpected forecast timezone")
    hourly = payload.get("hourly", {})
    times = hourly.get("time", [])
    if not isinstance(times, list) or not times:
        raise ValueError("Missing forecast timestamps")
    frame = pd.DataFrame({"timestamp": pd.to_datetime(
        times, format="%Y-%m-%dT%H:%M", errors="coerce"
    )})
    for field, column in (("pm2_5", "pm25_forecast"), ("pm10", "pm10_forecast"),
                          ("us_aqi", "us_aqi")):
        values = hourly.get(field)
        if not isinstance(values, list) or len(values) != len(times):
            raise ValueError(f"Incomplete {field} forecast")
        series = pd.to_numeric(pd.Series(values), errors="coerce")
        frame[column] = series.where(series.between(0, 10000))
    start = pd.Timestamp.now(tz="Asia/Kolkata").floor("h").tz_localize(None)
    valid_hours = frame.timestamp.between(start, start + pd.Timedelta(hours=119))
    frame = frame[valid_hours & frame.timestamp.dt.minute.eq(0)]
    frame = frame.dropna(subset=["pm25_forecast", "pm10_forecast", "us_aqi"], how="all")
    if frame.empty or frame.timestamp.duplicated().any():
        raise ValueError("Cannot use expired, empty or ambiguous forecast")
    return frame.sort_values("timestamp")


def atomic_write(path, content):
    with NamedTemporaryFile(dir=path.parent, delete=False) as handle:
        temp = Path(handle.name)
    try:
        temp.write_text(content, encoding="utf-8")
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def refresh():
    """Keep each last good source independently. Never log request URLs with keys."""
    PROCESSED.mkdir(parents=True, exist_ok=True)
    status_path = PROCESSED / "live_status.json"
    try:
        status = json.loads(status_path.read_text(encoding="utf-8"))
        if not isinstance(status, dict):
            status = {}
    except (OSError, ValueError):
        status = {}
    now = pd.Timestamp.now(tz="Asia/Kolkata").isoformat()
    status.update(attempted_at=now, failed=[])
    with ThreadPoolExecutor(max_workers=2) as pool:
        jobs = {"forecast": pool.submit(fetch_open_meteo_forecast),
                "stations": pool.submit(fetch_live_cpcb)}
        for source, job in jobs.items():
            try:
                if source == "forecast":
                    frame, current = job.result()
                    filename = "open_meteo_air_quality_forecast.csv"
                    fields = dict(open_meteo_current=current, forecast_source="CAMS via Open-Meteo")
                else:
                    frame = job.result()
                    filename = "live_cpcb_pm25.csv"
                    fields = dict(live_source="CPCB via data.gov.in",
                                  stations=int(frame.station.nunique()), records=len(frame),
                                  latest_observation=frame.timestamp.max().isoformat(),
                                  live_mean_pm25=round(float(frame.pm25.mean()), 2),
                                  live_median_pm25=round(float(frame.pm25.median()), 2),
                                  live_max_pm25=round(float(frame.pm25.max()), 2))
                atomic_write(PROCESSED / filename, frame.to_csv(index=False))
                status.update(fields)
                status[source + "_at"] = now
            except Exception as exc:
                print(f"{source} unavailable ({type(exc).__name__}). Keeping previous snapshot.")
                status["failed"].append(source)
    if not status["failed"]:
        status["fetched_at"] = now
    atomic_write(status_path, json.dumps(status, indent=2))
    return status["failed"]


if __name__ == "__main__":
    failures = refresh()
    print("Refresh complete." if not failures else "Failed sources: " + ", ".join(failures))
    raise SystemExit(int(bool(failures)))
