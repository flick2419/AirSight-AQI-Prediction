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
