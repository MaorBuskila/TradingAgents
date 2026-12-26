"""Offline Chromium acceptance. Inputs are private, no screenshots or symbol logs."""
import datetime
from pathlib import Path
import sys




def check(page, path):
    day = datetime.date.fromisoformat(path.stem).isoformat()
    page.goto(path.as_uri())
    assert day in page.title() and day in page.locator("main > bdi").inner_text()
    assert "נסרקו 50 מניות" in page.locator("main > p").first.inner_text()
    assert "5 דוחות מחקר" in page.locator("main > p").first.inner_text()
    assert page.locator("nav a").count() == page.locator("article").count() == 5
    assert page.evaluate("""() => {
      const cards = [...document.querySelectorAll('nav a')];
      return new Set(cards.map(c=>c.hash)).size === 5 &&
        cards.every(c=>c.hash === '#stock-'+c.querySelector('bdi').textContent);
    }""")
    for i in range(5):
        card = page.locator("nav a").nth(i)
        target = card.get_attribute("href")
        card.click()
        article = page.locator("article:target")
        assert page.url == path.as_uri() + target
        assert article.count() == 1 and article.is_visible()
        assert day == article.locator("h2 small bdi").inner_text()
        assert target == "#stock-" + article.locator("h2 > bdi").inner_text()
        assert article.locator("p").first.inner_text().strip()
        assert article.locator('ul a[href^="https://www.sec.gov/Archives/"]').count() > 0
        assert article.evaluate("""a => {
          const lines = [...a.querySelectorAll('svg polyline')];
          const keys = [...a.querySelectorAll('.key > bdi')];
          return lines.length === 5 && keys.length === 5 &&
            ['#ffffff','#45d477','#ffa63e','#ff5252'].every((color,i) =>
              lines[i+1].getAttribute('stroke')===color &&
              lines[i+1].points.length === 90 &&
              keys[i+1].textContent.startsWith('MA'+[20,50,100,200][i]+' ') &&
              getComputedStyle(keys[i+1]).color === getComputedStyle(lines[i+1]).stroke);
        }""")
        article.locator("summary").click()
        assert article.locator("details[open] ol li").first.is_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        article.locator('a[href="#morning"]').click()
        assert page.url == path.as_uri() + "#morning"
        assert page.evaluate("document.querySelector('h1').getBoundingClientRect().top < innerHeight")


def static_check(path):
    from lxml.html import fromstring
    day = datetime.date.fromisoformat(path.stem).isoformat()
    doc = fromstring(path.read_text(encoding="utf8"))
    assert day in doc.findtext("head/title")
    assert not doc.xpath('//script|//*[@src]|//iframe')
    assert doc.xpath('//meta[@http-equiv="Content-Security-Policy"]/@content')[0].startswith("default-src 'none'")
    cards = doc.xpath("//nav/a")
    articles = doc.xpath("//article")
    assert len(cards) == len(articles) == len(set(a.get("id") for a in articles)) == 5
    for card, article in zip(cards, articles):
        assert card.get("href") == "#" + article.get("id") == "#stock-" + article.findtext("h2/bdi")
        assert article.findtext("h2/small/bdi") == day
        assert article.findtext("p").strip() and article.xpath("details/ol/li")
        assert article.xpath('ul/li/a[starts-with(@href,"https://www.sec.gov/Archives/")]')
        assert article.xpath('a[@href="#morning"]') and doc.xpath('//main[@id="morning"]')
        lines = article.xpath("figure/svg/polyline")
        labels = article.xpath('figure/div[@class="key"]/bdi')
        assert len(lines) == len(labels) == 5
        for i, color in enumerate(["#ffffff","#45d477","#ffa63e","#ff5252"], 1):
            assert lines[i].get("stroke") == color
            assert len(lines[i].get("points").split()) == 90
            assert labels[i].get("style") == "color:" + color
            assert labels[i].text.strip() == "MA" + str([20,50,100,200][i-1])


def run(folder):
    paths = sorted(folder.resolve().glob("????-??-??.html"))
    assert paths, "missing historical briefs"
    if sys.argv[2:] == ["--static"]:
        for path in paths:
            static_check(path)
        print(f"Static only, {len(paths)} briefs, {5*len(paths)} reports. Browser not run.")
        return
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        blocked = []
        for width in (360, 1280):
            context = browser.new_context(viewport={"width": width, "height": 800},
                                          offline=True, service_workers="block")
            def block(route):
                blocked.append(True)
                route.abort()
            context.route("http://**/*", block)
            context.route("https://**/*", block)
            page = context.new_page()
            page.set_default_timeout(3000)
            page.on("pageerror", lambda _: blocked.append(True))
            for path in paths:
                check(page, path)
            context.close()
        browser.close()
        assert not blocked, "unexpected resource or script error"
    print(f"{len(paths)} briefs, {2*len(paths)} viewports, {10*len(paths)} report round trips, zero network requests")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("run with assertions enabled")
    run(Path(sys.argv[1]))
