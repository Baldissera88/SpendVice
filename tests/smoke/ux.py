"""Behaviour from the accessibility and usability review: first run, the new purchase sheet, form
errors, destructive confirms, exact splits, goals, trip cards and name limits."""
from datetime import date, timedelta

from lib import PHONE, app, expect, finish_setup, run, seed, stored, tab

# The stand-in phone grants access at once; this takes it back, as when the user returns empty-handed.
KEEP_ACCESS_OFF = """() => {
  const set = Storage.prototype.setItem;
  window.__restore = () => { Storage.prototype.setItem = set; };
  Storage.prototype.setItem = function (key, value) {
    if (value.includes('"access":true')) value = value.replace('"access":true', '"access":false');
    return set.call(this, key, value);
  };
}"""


def first_run(browser, url):
    with app(browser, url) as (page, _):
        expect(page.locator(".onboarding .welcome-line")).to_have_text(
            "Dine betalingsnotifikationer bliver til en forbrugsliste i din egen valuta.")
        expect(page.locator(".onboarding .welcome-promise")).to_have_text(
            "SpendVice sender ikke dine køb nogen steder hen, medmindre du slår synkronisering til, som gemmer "
            "krypterede kopier i dit eget Google Drev.")
        expect(page.locator(".onboarding .points")).to_have_count(0)
        page.locator(".onboarding > .btn.primary").click()
        page.locator(".onboarding > .btn.primary").click()

        opener = page.get_by_role("button", name="Åbn indstillinger")
        expect(opener).to_have_class("btn primary big")
        expect(page.get_by_role("button", name="Færdig")).to_have_count(0)
        expect(page.locator(".onboarding > .ux-finish")).to_have_class("btn big ux-finish quiet")
        expect(page.locator(".onboarding details")).not_to_have_attribute("open", "")

        page.evaluate(KEEP_ACCESS_OFF)
        opener.click()
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        expect(page.locator(".onboarding details")).to_have_attribute("open", "")

        page.evaluate("window.__restore()")
        opener.click()
        expect(page.get_by_role("button", name="Færdig")).to_have_class("btn big ux-finish primary")
        expect(opener).to_have_count(0)


def sheets(browser, url):
    with app(browser, url) as (page, _):
        finish_setup(page)
        page.set_viewport_size({"width": 390, "height": 500})
        page.get_by_role("button", name="+ Tilføj køb").click()
        amount = page.locator("dialog input[name=amount]")
        save = page.locator("dialog button[type=submit]")
        expect(amount).to_be_focused()
        expect(save).to_be_in_viewport(ratio=1)

        save.click()
        expect(amount).to_have_attribute("aria-invalid", "true")
        expect(amount).to_be_focused()
        error = page.locator("dialog .ux-error")
        expect(error).to_be_visible()
        assert error.get_attribute("id") in amount.get_attribute("aria-describedby").split()
        expect(page.locator("dialog .ux-live")).to_have_text(error.inner_text())
        # The error is not part of the field's name.
        expect(page.get_by_role("textbox", name="Beløb", exact=True)).to_have_count(1)

        amount.fill("12,50")
        expect(error).to_have_count(0)
        expect(amount).not_to_have_attribute("aria-invalid", "true")
        save.click()
        expect(page.locator("dialog")).to_have_count(0)

        tab(page, "purchases")
        page.locator("button.purchase").first.click()
        expect(page.locator("dialog button[type=submit]")).to_be_in_viewport(ratio=1)
        page.locator("dialog .btn.danger").click()
        confirm = page.locator("dialog").last
        expect(confirm.get_by_role("button", name="Annuller")).to_be_focused()
        page.keyboard.press("Enter")
        expect(page.locator("dialog")).to_have_count(1)
        assert len(stored(page)["purchases"]) == 1
        page.set_viewport_size(PHONE)


def trip_and_goals(browser, url):
    with app(browser, url) as (page, _):
        finish_setup(page)
        state = stored(page)
        today = date.today()
        state["trips"] = [{"id": "t", "name": "Testtur", "from": today.isoformat(),
                           "to": (today + timedelta(days=3)).isoformat(), "currency": "THB"}]
        state["people"] = [{"id": "a", "name": "Prøve", "tripId": "t"}]
        state["purchases"] = [{"id": "p", "at": f"{today.isoformat()}T12:00:00", "amount": 200, "currency": "THB",
                               "home": 42.3, "rate": 4.7, "rateDate": today.isoformat(), "homeSource": "manual",
                               "merchant": "Testbod", "category": "dining", "pending": False, "source": None,
                               "pkgs": [], "mergedFrom": [], "note": ""}]
        state["settings"]["monthBudget"] = 8000
        seed(page, state)

        tab(page, "trips")
        buttons = page.locator(".trip-actions > *")
        expect(buttons).to_have_count(3)
        for i in range(3):
            # The visible text first, so that it can be spoken to voice control, then the trip.
            expect(buttons.nth(i)).to_have_attribute("aria-label", f"{buttons.nth(i).inner_text()} Testtur")

        tab(page, "split/t")
        name = page.locator("main input[name=person]")
        name.fill("Alexandra Rosenkrantz-Gyldenstjerne")
        expect(page.locator("main .ux-limit")).to_contain_text("30")

        page.locator("button.purchase").click()
        page.locator("dialog input[value=exact]").check()
        parts = page.locator("dialog input.sp-exact")
        shares = page.locator("dialog .sp-amount")
        parts.first.fill("10")
        expect(shares.first).to_have_text("2,12 kr.")
        page.locator("dialog > div .btn.primary.big").click()
        expect(parts.first).to_have_attribute("aria-invalid", "true")
        expect(parts.first).to_be_focused()
        parts.nth(1).fill("190")
        expect(parts.first).not_to_have_attribute("aria-invalid", "true")
        expect(shares.first).to_have_text("2,12 kr.")
        expect(shares.nth(1)).to_have_text("40,18 kr.")
        page.locator("dialog .dialog-actions .btn").click()

        tab(page, "goals")
        page.locator("main .btn.primary.big").click()
        expect(page.locator("dialog select[name=what] option[value='']")).to_have_count(0)
        page.locator("dialog .ux-budget a").click()
        expect(page.locator("input[name=monthBudget]")).to_be_focused()
        expect(page.locator("dialog")).to_have_count(0)


def scenarios(browser, url):
    first_run(browser, url)
    sheets(browser, url)
    trip_and_goals(browser, url)


run(__file__, scenarios)
