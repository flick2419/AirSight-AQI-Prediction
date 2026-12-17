import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.import_aqi_summary import import_aqi_summary


def test_import_aqi_summary(tmp_path, monkeypatch):
    source = tmp_path / "aqi.csv"
    pd.DataFrame({
        "date": ["30-04-2025", "01-05-2025"],
        "state": ["Delhi", "Delhi"],
        "area": ["Delhi", "Delhi"],
        "number_of_monitoring_stations": [20, 21],
        "prominent_pollutants": ["PM10", "PM2.5"],
        "aqi_value": [180, 190],
        "air_quality_status": ["Moderate", "Moderate"],
    }).to_csv(source, index=False)

    import src.import_aqi_summary as importer
    monkeypatch.setattr(importer, "OUTPUT", tmp_path / "aqi_summary.csv")
    output = importer.import_aqi_summary(source)
    result = pd.read_csv(output)

    assert len(result) == 2
    assert list(result.columns) == [
        "date", "state", "area", "monitoring_stations",
        "pollutant", "aqi", "status",
    ]
    assert result["aqi"].tolist() == [180, 190]


def test_dates_are_not_swapped_and_empty_import_preserves_cache(tmp_path, monkeypatch):
    import pytest
    from src import import_aqi_summary as importer

    source = tmp_path / "mixed.csv"
    monkeypatch.setattr(importer, "OUTPUT", tmp_path / "archive.csv")
    frame = pd.DataFrame({
        "date": ["2025-01-05", "06-01-2025", "2025-01-07T00:00:00+05:30"],
        "state": "Delhi", "area": "Delhi", "number_of_monitoring_stations": 2,
        "prominent_pollutants": "PM2.5", "aqi_value": [100, 101, 102],
        "air_quality_status": "Moderate",
    })
    frame.to_csv(source, index=False)
    path = importer.import_aqi_summary(source)
    assert pd.read_csv(path).date.tolist() == ["2025-01-05", "2025-01-06", "2025-01-07"]
    saved = path.read_bytes()
    frame["aqi_value"] = [-1, float("inf"), 600]
    frame.to_csv(source, index=False)
    with pytest.raises(ValueError):
        importer.import_aqi_summary(source)
    assert path.read_bytes() == saved
