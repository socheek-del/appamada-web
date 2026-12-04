from __future__ import annotations

import base64
import tempfile
import os
from pathlib import Path

from playwright.sync_api import sync_playwright


WEB_ORIGIN = os.getenv("APPAMADA_TEST_WEB_ORIGIN", "http://127.0.0.1:4173").rstrip("/")


def main() -> None:
    failures: list[str] = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        context = browser.new_context(accept_downloads=True, viewport={"width": 1440, "height": 1000})
        page = context.new_page()
        page.set_default_timeout(15000)
        page.on("pageerror", lambda error: failures.append(str(error)))
        network_failures: list[str] = []
        page.on("requestfailed", lambda request: network_failures.append(f"{request.url}: {request.failure}"))
        page.goto(WEB_ORIGIN, wait_until="networkidle")
        page.wait_for_selector(".book-row")
        assert page.locator("#page-title").inner_text() == "Books"
        assert page.locator("#book-search").is_visible()

        page.get_by_role("button", name="Load more books").click()
        page.wait_for_function("Number(document.querySelector('#result-count')?.textContent) >= 122")
        while page.locator("#book-results .book-row").count() < 122:
            previous_count = page.locator("#book-results .book-row").count()
            page.get_by_role("button", name="Load more books").click()
            page.wait_for_function("count => document.querySelectorAll('#book-results .book-row').length > count", arg=previous_count)
        long_book_row = page.locator('.book-row[data-book-id="demo-multipart"]')
        long_book_row.scroll_into_view_if_needed()
        list_scroll = page.evaluate("window.scrollY")
        long_book_row.get_by_role("button", name="View The Long Meditation Practice Guide").click()
        page.get_by_role("dialog").locator(".part-option").filter(has_text="Part 1").click()
        page.get_by_role("heading", name="The Long Meditation Practice Guide · Part 1").wait_for()
        page.get_by_role("button", name="Back to Books").click()
        page.locator("#page-title").filter(has_text="Books").wait_for()
        page.wait_for_function("expected => Math.abs(window.scrollY - expected) < 2", arg=list_scroll)
        assert page.locator("#result-count").inner_text() == "122"

        search = page.locator("#book-search")
        search.fill("Teacher Beyond the First Page")
        page.get_by_role("heading", name="Dhamma Book 115").wait_for()
        search.fill("Later Catalog Spelling")
        page.get_by_role("heading", name="Dhamma Book 115").wait_for()
        search.fill("No matching title")
        page.get_by_text("No books match this search.").wait_for()
        search.press("Escape")
        page.get_by_role("heading", name="Dhamma Book 000").wait_for()

        search.fill("မြန်မာဘာသာဖြင့်")
        page.get_by_role("heading", name="မြန်မာဘာသာဖြင့် ဖတ်ရှုရန် စာအုပ်").wait_for()
        page.get_by_role("button", name="View မြန်မာဘာသာဖြင့် ဖတ်ရှုရန် စာအုပ်").click()
        page.locator("#page-count").filter(has_text="/ 1").wait_for()
        page.wait_for_function("document.querySelector('#pdf-page canvas')?.width > 0")
        assert page.locator(".textLayer span").count() == 0
        page.get_by_role("button", name="Back to Books").click()

        page.get_by_role("button", name="Open settings").click()
        page.emulate_media(color_scheme="dark")
        page.wait_for_function("document.documentElement.dataset.theme === 'dark'")
        page.locator("#appearance").select_option("dark")
        assert page.locator("html").get_attribute("data-theme") == "dark"
        page.emulate_media(color_scheme="light")
        assert page.locator("html").get_attribute("data-theme") == "dark"
        page.locator("#appearance").select_option("system")
        assert page.locator("html").get_attribute("data-theme") == "light"
        page.emulate_media(color_scheme="dark")
        page.wait_for_function("document.documentElement.dataset.theme === 'dark'")
        page.locator("#appearance").select_option("dark")
        page.locator("#interface-language").select_option("my")
        assert page.locator("html").get_attribute("lang") == "my"
        page.locator("#page-title").filter(has_text="စာအုပ်များ").wait_for()
        page.get_by_role("button", name="ပိတ်ရန်").click()
        page.get_by_role("button", name="ဆက်တင်များဖွင့်ရန်").click()
        page.locator("#interface-language").select_option("en")
        page.get_by_role("button", name="Close").click()

        search = page.locator("#book-search")
        search.fill("Long Meditation Practice Guide")
        page.get_by_role("heading", name="The Long Meditation Practice Guide").wait_for()
        page.get_by_role("button", name="Report a problem with The Long Meditation Practice Guide").click()
        page.locator("#report-issue").select_option("broken-file")
        page.get_by_role("button", name="Send report").click()
        page.get_by_text("Report received. Thank you for helping improve the catalog.").wait_for()
        page.wait_for_selector("#app-modal", state="detached")
        pdf_path = "**/v1/assets/demo-part-two/revisions/demo-v1/pdf"
        page.route(pdf_path, lambda route: route.abort())
        page.get_by_role("button", name="View The Long Meditation Practice Guide").click()
        page.get_by_role("dialog").locator(".part-option").filter(has_text="Part 2").click()
        page.get_by_role("alert").wait_for()
        assert page.locator("#reader-notice:not([hidden])").count() == 0
        page.unroute(pdf_path)
        page.get_by_role("button", name="Try opening the PDF again").click()
        page.locator("#page-count").filter(has_text="/ 2").wait_for()
        page.get_by_role("heading", name="The Long Meditation Practice Guide · Part 2").wait_for()
        page.locator("#page-number").fill("2")
        page.locator("#page-number").press("Enter")
        page.wait_for_function("document.querySelector('#page-number')?.value === '2'")
        page.get_by_role("button", name="Zoom in").click()
        assert page.locator(".zoom-label").inner_text() == "115%"
        page.get_by_role("button", name="Rotate page").click()
        page.get_by_role("button", name="PDF contents").click()
        page.get_by_role("button", name="Chapter 2").click()
        page.wait_for_function("document.querySelector('#page-number')?.value === '2'")
        page.locator("#page-number").fill("9")
        page.locator("#page-number").press("Enter")
        assert page.locator("#pdf-page canvas").get_attribute("aria-label") == "Page 2"
        page.locator("#page-number").fill("2")
        page.locator("#page-number").press("Enter")
        page.get_by_role("button", name="Open settings").click()
        page.locator("#appearance").select_option("dark")
        page.emulate_media(color_scheme="light")
        assert page.locator("html").get_attribute("data-theme") == "dark"
        page.locator("#interface-language").select_option("my")
        assert page.locator("html").get_attribute("lang") == "my"
        assert "The Long Meditation Practice Guide" in page.locator(".reader-heading h1").inner_text()
        page.locator("#interface-language").select_option("en")
        page.keyboard.press("Escape")
        page.wait_for_selector("#app-modal", state="detached")
        assert page.locator("#page-number").input_value() == "2"
        assert page.locator(".zoom-label").inner_text() == "115%"
        page.get_by_role("button", name="Report a problem with The Long Meditation Practice Guide").click()
        page.locator("#report-issue").select_option("missing-pages")
        page.locator("#report-message").fill("Browser acceptance report")
        page.route("**/v1/book-reports", lambda route: route.fulfill(status=503, content_type="application/json", body='{"error":{"message":"temporarily unavailable"}}'))
        page.get_by_role("button", name="Send report").click()
        page.get_by_role("alert").wait_for()
        assert page.get_by_role("dialog").is_visible()
        assert page.get_by_text("Report received. Thank you for helping improve the catalog.").count() == 0
        page.unroute("**/v1/book-reports")
        page.get_by_role("button", name="Retry").click()
        page.get_by_text("Report received. Thank you for helping improve the catalog.").wait_for()

        page.get_by_role("button", name="Back to books").click()
        page.locator("#page-title").wait_for()
        page.get_by_text("Available offline").first.wait_for()
        page.locator(".continue-card .text-action").click()
        page.wait_for_function("document.querySelector('#page-number')?.value === '2'")
        page.wait_for_selector(".reader-notice:not([hidden])")

        page.evaluate("window.showSaveFilePicker = () => new Promise((_, reject) => setTimeout(() => reject(new DOMException('User cancelled', 'AbortError')), 0)); true")
        page.get_by_role("button", name="Back to books").click()
        page.locator("#book-search").fill("Long Meditation Practice Guide")
        page.get_by_role("button", name="Download The Long Meditation Practice Guide").click()
        page.get_by_role("dialog").get_by_role("button", name="Part 1").click()
        page.get_by_text("Save canceled. Your offline copy is still available.").wait_for()

        page.evaluate("window.showSaveFilePicker = undefined")
        with page.expect_download() as pending_download:
            page.get_by_role("button", name="Download The Long Meditation Practice Guide").click()
            page.get_by_role("dialog").locator(".part-option").filter(has_text="Part 1").click()
        download = pending_download.value
        exported_directory = tempfile.TemporaryDirectory(prefix="appamada-export-")
        local_copy = Path(exported_directory.name) / download.suggested_filename
        download.save_as(local_copy)
        exported_bytes = local_copy.read_bytes()
        assert exported_bytes.startswith(b"%PDF-")
        resource_urls = page.evaluate("performance.getEntriesByType('resource').map(resource => resource.name)")
        pdf_module = next(url for url in resource_urls if "/assets/pdf-" in url and url.endswith(".js"))
        pdf_worker = next(url for url in resource_urls if "/assets/pdf.worker.min-" in url and url.endswith(".mjs"))
        exported_pdf = page.evaluate("""async ({encoded, moduleUrl, workerUrl}) => Promise.race([ (async () => {
          const pdfjs = await import(moduleUrl);
          pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
          const data = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
          const document = await pdfjs.getDocument({ data }).promise;
          const firstPage = await document.getPage(1);
          const text = await firstPage.getTextContent();
          return { pages: document.numPages, textItems: text.items.length };
        })(), new Promise((_, reject) => setTimeout(() => reject(new Error("Exported PDF validation timed out")), 30000)) ])""",
            {"encoded": base64.b64encode(exported_bytes).decode(), "moduleUrl": pdf_module, "workerUrl": pdf_worker})
        assert exported_pdf["pages"] == 2 and exported_pdf["textItems"] > 0

        page.wait_for_function("!!navigator.serviceWorker.controller", timeout=15000)
        page.context.set_offline(True)
        page.reload(wait_until="networkidle")
        try:
            page.wait_for_function("document.querySelector('#page-title') || document.querySelector('.reader-header')")
        except Exception:
            print("offline reload URL:", page.url)
            print("offline reload body:", page.locator("body").inner_text()[:1200])
            print("browser errors:", failures)
            print("network failures:", network_failures)
            page.screenshot(path="/tmp/appamada-offline-failure.png")
            raise
        assert page.locator("html").get_attribute("data-theme") == "dark"
        assert page.locator("html").get_attribute("lang") == "en"
        if page.locator("#page-title").count():
            page.locator(".continue-card .text-action").click()
        page.get_by_role("heading", name="The Long Meditation Practice Guide · Part 2").wait_for()
        page.wait_for_function("document.querySelector('#page-number')?.value === '2'")
        page.context.set_offline(False)

        page.get_by_role("button", name="Back to books").click()
        page.get_by_role("button", name="Open settings").click()
        assert page.locator("#cache-usage").inner_text() != "0 B"
        page.on("dialog", lambda dialog: dialog.accept())
        page.get_by_role("button", name="Clear PDF cache").click()
        page.locator(".continue-card .text-action").wait_for()
        page.wait_for_function("document.querySelectorAll('.offline-pill').length === 0")
        assert local_copy.exists() and local_copy.read_bytes().startswith(b"%PDF-")

        # 720 CSS pixels is the effective layout width of a 1440 px browser at 200% zoom.
        page.set_viewport_size({"width": 720, "height": 844})
        page.emulate_media(reduced_motion="reduce")
        page.locator("#book-search").fill("မြန်မာဘာသာဖြင့်")
        page.get_by_role("heading", name="မြန်မာဘာသာဖြင့် ဖတ်ရှုရန် စာအုပ်").wait_for()
        assert page.locator(".book-title").first.is_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2")
        page.locator("#book-results .book-row .primary-button").first.focus()
        page.keyboard.press("Tab")
        assert page.evaluate("document.activeElement.matches(':focus-visible') && parseFloat(getComputedStyle(document.activeElement).outlineWidth) >= 2")
        assert page.evaluate("getComputedStyle(document.querySelector('.book-row')).transitionDuration.includes('1e-05s') || getComputedStyle(document.querySelector('.book-row')).transitionDuration.includes('0.01ms')")
        page.screenshot(path="/tmp/appamada-browser-acceptance.png", full_page=True)
        assert not failures, "Browser errors: " + "; ".join(failures)
        for locale, expected_language, expected_title in (("my-MM", "my", "စာအုပ်များ"), ("th-TH", "en", "Books")):
            locale_context = browser.new_context(locale=locale)
            locale_page = locale_context.new_page()
            locale_page.goto(WEB_ORIGIN, wait_until="networkidle")
            assert locale_page.locator("html").get_attribute("lang") == expected_language
            assert locale_page.locator("#page-title").inner_text() == expected_title
            if locale == "my-MM":
                locale_page.get_by_role("button", name="ဆက်တင်များဖွင့်ရန်").click()
                locale_page.locator("#interface-language").select_option("en")
                assert locale_page.locator("html").get_attribute("lang") == "en"
                locale_page.locator("#interface-language").select_option("system")
                assert locale_page.locator("html").get_attribute("lang") == "my"
            locale_context.close()
        exported_directory.cleanup()
        browser.close()
    print("Browser acceptance passed: scan/text reading, catalog search, settings, report retry, export, offline resume, cache controls and language fallback.")


if __name__ == "__main__":
    main()
