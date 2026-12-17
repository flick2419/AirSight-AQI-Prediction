# AirSight Delhi | Air quality forecasting

A personal machine-learning project for station-level PM2.5 forecasting in Delhi.
The project uses real OpenAQ observations, chronological evaluation, persistence
and Ridge baselines, Random Forest, optional SVR/XGBoost, SHAP, and Streamlit.

## Explore the dashboard

For the dashboard alone, install pandas, requests and Streamlit 1.67.0 in a fresh Python 3.12 environment. Use the full setup below for model training.

```sh
python -m pip install "pandas>=2.2" requests streamlit==1.67.0
python -m streamlit run app/ui.py
```

- **Overview** shows central Delhi at 28.6139° N, 77.2090° E. Switch between modelled US AQI, PM2.5 and PM10. Use the arrow keys on the chart or move the pointer to inspect hourly values. Download the remaining hours as CSV.
- **Stations** compares CPCB-reported PM2.5 averages. Search for one or more stations, check timestamps and export your selection. Readings over three hours old are marked stale and excluded from the recent summary.
- **Research** compares available historical test scores, reports MAE reduction against persistence, checks the Ridge SHAP plot against the run metadata and filters the optional daily AQI archive by location and date. Scores and filtered records are downloadable.

All times use India Standard Time. The [CAMS forecast via Open-Meteo](https://open-meteo.com/en/docs/air-quality-api) covers five calendar days including today. The first day starts at the current hour, so its range excludes earlier hours. Missing values are skipped. The lowest forecast is a relative minimum, not a health recommendation. US AQI uses a different scale from India's national AQI.

The station feed may omit units. Station averages stay separate from the central Delhi model. Each forecast range shows available hours. Gaps on the chart represent missing observations in the forecast file.

A first visit starts a background refresh when the previous attempt is over an hour old. Manual refreshes share a 30-second cooldown per server process. CPCB and CAMS update independently. A failed request preserves that source's last snapshot. Forecast downloads older than 12 hours are marked stale. These freshness thresholds are app conventions. The command-line updater returns a nonzero exit status on partial or total failure.

## Project boundaries

- This is an academic decision-support prototype, not an official CPCB forecast.
- The PM2.5 model is separate from the city/state AQI summary dataset.
- Metrics should be reproduced only from real, validated data.
- Do not commit API keys or credentials.

## Setup

```powershell
python -m venv venv
.\venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

## Run the pipeline

Set an OpenAQ API key in the current PowerShell session:

```powershell
$env:OPENAQ_API_KEY = "YOUR_KEY"
```

Download PM2.5 observations:

```powershell
.\venv\Scripts\python.exe .\src\download_openaq.py
```

Clean, engineer features, split chronologically, and evaluate:

```powershell
.\venv\Scripts\python.exe .\src\cleaning.py
.\venv\Scripts\python.exe .\src\features.py
.\venv\Scripts\python.exe .\src\split_validate.py
.\venv\Scripts\python.exe .\src\models.py
```

### Upgrading an existing evaluation

Rerun all four commands above in order on the original station observations. Old scores may include interpolated targets or data from a later time window. The Research tab flags results without matching evaluation metadata. The dashboard uses the independent CAMS forecast while local training runs.

- Calendar features use Delhi time. Station-specific lags, 3-hour and 24-hour historical means, and the 24-hour target use elapsed time. Rows without an observed target are excluded. Missing input features use training medians.
- The final year of issue times forms the test set. The preceding six months form the validation window. Each earlier window excludes labels at or beyond its next cutoff. Supply enough station history for all three periods. The current evaluation uses fixed model settings and a single chronological test period.
- The pipeline stores SHA-256 hashes beside generated CSV files and writes evaluation_meta.json for the test dates, row counts, scores and optional plot. These checks link outputs to a pipeline run. They cannot establish the accuracy of the raw sensors or guarantee future performance.

## Refresh live Delhi data

The application uses two public sources:

- CPCB real-time PM2.5 readings through data.gov.in
- CAMS hourly US AQI and PM2.5/PM10 forecasts through Open-Meteo

Refresh the saved live snapshots:

```powershell
.\venv\Scripts\python.exe .\src\download_live_air_quality.py
```

The script prefers `DATAGOV_API_KEY` when set. It has a public documented
demo-key fallback with low-volume limits:

```powershell
$env:DATAGOV_API_KEY = "YOUR_DEDICATED_DATA_GOV_IN_KEY"
```

The live downloader keeps the last successful snapshot if a source is temporarily
unavailable. Never interpret stale data as fresh: the station table displays individual timestamps and freshness.

Launch the dashboard:

```powershell
.\venv\Scripts\python.exe -m streamlit run .\app\ui.py
```

## Optional AQI summary

If `aqi.csv` is a city/state daily AQI summary rather than station PM2.5 data:

```powershell
.\venv\Scripts\python.exe .\src\import_aqi_summary.py "C:\path\to\aqi.csv"
```

The AQI summary is separate from the PM2.5 model and is loaded by the dashboard
through `data/processed/aqi_summary.csv`. Use YYYY-MM-DD or DD-MM-YYYY dates. An import without usable rows preserves the previous archive.

## Tests

```powershell
.\venv\Scripts\python.exe -m pytest -q
```


For an optional browser check, install Playwright and Chromium in the same environment. This check starts a temporary local Streamlit server with fixture data, exercises keyboard controls, missing hours, layout widths, navigation and CSV export, then removes the temporary files.

```sh
python -m pip install playwright
python -m playwright install chromium
python tests/browser_smoke.py
```


## Vercel production app

The browser dashboard is deployed from `index.html`, `app.js`, `styles.css`, and the serverless `api/stations.js` endpoint. The legacy Streamlit UI remains available for research and local development. Vercel uses the browser app for the production surface.


## Product evolution

AirSight started as a college-level Streamlit and machine-learning prototype. The production surface now runs on Vercel as a browser-native product with a Syllabus Quest-inspired navigation system, responsive cards, a live map surface, city ranking, hourly planning, station context, health guidance, a Delhi city guide, source transparency and server-side CPCB access. The research pipeline remains in Python so its training and evaluation work stays reproducible. This separation gives the project a deployable product layer while preserving its academic experiment layer.

The reference product patterns that influenced the redesign were the hourly planning workflow, model-versus-station explanation, map layers, city guides, rankings, health education and explicit data-source boundaries. AirSight uses its own visual system and Delhi-specific content.
