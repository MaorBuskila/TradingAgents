"""Run python stage4a/browser.py PRIVATE.html with Playwright and Chromium installed."""
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright


def verify(browser, path, width):
    page = browser.new_page(viewport={"width": width, "height": 840})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(path.resolve().as_uri())
    model = json.loads(page.locator("#model").text_content())
    reports = {r["symbol"]: r for r in model["reports"]}
    technical = next(r["symbol"] for r in model["ranked"] if r["symbol"] not in reports)
    assert page.locator("#stocks button").count() == 50
    assert page.locator("#leaders button").count() == len(reports) == 5
    page.check("#only")
    assert page.locator("#stocks button").count() == 5
    for symbol, record in reports.items():
        page.locator(f'#leaders button[data-symbol="{symbol}"]').click()
        assert page.locator("#title").text_content() == symbol
        assert page.locator("#summary").text_content() == record["summary"]
        assert page.locator("#sources a").count() == len(record["sources"])
        assert page.locator("#evidence li").count() == len(record["report"]["evidence"])
        assert page.locator("#trace li").count() == len(record["report"]["trace"])
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.uncheck("#only")
    page.fill("#search", technical.lower())
    page.locator(f'#stocks button[data-symbol="{technical}"]').click()
    assert page.locator("#report").is_hidden()
    assert page.locator("#title").text_content() == technical
    assert not page.locator("#summary").text_content()
    page.fill("#search", "NO_SUCH_SYMBOL")
    assert page.locator("#stocks button").count() == 0
    page.reload()
    assert page.locator("#title").text_content() == technical
    assert not errors, errors
    print(width, "OK")
    page.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for width in (360, 1280):
            verify(browser, Path(sys.argv[1]), width)
        browser.close()
