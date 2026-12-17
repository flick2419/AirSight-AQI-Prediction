"""End-to-end regression check of the production dashboard using offline fixtures."""
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from urllib.parse import urlparse, parse_qs
import json
import os
import time
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


class Static(SimpleHTTPRequestHandler):
    def __init__(self, *args):
        super().__init__(*args, directory=str(ROOT))

    def log_message(self, *_):
        pass


def smoke():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Static)
    Thread(target=server.serve_forever, daemon=True).start()
    now = int(time.time())
    at = now - (now + 19800) % 3600
    samples = [100 + i % 25 for i in range(120)]
    samples[7] = None
    samples[-5:] = [None] * 5
    forecast = {"hourly": {"time": [at + 3600*(i-2) for i in range(120)],
                           "pm2_5": samples, "pm10": samples, "us_aqi": samples}}
    report = {"source": "Delhi government", "aqi": 179, "timestamp": at*1000,
              "history": list(range(155, 180)), "stations": [
                  {"station": "Nehru Nagar", "id": "A", "aqi": 187,
                   "district": "South East Delhi", "pollutant": "PM2.5",
                   "timestamp": at*1000, "history": list(range(163, 188))}]}
    errors, calls = [], []
    fail = False

    def handle(route):
        url = urlparse(route.request.url)
        if url.hostname != "127.0.0.1":
            return route.abort()
        if not url.path.startswith("/api/"):
            return route.continue_()
        calls.append(route.request.url)
        if fail:
            return route.fulfill(status=503, json={})
        key = parse_qs(url.query).get("city", ["stations"])[0]
        if key == "world":
            return route.fulfill(json=world)
        return route.fulfill(json=report if key == "stations" else forecast)

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM") or None)
            page = browser.new_page(viewport={"width": 1440, "height": 1024}, timezone_id="America/New_York")
            page.set_default_timeout(5000)
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.route("**/*", handle)
            page.goto("http://127.0.0.1:%d/" % server.server_port)
            page.wait_for_selector("#status.success")
            page.wait_for_selector("#history input")
            world = page.evaluate("""async () => (await import('/air-data.mjs')).cities.map(c=>({
              latitude:c.lat,longitude:c.lon,current:{time:Math.floor(Date.now()/1000),us_aqi:50+Number(c.id)}
            }))""")
            initial = page.locator("#observed + .reading b").inner_text()
            assert initial == "179"
            assert page.locator(".model .reading b").inner_text() == "102"
            assert "23 of 24" in page.locator(".afc-coverage").inner_text()
            page.locator("#history input").press("ArrowLeft")
            assert "178" in page.locator("#readout").inner_text()
            report["aqi"] = 180
            report["history"][-1] = 180
            page.click("#refresh")
            page.wait_for_selector("#status.success")
            assert "Data updated" in page.inner_text("#status")
            assert page.locator("#observed + .reading b").inner_text() == "180"
            assert all("refresh=1" in call for call in calls[-2:])
            initial = "180"
            page.click("#refresh")
            page.wait_for_selector("#status.success")
            assert "No new readings" in page.inner_text("#status")
            page.click("[data-metric=pm25]")
            page.click("[data-horizon='120']")
            assert "112 of 120" in page.inner_text(".afc-coverage")
            assert page.get_attribute(".afc-plot input", "max") == "112"
            page.locator(".afc-plot input").press("End")
            assert page.inner_text(".afc-readout strong") not in ("0", "0.0", "No data")
            with page.expect_download() as dl:
                page.click("[data-export=forecast]")
            assert "PM2.5" in dl.value.path().read_text()
            fail = True
            page.click("#refresh")
            page.wait_for_selector("#status.warning")
            assert page.locator("#observed + .reading b").inner_text() == initial
            assert page.is_enabled("#refresh")
            fail = False
            page.click("a[href='#stations']")
            page.wait_for_selector("#status.success")
            page.fill("#filter", "Nehru")
            page.locator(".station-scroll button").first.click()
            assert "Nehru" in page.inner_text("#observed")
            page.click("a[href='#map']")
            page.wait_for_selector(".wm-pin")
            page.click("a[href='#ranking']")
            page.wait_for_selector("#rank")
            page.select_option("#rank", "low")
            assert page.locator(".rank").count() == 40
            page.fill("#query", "London")
            page.click("#suggest button")
            page.wait_for_selector("#status.success")
            assert "London" in page.inner_text("#title")
            page.click("#theme")
            for width in (320, 390, 768, 1024, 1280):
                page.set_viewport_size({"width": width, "height": 840})
                for target in ["overview", "forecast", "stations", "health", "guide", "sources", "ranking", "map"]:
                    if width <= 900:
                        page.click("#openNav")
                    page.click("#nav [href='#%s']" % target)
                    page.wait_for_selector("#status.success")
                    if target == "map":
                        page.wait_for_selector(".wm-pin")
                    assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth"), (width, target)
            assert not errors, errors
            browser.close()
            print("PASS: refresh, outage, city search, hourly gaps, CSV, map, stations and layout")
    finally:
        server.shutdown()


if __name__ == "__main__":
    smoke()
