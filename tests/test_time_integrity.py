"""Small deterministic fixtures for the 24-hour forecasting protocol."""
import json
import sys

import pandas as pd
import pytest

from src import cleaning, features, models, split_validate, time_integrity


def test_invalid_values_remain_missing(tmp_path):
    path = tmp_path / "station.csv"
    pd.DataFrame({
        "timestamp": pd.date_range("2025-01-01", periods=6, freq="h"),
        "pm25": [0, -1, 5000, 30, None, 150],
    }).to_csv(path, index=False)
    series = cleaning.clean_station_data(path).pm25
    assert series.isna().tolist() == [False, True, True, False, True, False]


def test_elapsed_time_not_row_count_and_local_weekend(tmp_path, monkeypatch):
    monkeypatch.setattr(features, "PROCESSED_DIR", tmp_path)
    now = pd.Timestamp("2025-02-01 00:15", tz="Asia/Kolkata")
    hours = [-30, -4, -3, -0.5, 0, 24]
    pd.DataFrame({
        "timestamp": [now + pd.Timedelta(hours=h) for h in hours] + [now, now + pd.Timedelta(days=1)],
        "station": ["A"] * 6 + ["B"] * 2,
        "pm25": [90, 6, 10, 20, 100, 101, 7, 8],
    }).to_csv(tmp_path / "clean_air_quality.csv", index=False)
    features.build_features()
    rows = pd.read_csv(tmp_path / "model_ready_data.csv").set_index("station")
    a = rows.loc["A"]
    assert a.pm25_next_day == 101
    assert pd.isna(a.pm25_lag1)
    assert a.pm25_rolling_3h == 15 and a.pm25_rolling_24h == 12
    assert (a.hour, a.month, a.dayofweek, a.is_weekend) == (0, 2, 5, 1)
    assert pd.isna(rows.loc["B", "pm25_rolling_24h"])
    assert not time_integrity.current(tmp_path / "model_ready_data.csv")


def test_evaluation_never_imputes_truth():
    rows = pd.DataFrame({"pm25": [0, 12, None, 30], "pm25_next_day": [10, None, 5, -3]})
    assert models.observed_rows(rows).index.tolist() == [0]
    with pytest.raises(ValueError):
        models.observed_rows(rows.iloc[1:])


def test_pipeline_purges_boundary_and_tracks_results(tmp_path, monkeypatch):
    for module in (cleaning, features, split_validate, models):
        monkeypatch.setattr(module, "PROCESSED_DIR", tmp_path)
    monkeypatch.setattr(cleaning, "RAW_DIR", tmp_path)
    times = pd.to_datetime([
        "2023-01-01", "2023-01-02", "2023-01-03",
        "2023-06-30", "2023-07-01", "2023-07-02",
        "2023-12-31", "2024-01-01", "2024-01-02",
        "2025-01-01", "2025-01-02",
    ], utc=True)
    pd.DataFrame({
        "timestamp": times, "station": "A", "pm25": range(len(times)),
    }).to_csv(tmp_path / "air_quality_a.csv", index=False)
    cleaning.run_cleaning_pipeline()
    features.build_features()
    split_validate.perform_chronological_split()
    for split, count in [("train", 2), ("val", 1), ("test", 2)]:
        path = tmp_path / f"{split}.csv"
        assert len(pd.read_csv(path)) == count
        assert time_integrity.current(path)
    monkeypatch.setitem(sys.modules, "shap", None)
    monkeypatch.setattr(models, "EXTERNAL_DIR", tmp_path)
    (tmp_path / "shap_summary.png").write_bytes(b"stale")
    monkeypatch.setattr(models, "XGBRegressor", None)
    models.run_models()
    meta = json.loads((tmp_path / "evaluation_meta.json").read_text())
    assert meta["protocol"] == "time-safe-v1"
    assert "shap_sha256" not in meta
    assert meta["results_sha256"] == time_integrity.digest(tmp_path / "results.json")
    assert meta["train_rows"] == meta["test_rows"] == 2
    assert meta["test_start"] == "2024-01-01T00:00:00+00:00"
    assert meta["test_end"] == "2025-01-01T00:00:00+00:00"
    (tmp_path / "test.csv").write_text("changed")
    assert not time_integrity.current(tmp_path / "test.csv")
