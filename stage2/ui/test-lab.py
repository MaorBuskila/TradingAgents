"""UI acceptance on a local HTML export or the authenticated private Dev URL.

python stage2/ui/test-lab.py URL_OR_FILE
Optionally set LAB_STORAGE_STATE to a local private Playwright storage-state file.
Never commit credentials, browser state, deployment URLs or screenshots.
"""
from os import getenv
from pathlib import Path
from sys import argv
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

target = argv[1]
if not urlsplit(target).scheme:
    target = Path(target).resolve().as_uri()
if urlsplit(target).scheme not in ('https', 'file'):
    raise ValueError('Private HTTPS URL or local HTML required')
expected = ['NVDA', 'MSFT', 'SOFI', 'TSLA', 'XOM']
with sync_playwright() as p:
    browser = p.chromium.launch()
    for width in (360, 1280):
        page = browser.new_page(
            viewport={'width': width, 'height': 800},
            storage_state=getenv('LAB_STORAGE_STATE') if target.startswith('https:') else None
        )
        page.set_default_timeout(4000)
        page.goto(target)
        overview = page.locator('#overview')
        expect(overview).to_be_visible()
        expect(overview.locator('a[href="/"]')).to_have_count(1)
        expect(page.locator('html')).to_have_attribute('dir', 'rtl')
        for ticker in expected:
            overview.get_by_role('link', name=ticker, exact=True).press('Enter')
            expect(overview).to_be_hidden()
            active = page.locator('.stock:visible')
            expect(active).to_have_count(1)
            expect(active).to_have_id(f'stock-{ticker}')
            expect(active.locator('h1')).to_have_text(ticker)
            expect(active.locator('a[aria-current]')).to_have_text(ticker)
            expect(active.locator('article')).to_be_visible()
            assert active.locator('.facts li').count() > 0
            assert active.locator('.facts a[href^="https://"]').count() > 0
            detail = active.locator('details').first
            detail.locator('summary').click()
            expect(detail.locator('p').first).to_be_visible()
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            active.get_by_role('link', name='כל המניות').click()
            expect(overview).to_be_visible()
        page.go_back()
        expect(page.locator('.stock:visible h1')).to_have_text(expected[-1])
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        print(f'{width}px: dashboard, five reports, evidence, tools and back navigation passed')
        page.close()
    browser.close()
