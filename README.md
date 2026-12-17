# Airsight AQI Prediction

[Open the dashboard](https://airsight-aqi-prediction.vercel.app/) · [Delhi stations](https://airsight-aqi-prediction.vercel.app/#stations) · [Hourly forecast](https://airsight-aqi-prediction.vercel.app/#forecast) · [World map](https://airsight-aqi-prediction.vercel.app/#map) · [Data sources](https://airsight-aqi-prediction.vercel.app/#sources)

Track Delhi’s reported India AQI over the last 24 hours, compare stations, and explore hourly US AQI, PM2.5 and PM10 forecasts for 40 cities. Select a chart point or use the arrow keys to see the reading and local time. Download hourly forecasts, station lists and station histories as CSV.

Airsight grew from a college Streamlit project into a production web dashboard on Vercel. The browser app uses JavaScript modules, local map geometry and two serverless endpoints. The original Python research pipeline and Streamlit interface are preserved below for reproducible offline experiments. The web forecast uses CAMS, independently of the experimental models.

## How the dashboard works

| View | Data and limitations |
| --- | --- |
| [Delhi observations](https://aqi.delhi.gov.in/live) | The Delhi government reports the city and station India AQI. We combine the latest report with its hourly archive for the preceding 24 hours. The city value comes from the publisher. |
| [IITM AIRWISE](https://ews.tropmet.res.in/) | A backup for a missing or delayed report. It has no matching station IDs for joining individual histories. We leave missing hours empty. Reports over 3 hours old are flagged, and reports over 24 hours old are rejected. |
| [Hourly forecast](https://open-meteo.com/en/docs/air-quality-api) | [CAMS](https://atmosphere.copernicus.eu/) via Open-Meteo, up to five calendar days including today. The chart begins at the current local model hour. Coverage depends on the pollutant and forecast run. |
| World map and ranking | Current model estimates for the tracked city coordinates. Unavailable values are excluded from the ranking. The map uses [Natural Earth](https://www.naturalearthdata.com/) boundaries from [world-atlas](https://github.com/topojson/world-atlas). |

India AQI and US AQI use different thresholds. Local monitors and regional model estimates can disagree. A lower forecast hour can still have unhealthy air. Follow local public health advisories.

**Refresh** requests a new check of the active data sources, bypassing the normal Vercel response cache. The dashboard also checks every ten minutes while visible and at model-hour changes. It distinguishes a successful check with unchanged readings from an outage. The source time is displayed alongside each reading. If a provider fails, the browser keeps usable data locally for up to 12 hours for forecasts and 24 hours for observations. Real zeros are retained, internal gaps remain unconnected and trailing missing hours are trimmed. Delhi reports and archives are public feeds whose availability and formats can change.

## Run the production app locally

Use Node.js 22 or later. Run `npx vercel dev` from the repository root to serve the dashboard and API handlers. No station API key is needed for this version. The live dashboard is deployed from `main`.

```sh
node --test tests/production.test.mjs
python -m pip install playwright
python -m playwright install chromium
python tests/vercel_smoke.py
```

The browser check serves local fixtures and tests Refresh, data gaps, outages, search, navigation, CSV downloads, keyboard controls, and mobile layouts without calling upstream services.

## Original Streamlit research app

The rest of this guide applies to the Python project. It uses OpenAQ observations, chronological evaluation, persistence and Ridge baselines, Random Forest, optional SVR/XGBoost and SHAP.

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

## Research boundaries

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
