from playwright.sync_api import sync_playwright
import sys
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=sys.argv[2],headless=True)
    for width in (360,390,1280):
        page=browser.new_page(viewport={"width":width,"height":840})
        errors=[]
        page.on("pageerror",lambda error: errors.append(str(error)))
        def local(route):
            if route.request.url == "https://fixture.invalid/":
                route.fulfill(content_type="text/html",body='<html dir="rtl" lang="he"><meta name="viewport" content="width=device-width"><div id="root"></div></html>')
            else:
                route.abort()
        page.route("**/*",local)
        page.goto("https://fixture.invalid/")
        page.set_default_timeout(3000)
        for stylesheet in sys.argv[3:]:
            page.add_style_tag(path=stylesheet)
        page.add_script_tag(path=sys.argv[1])
        for symbol in ("AAA","BBB","CCC","DDD","EEE"):
            page.locator('[data-review="'+symbol+'"]').click()
            page.get_by_text("synthetic "+symbol,exact=True).wait_for()
            assert page.locator('a[href^="https://www.sec.gov/Archives/"]').count()==1
            assert page.locator('[data-daily-review]').evaluate('(e)=>e.scrollWidth<=e.clientWidth+1')
        assert not errors,errors
        print(width,"5 report transitions passed")
        page.close()
    browser.close()
