"""Offline Streamlit integration checks. The browser renders the JS separately."""
import hashlib
import json
from datetime import date
from pathlib import Path
from threading import Event
from unittest.mock import Mock

import pandas as pd
import pytest
import streamlit as st
from streamlit.testing.v1 import AppTest

from src import download_live_air_quality as feed


APP = Path(__file__).resolve().parents[1] / "app" / "ui.py"


@pytest.fixture
def now():
    return pd.Timestamp.now(tz="Asia/Kolkata")


@pytest.fixture
def app(tmp_path, now, monkeypatch):
    st.cache_resource.clear()
    monkeypatch.setattr(feed, "PROCESSED", tmp_path)
    monkeypatch.setattr(feed, "refresh", Mock(return_value=[]))
    (tmp_path / "live_status.json").write_text(json.dumps({"attempted_at": now.isoformat()}))
    yield AppTest.from_file(str(APP), default_timeout=10)
    st.cache_resource.clear()


def payload(app):
    assert not app.exception
    return json.loads(app.get("bidi_component")[0].proto.json)


def test_empty_snapshot_still_renders_all_views(app):
    data = payload(app.run())
    assert data["rows"] == [] and data["stations"] == 0
    for page in ("Stations", "Research"):
        app.session_state.page = page
        assert payload(app.run())["page"] == page
        assert app.info
    feed.refresh.assert_not_called()


def test_forecast_normalizes_mixed_ist_utc_and_legacy_data(app, tmp_path, now):
    hour = now.floor("h")
    times = [
        hour - pd.Timedelta(hours=2),
        hour + pd.Timedelta(hours=1),
        hour + pd.Timedelta(hours=2),
        hour + pd.Timedelta(hours=122),
    ]
    pd.DataFrame({
        "timestamp": [
            times[0].isoformat(), times[1].tz_localize(None).isoformat(),
            times[2].tz_convert("UTC").isoformat(), times[3].isoformat(),
        ],
        "pm25_forecast": [88, 0, 12.3, 50],
        "pm10_forecast": [98, 1, 24, 60],
    }).to_csv(tmp_path / "open_meteo_air_quality_forecast.csv", index=False)
    rows = payload(app.run())["rows"]
    assert [r["pm25_forecast"] for r in rows] == [0, 12.3]
    assert [r["timestamp"][:13] for r in rows] == [t.strftime("%Y-%m-%dT%H") for t in times[1:3]]
    assert all(r["us_aqi"] is None for r in rows)


def test_station_summary_excludes_old_future_and_duplicate_readings(app, tmp_path, now):
    pd.DataFrame({
        "station": ["North", "North", "South", "Future", "Missing"],
        "timestamp": [
            now - pd.Timedelta(hours=1), now.tz_convert("UTC") - pd.Timedelta(minutes=5),
            now.tz_localize(None) - pd.Timedelta(hours=5), now + pd.Timedelta(hours=1), now,
        ],
        "pm25": [99, 0, 250, 600, 60],
        "pm25_avg": [99, 0, 250, 600, None],
    }).to_csv(tmp_path / "live_cpcb_pm25.csv", index=False)
    app.session_state.page = "Stations"
    assert payload(app.run())["stations"] == 1
    assert [m.value for m in app.metric[:3]] == ["1", "0.0", "0.0"]
    assert set(app.multiselect[0].options) == {"North", "South"}
    app.multiselect[0].select("South").run()
    assert not app.exception
    assert [m.value for m in app.metric[:3]] == ["0", "—", "—"]


def test_malformed_status_does_not_break_hero(app, tmp_path, now):
    (tmp_path / "live_status.json").write_text(json.dumps({
        "attempted_at": now.isoformat(), "forecast_at": "invalid", "failed": None,
    }))
    data = payload(app.run())
    assert isinstance(data["failed"], list)
    assert not data["fresh"] and data["fetched"] is None


def test_research_handles_mixed_metric_types(app, tmp_path):
    (tmp_path / "results.json").write_text(json.dumps({
        "Bad": {"MAE": "n/a"},
        "Ridge": {"MAE": 12.2, "RMSE": 13, "R2": 0.8},
        "Baseline": {"MAE": 20, "RMSE": 24, "R2": 0.2},
    }))
    app.session_state.page = "Research"
    app.run()
    assert not app.exception
    assert list(app.dataframe[0].value["Model"]) == ["Ridge", "Baseline"]
    assert app.warning


def test_refresh_single_flight_across_reruns(app, tmp_path):
    (tmp_path / "live_status.json").unlink()
    started, release = Event(), Event()

    def slow_refresh():
        started.set()
        release.wait(10)
        return []

    feed.refresh.side_effect = slow_refresh
    try:
        assert payload(app.run())["busy"]
        assert started.wait(2)
        assert payload(app.run())["busy"]
        feed.refresh.assert_called_once()
    finally:
        release.set()


def test_verified_scores_require_matching_result_bytes(app, tmp_path):
    result_path = tmp_path / "results.json"
    results = {
        "Baseline (Persistence)": {"MAE": 20, "RMSE": 25, "R2": -0.1},
        "Ridge": {"MAE": 15, "RMSE": 18, "R2": 0.5},
    }
    result_path.write_text(json.dumps(results))
    (tmp_path / "evaluation_meta.json").write_text(json.dumps({
        "protocol": "time-safe-v1",
        "results_sha256": hashlib.sha256(result_path.read_bytes()).hexdigest(),
        "train_rows": 100,
        "test_rows": 20,
    }))
    app.session_state.page = "Research"
    app.run()
    assert not app.exception and not app.warning
    scores = app.dataframe[0].value.set_index("Model")
    assert scores.loc["Ridge", "MAE reduction (%)"] == 25
    assert scores.loc["Baseline (Persistence)", "R2"] == -0.1
    results["Ridge"]["MAE"] = 30
    result_path.write_text(json.dumps(results))
    app.run()
    assert not app.exception and app.warning


def test_archive_filters_preserve_ist_dates_and_valid_aqi(app, tmp_path):
    (tmp_path / "aqi_summary.csv").write_text(
        "state,area,date,aqi\n"
        "Delhi,East,2026-01-01,51\n"
        "Delhi,East,2026-01-02T00:00:00+05:30,70\n"
        "Delhi,East,2026-01-03,501\n"
        "Delhi,West,2026-01-02,94\n"
        "Haryana,Gurugram,2026-01-03,105\n"
    )
    app.session_state.page = "Research"
    app.run()
    assert not app.exception
    app.selectbox[0].select("Delhi").run()
    assert "Gurugram" not in app.selectbox[1].options
    app.selectbox[1].select("East").run()
    assert len(app.dataframe[-1].value) == 2
    last = date(2026, 1, 2)
    app.date_input[0].set_value((last, last)).run()
    assert not app.exception
    assert list(app.dataframe[-1].value["aqi"]) == [70]
