from pathlib import Path

import pandas as pd

if __package__:
    from . import time_integrity
else:  # python src/<script>.py
    import time_integrity

ROOT = Path(__file__).resolve().parents[1]
PROCESSED_DIR = ROOT / "data" / "processed"

def build_features():
    processed_path = PROCESSED_DIR / "clean_air_quality.csv"
    if not processed_path.exists():
        raise FileNotFoundError("Processed data not found. Run cleaning first.")
        
    verified = time_integrity.current(processed_path)
    df = pd.read_csv(processed_path)
    df['timestamp'] = pd.to_datetime(df['timestamp'], utc=True, errors='coerce')
    df = df.dropna(subset=['timestamp', 'station', 'pm25'])
    df['pm25'] = pd.to_numeric(df['pm25'], errors='coerce')
    df = df[df['pm25'].between(0, 1500)]
    df = df.drop_duplicates(subset=['station', 'timestamp'])
    if df.empty:
        raise ValueError("No valid station readings for feature engineering.")
    df = df.sort_values(['station', 'timestamp']).reset_index(drop=True)
    
    # Use elapsed time per station. With irregular sampling a previous row
    # can be minutes or days away, so positional shifts give false lags.
    observed = df.set_index(["station", "timestamp"])["pm25"]

    def at_offset(hours):
        lookup = pd.MultiIndex.from_arrays([
            df["station"], df["timestamp"] + pd.Timedelta(hours=hours)
        ], names=["station", "timestamp"])
        return observed.reindex(lookup).to_numpy()

    df["pm25_next_day"] = at_offset(24)
    df["pm25_lag1"] = at_offset(-1)
    for hours in (3, 24):
        prior = (
            df.set_index("timestamp")
            .groupby("station")["pm25"]
            .rolling(f"{hours}h", closed="left", min_periods=1)
            .mean()
        )
        df[f"pm25_rolling_{hours}h"] = prior.reindex(observed.index).to_numpy()

    # Store instants in UTC but represent local commute and weekday patterns.
    local = df["timestamp"].dt.tz_convert("Asia/Kolkata")
    df["hour"] = local.dt.hour
    df["dayofweek"] = local.dt.day_of_week
    df["month"] = local.dt.month
    df["is_weekend"] = local.dt.day_of_week.isin([5, 6]).astype(int)

    df_model = df.dropna(subset=["pm25_next_day"]).copy()
    if df_model.empty:
        raise ValueError("No station has observed PM2.5 pairs exactly 24 hours apart.")

    output_path = PROCESSED_DIR / "model_ready_data.csv"
    df_model.to_csv(output_path, index=False)
    time_integrity.record(output_path, verified)
    print(f"Feature engineering complete. Saved model-ready data to {output_path}")

if __name__ == "__main__":
    build_features()
