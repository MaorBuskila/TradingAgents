"""Run with python stage2/ui/test.py path/to/report.html and Playwright Chromium."""
from pathlib import Path
import sys
from playwright.sync_api import sync_playwright

expected = ['NVDA', 'MSFT', 'SOFI', 'TSLA', 'XOM']
with sync_playwright() as p:
    browser = p.chromium.launch()
    for width in (360, 1280):
        page = browser.new_page(viewport={'width': width, 'height': 800})
        page.set_default_timeout(3000)
        page.goto(Path(sys.argv[1]).resolve().as_uri())
        assert page.locator('html').get_attribute('dir') == 'rtl'
        for ticker in expected + expected[:1]:
            page.locator(f'.stock:visible a[href="#stock-{ticker}"]').press('Enter')
            active = page.locator('.stock:visible')
            assert active.count() == 1 and active.get_attribute('id') == f'stock-{ticker}'
            assert active.locator('h1').inner_text() == ticker
            assert active.locator('a[aria-current]').inner_text() == ticker
            assert active.locator('.facts li').count() > 0
            assert active.locator('article').inner_text().strip()
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        page.go_back()
        assert page.locator('.stock:visible h1').inner_text() == expected[-1]
        print(f'{width}px: ticker selection, RTL, evidence and history passed')
        page.close()
    browser.close()
