import json

import pandas as pd
import pytest

from src import download_live_air_quality as feed


@pytest.fixture
def data(tmp_path, monkeypatch):
    monkeypatch.setattr(feed, "PROCESSED", tmp_path)
    return tmp_path


def offline():
    raise ConnectionError("sensitive query string")


def test_station_outage_preserves_last_good_and_updates_forecast(data, monkeypatch, capsys):
    stations = data / "live_cpcb_pm25.csv"
    stations.write_text("previous")
    monkeypatch.setattr(feed, "fetch_live_cpcb", offline)
    hours = pd.DataFrame({"timestamp": ["2026-01-01 10:00"], "us_aqi": [85]})
    monkeypatch.setattr(feed, "fetch_open_meteo_forecast", lambda: (hours, {}))
    assert feed.refresh() == ["stations"]
    assert stations.read_text() == "previous"
    assert "85" in (data / "open_meteo_air_quality_forecast.csv").read_text()
    assert "sensitive" not in capsys.readouterr().out


def test_forecast_outage_does_not_redate_cache(data, monkeypatch):
    status = data / "live_status.json"
    status.write_text('{"forecast_at":"old"}')
    frame = pd.DataFrame({"timestamp": [pd.Timestamp("2026-01-01")],
                          "station": ["A"], "pm25": [0]})
    monkeypatch.setattr(feed, "fetch_live_cpcb", lambda: frame)
    monkeypatch.setattr(feed, "fetch_open_meteo_forecast", offline)
    assert feed.refresh() == ["forecast"]
    meta = json.loads(status.read_text())
    assert meta["forecast_at"] == "old"
    assert meta["stations"] == 1
    assert meta["live_mean_pm25"] == 0


def test_first_run_offline(data, monkeypatch):
    monkeypatch.setattr(feed, "fetch_live_cpcb", offline)
    monkeypatch.setattr(feed, "fetch_open_meteo_forecast", offline)
    assert set(feed.refresh()) == {"stations", "forecast"}
    assert not list(data.glob("*.csv"))


def test_empty_forecast_rejected(monkeypatch):
    class Empty:
        def raise_for_status(self):
            pass

        def json(self):
            return {"hourly": {}}

    monkeypatch.setattr(feed.requests, "get", lambda *a, **kw: Empty())
    with pytest.raises(ValueError):
        feed.fetch_open_meteo_forecast()


def test_missing_station_average_is_not_interpolated(monkeypatch):
    class Response:
        def raise_for_status(self):
            pass

        def json(self):
            row = dict(city="Delhi", state="Delhi", last_update="12-01-2026 10:30:00",
                       latitude=28.6, longitude=77.2, pollutant_id="PM2.5",
                       pollutant_min=0, pollutant_max=50)
            return {"status": "ok", "total": 2, "records": [
                dict(row, station="A", pollutant_avg="NA"),
                dict(row, station="B", pollutant_avg=0)]}

    monkeypatch.setattr(feed.requests.Session, "get", lambda *a, **kw: Response())
    assert feed.fetch_live_cpcb().station.tolist() == ["B"]


def test_rechecks_source_filters_and_keeps_latest_per_station():
    base = dict(station=" Anand Vihar ", state="Delhi", city="Delhi", pollutant_id="PM2.5",
                last_update="12-01-2024 10:00:00", pollutant_avg=30)
    frame = feed._station_frame([
        base,
        dict(base, station="Anand Vihar", last_update="12-01-2024 11:00:00", pollutant_avg=42),
        dict(base, station="Other", city="Mumbai"),
        dict(base, station="Other", pollutant_id="PM10"),
        dict(base, station=" "),
        dict(base, station="Future", last_update="12-01-2099 11:00:00"),
        dict(base, station="Invalid", pollutant_avg="inf"),
    ])
    assert frame.station.tolist() == ["Anand Vihar"]
    assert frame.pm25.tolist() == [42]
    assert frame.unit.isna().all()
    assert frame.latitude.isna().all()
    assert str(frame.timestamp.dt.tz) == "Asia/Kolkata"


def test_incomplete_cpcb_page_is_rejected(monkeypatch):
    class Response:
        def raise_for_status(self):
            pass

        def json(self):
            return {"status": "ok", "total": 2, "records": []}

    monkeypatch.setattr(feed.requests.Session, "get", lambda *a, **kw: Response())
    with pytest.raises(ValueError, match="Incomplete"):
        feed.fetch_live_cpcb()


def forecast_payload():
    start = pd.Timestamp.now(tz="Asia/Kolkata").floor("h") + pd.Timedelta(hours=1)
    hours = pd.date_range(start=start, periods=2, freq="h").strftime("%Y-%m-%dT%H:%M")
    return {"hourly": {"time": list(hours), "pm2_5": [-1, 0], "pm10": [100, "inf"],
                       "us_aqi": [125, 120]}, "utc_offset_seconds": 19800}


def test_forecast_preserves_zero_and_masks_invalid_metrics():
    frame = feed._forecast_frame(forecast_payload())
    assert frame.pm25_forecast.isna().tolist() == [True, False]
    assert frame.pm25_forecast.iloc[1] == 0
    assert frame.pm10_forecast.isna().tolist() == [False, True]
    assert frame.us_aqi.tolist() == [125, 120]


@pytest.mark.parametrize("issue", ["expired", "duplicate", "truncated", "timezone", "invalid"])
def test_unusable_feed_does_not_replace_last_forecast(data, monkeypatch, issue):
    payload = forecast_payload()
    hourly = payload["hourly"]
    if issue == "expired":
        hourly["time"] = ["2020-01-01T00:00", "2020-01-01T01:00"]
    elif issue == "duplicate":
        hourly["time"][1] = hourly["time"][0]
    elif issue == "truncated":
        hourly["us_aqi"].pop()
    elif issue == "timezone":
        payload["utc_offset_seconds"] = 0
    else:
        for field in ("pm2_5", "pm10", "us_aqi"):
            hourly[field] = [None, -1]

    class Response:
        def raise_for_status(self):
            pass

        def json(self):
            return payload

    cached = data / "open_meteo_air_quality_forecast.csv"
    cached.write_text("previous")
    monkeypatch.setattr(feed.requests, "get", lambda *a, **kw: Response())
    monkeypatch.setattr(feed, "fetch_live_cpcb", offline)
    assert "forecast" in feed.refresh()
    assert cached.read_text() == "previous"
