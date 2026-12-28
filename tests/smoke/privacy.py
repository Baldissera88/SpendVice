"""Disclosure and consent before notification access, the privacy policy in the app, withdrawing,
and deleting all data.
"""
import re

from lib import app, expect, finish_setup, no_overflow, notify, phone, run, seed, shot, stored, tab

SCHEMES = ("light", "dark")


def both(page, name, full=True):
    for scheme in SCHEMES:
        page.emulate_media(color_scheme=scheme)
        shot(page, "privacy", f"{name}-{scheme}", full)
    page.emulate_media(color_scheme="light")


def narrow(page, where):
    page.set_viewport_size({"width": 320, "height": 700})
    no_overflow(page, f"{where} at 320px")
    page.set_viewport_size({"width": 390, "height": 844})


def access(page):
    return page.evaluate("!!window.__spendFake.data().access")


def consent_of(page):
    return (stored(page) or {}).get("settings", {}).get("consent")


def not_now_then_agree(browser, url):
    with app(browser, url) as (page, _):
        page.get_by_role("button", name="Næste").click()
        expect(page.get_by_role("heading", name="SpendVice læser betalingsnotifikationer")).to_be_visible()
        expect(page.locator(".disclosure")).to_contain_text("også når SpendVice er lukket")
        expect(page.locator(".disclosure")).to_contain_text("Kun en dato og din hjemmevalutas kode")
        expect(page.get_by_role("button", name="Åbn indstillinger")).to_have_count(0)
        both(page, "consent")
        box = page.get_by_role("button", name="Jeg accepterer, fortsæt").bounding_box()
        assert box["y"] + box["height"] <= 844, f"agreeing needs no scrolling: {box}"
        narrow(page, "consent")

        page.get_by_role("link", name="Privatlivspolitik").click()
        expect(page.get_by_role("heading", name="Privatlivspolitik", level=1)).to_be_visible()
        expect(page.get_by_role("link", name="Læs politikken på nettet")).to_have_attribute(
            "href", "https://baldissera88.github.io/SpendVice/da/privacy.html")
        page.wait_for_function("window.scrollY === 0")
        both(page, "policy-setup", full=False)
        narrow(page, "policy")
        page.get_by_role("link", name=re.compile("Tilbage")).click()
        expect(page.get_by_role("heading", name="SpendVice læser betalingsnotifikationer")).to_be_visible()
        assert not access(page) and not consent_of(page)

        page.get_by_role("button", name="Ikke nu").click()
        page.wait_for_function("document.body.dataset.route === 'home'")
        assert phone(page)["watched"] == [] and phone(page)["home"] == "DKK" and not access(page)
        assert not stored(page)["settings"].get("consent")

        # Manual entry works without access.
        page.get_by_role("button", name="+ Tilføj køb").click()
        page.get_by_label("Butik").fill("Corner Deli")
        page.get_by_label("Beløb", exact=True).fill("45")
        page.get_by_role("button", name="Gem").click()
        expect(page.locator(".purchases li")).to_have_count(1)

        tab(page, "settings")
        card = page.locator("#access")
        expect(card).to_contain_text("Du har ikke accepteret")
        expect(page.get_by_role("button", name="Åbn Androids indstillinger")).to_have_count(0)
        expect(page.locator("main")).not_to_contain_text("Vælg apps")
        both(page, "settings-without")

        # Leaving the disclosure is not consent.
        card.get_by_role("link", name="Læs og accepter").click()
        expect(page.locator(".disclosure")).to_contain_text("Hvad der læses")
        both(page, "consent-settings")
        narrow(page, "consent in settings")
        page.get_by_role("button", name="Ikke nu").click()
        expect(card).to_be_visible()
        assert not consent_of(page) and not access(page)

        card.get_by_role("link", name="Læs og accepter").click()
        page.get_by_role("button", name="Jeg accepterer, fortsæt").click()
        expect(card).to_contain_text("Du accepterede")
        consent = stored(page)["settings"]["consent"]
        assert consent["version"] == 1 and consent["at"].endswith("Z"), consent
        card.get_by_role("button", name="Åbn Androids indstillinger").click()
        expect(card.locator(".state.on")).to_be_visible()
        page.get_by_label("Google Wallet", exact=True).check()
        page.wait_for_function("window.__spendFake.data().watched.length === 1")
        both(page, "settings-with")

        card.get_by_role("button", name="Træk samtykket tilbage").click()
        page.get_by_role("dialog").get_by_role("button", name="Træk samtykket tilbage").click()
        expect(card).to_contain_text("Du har ikke accepteret")
        assert phone(page)["watched"] == [] and not stored(page)["settings"]["consent"]
        assert len(stored(page)["purchases"]) == 1

        card.get_by_role("link", name="Privatlivspolitik").click()
        expect(page.get_by_role("heading", name="Privatlivspolitik", level=1)).to_be_visible()
        both(page, "policy-settings")


def agree_in_setup_then_delete(browser, url):
    with app(browser, url, locale="en-US") as (page, _):
        page.get_by_role("button", name="Next").click()
        assert not access(page)
        page.get_by_role("button", name="I agree, continue").click()
        expect(page.locator(".onboarding .eyebrow")).to_contain_text("3")
        assert not access(page) and stored(page)["settings"]["consent"]["version"] == 1
        page.wait_for_function("window.scrollY === 0")
        both(page, "apps")
        narrow(page, "apps")
        page.get_by_role("button", name="Open settings").click()
        expect(page.get_by_role("status").first).to_have_text("Access is given")
        page.get_by_role("button", name="Done").click()
        page.wait_for_function("document.body.dataset.route === 'home'")
        notify(page, "com.example.wallet", "Corner Deli", "5.00", 5, "USD", "Corner Deli")
        expect(page.locator(".purchases li")).to_have_count(1)

        tab(page, "settings")
        page.get_by_role("button", name="Delete all data").click()
        page.get_by_label("Type DELETE to confirm").fill("delete")
        page.get_by_role("button", name="Delete everything").click()
        expect(page.get_by_role("heading", name="Welcome to SpendVice")).to_be_visible()
        data = phone(page)
        assert [data["watched"], data["inbox"], data["raw"], data["budget"]] == [[], [], [], None], data
        assert not (stored(page) or {}).get("purchases")

        # The helper the other scenarios use still gets through: it agrees on the way.
        finish_setup(page)
        expect(page.locator(".purchases li")).to_have_count(0)


def installed_before_consent(page):
    """An install from before consent was asked for: set up, reading one app, no consent stored."""
    finish_setup(page)
    notify(page, "com.example.wallet", "Corner Deli", "5.00", 5, "GBP", "Corner Deli")
    expect(page.locator(".purchases li")).to_have_count(1)
    state = stored(page)
    del state["settings"]["consent"]
    seed(page, state)
    expect(page.get_by_role("heading", name="SpendVice reads payment notifications")).to_be_visible()
    expect(page.locator(".onboarding .eyebrow")).to_have_count(0)
    expect(page.get_by_role("button", name="Back")).to_have_count(0)
    assert phone(page)["watched"], "nothing changes before an answer"


def set_up_before_consent_existed(browser, url):
    for agree in (True, False):
        with app(browser, url, locale="en-GB") as (page, _):
            installed_before_consent(page)
            watched = phone(page)["watched"]
            if agree:
                both(page, "consent-late")
            page.get_by_role("button", name="I agree, continue" if agree else "Not now").click()
            page.wait_for_function("document.body.dataset.route === 'home'")
            assert phone(page)["watched"] == (watched if agree else [])
            assert bool(consent_of(page)) == agree
            assert len(stored(page)["purchases"]) == 1

            # Asked once: a restart goes straight to the app.
            page.reload()
            page.wait_for_function("document.body.dataset.route === 'home'")
            expect(page.locator(".disclosure")).to_have_count(0)
            tab(page, "settings")
            card = page.locator("#access")
            if agree:
                expect(card).to_contain_text("You agreed")
                notify(page, "com.example.wallet", "Night Market", "7.00", 7, "GBP", "Night Market")
                tab(page, "home")
                expect(page.locator(".purchases li")).to_have_count(2)
            else:
                expect(card).to_contain_text("Please read how SpendVice uses")
                expect(page.locator("main")).not_to_contain_text("Choose apps")
                # Agreeing later takes up the same apps again, ticked in the picker.
                card.get_by_role("link", name="Read and agree").click()
                page.get_by_role("button", name="I agree, continue").click()
                expect(card).to_contain_text("You agreed")
                assert phone(page)["watched"] == watched
                expect(page.get_by_label("Google Wallet", exact=True)).to_be_checked()
                assert "pausedApps" not in stored(page)["settings"]


def scenarios(browser, url):
    not_now_then_agree(browser, url)
    agree_in_setup_then_delete(browser, url)
    set_up_before_consent_existed(browser, url)


if __name__ == "__main__":
    run(__file__, scenarios)
