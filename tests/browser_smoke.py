"""Optional standalone check of the real Streamlit app against offline fixtures."""
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
from time import monotonic, sleep
from urllib.request import urlopen

import pandas as pd
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def populate(root):
    for folder in ("app", "src"):
        shutil.copytree(ROOT / folder, root / folder, ignore=shutil.ignore_patterns("__pycache__"))
    data = root / "data" / "processed"
    data.mkdir(parents=True)
    now = pd.Timestamp.now(tz="Asia/Kolkata")
    (data / "live_status.json").write_text(json.dumps({
        "attempted_at": now.isoformat(), "forecast_at": now.isoformat(),
    }))
    hours = now.floor("h").tz_localize(None) + pd.to_timedelta([0, 2, 23, 47], unit="h")
    pd.DataFrame({
        "timestamp": hours, "pm25_forecast": [10.1, 20, 30, 40],
        "pm10_forecast": [15, 35, 50, 70], "us_aqi": [101, 105, 150, 151],
    }).to_csv(data / "open_meteo_air_quality_forecast.csv", index=False)


def check(url):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
        page = browser.new_page(timezone_id="America/New_York")
        errors = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.goto(url)
        page.set_default_timeout(12000)
        slider = page.locator(".chart input")
        slider.wait_for()
        for width in [1440, 1024, 810, 600, 420, 390, 360, 320]:
            page.set_viewport_size({"width": width, "height": 980})
            page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")
            assert page.locator("#app").evaluate("el => el.scrollWidth <= el.clientWidth"), width
        assert "3 of 24" in page.locator(".coverage").inner_text()
        slider.press("ArrowRight")
        assert "No data" in slider.get_attribute("aria-valuetext")
        slider.press("Home")
        for label in ["PM2.5", "48h", "PM10", "5d", "US AQI", "24h"]:
            button = page.get_by_role("button", name=label, exact=True)
            button.click()
            assert button.get_attribute("aria-pressed") == "true"
            if label == "PM2.5":
                assert "10.1" in page.locator(".legend").inner_text()
        with page.expect_download() as event:
            page.get_by_text("Download hourly CSV").click()
        assert len(pd.read_csv(event.value.path())) == 4
        for label, title in [("Stations", "Delhi monitoring stations"),
                             ("Research", "Model comparison"), ("Overview", "Hourly forecast")]:
            page.get_by_role("button", name=label, exact=True).click()
            page.get_by_text(title, exact=True).first.wait_for()
        assert not errors, errors
        browser.close()


def main():
    with TemporaryDirectory() as temp:
        root = Path(temp)
        populate(root)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        url = f"http://127.0.0.1:{port}"
        server = subprocess.Popen([
            sys.executable, "-m", "streamlit", "run", "app/ui.py",
            "--server.address=127.0.0.1", f"--server.port={port}",
            "--server.headless=true", "--browser.gatherUsageStats=false",
        ], cwd=root)
        try:
            end = monotonic() + 20
            while True:
                try:
                    with urlopen(url + "/_stcore/health", timeout=1):
                        break
                except OSError:
                    if server.poll() is not None or monotonic() >= end:
                        raise
                    sleep(.1)
            check(url)
            print("Browser checks passed.")
        finally:
            server.terminate()
            server.wait(timeout=10)


if __name__ == "__main__":
    main()
