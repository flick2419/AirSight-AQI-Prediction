"""Fetch verified live Delhi PM2.5 observations and a CAMS forecast.

Primary source:
  CPCB real-time resource via India's data.gov.in API.
Forecast source:
  Open-Meteo Air Quality API, based on CAMS atmospheric composition models.
"""

import json
import os
from concurrent.futures import ThreadPoolExecutor
from tempfile import NamedTemporaryFile
from pathlib import Path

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
    records = []
    offset = 0
    page_size = 100
    total = None

    session = requests.Session()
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
            raise RuntimeError(
                f"data.gov.in returned status={payload.get('status')}: "
                f"{payload.get('message', '')}"
            )
        total = int(payload.get("total", total or 0))
        page = payload.get("records", [])
        records.extend(page)
        offset += len(page)
        if offset > 5000:
            raise ValueError("Unexpected pagination")
        if not page or (total and offset >= total) or (not total and len(page) < page_size):
            break

    frame = pd.DataFrame(records)
    if frame.empty:
        raise RuntimeError("No Delhi PM2.5 records were returned by CPCB data.gov.in.")

    frame["timestamp"] = pd.to_datetime(
        frame["last_update"], format="%d-%m-%Y %H:%M:%S", errors="coerce"
    )
    frame["timestamp"] = frame["timestamp"].dt.tz_localize(
        "Asia/Kolkata", ambiguous="NaT", nonexistent="shift_forward"
    )
    for column in ("pollutant_min", "pollutant_max", "pollutant_avg",
                   "latitude", "longitude"):
        frame[column] = pd.to_numeric(frame[column], errors="coerce")

    frame = frame.rename(columns={
        "pollutant_min": "pm25_min",
        "pollutant_max": "pm25_max",
        "pollutant_avg": "pm25_avg",
    })
    # A midpoint of two extrema is not a measured average.
    frame["pm25"] = frame["pm25_avg"].where(frame["pm25_avg"].between(0, 10000))
    frame["source"] = "CPCB via data.gov.in"
    frame["unit"] = "µg/m³"
    frame = frame.dropna(subset=["station", "timestamp", "pm25"])
    frame = frame[
        [
            "timestamp", "station", "state", "city", "latitude", "longitude",
            "pm25", "pm25_min", "pm25_max", "pm25_avg", "pollutant_id",
            "source", "unit",
        ]
    ].sort_values(["timestamp", "station"], ascending=[False, True])
    frame = frame.drop_duplicates(
        subset=["station", "timestamp"], keep="first"
    )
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
    hourly = payload.get("hourly", {})
    frame = pd.DataFrame({
        "timestamp": pd.to_datetime(hourly.get("time", []), errors="coerce"),
        "pm25_forecast": pd.to_numeric(hourly.get("pm2_5", []), errors="coerce"),
        "us_aqi": pd.to_numeric(hourly.get("us_aqi"), errors="coerce"),
        "pm10_forecast": pd.to_numeric(hourly.get("pm10", []), errors="coerce"),
    }).dropna(subset=["timestamp"])
    if frame.empty or not frame.pm25_forecast.ge(0).any():
        raise ValueError("No usable forecast hours")
    current = payload.get("current", {})
    return frame, current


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
