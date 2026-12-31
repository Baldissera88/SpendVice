"""A short random walk through the real screens on two devices with one Drive: payments, notes,
deletions, going offline and syncing. At the end both show what was done, and the same totals.
One walk per run; FUZZ_SEED picks it, FUZZ_STEPS its length.
"""
import importlib.util
import os
import random
from pathlib import Path

import lib
from drive_fake import DriveFake
from lib import expect, run, stored, tab

# The steps of sync-two.py, without running its scenario.
_spec = importlib.util.spec_from_file_location("sync_two", Path(__file__).with_name("sync-two.py"))
two = importlib.util.module_from_spec(_spec)
_run, lib.run = lib.run, lambda *args: None
_spec.loader.exec_module(two)
lib.run = _run


def names(page):
    return sorted(p["merchant"] for p in stored(page)["purchases"])


def total(page):
    return round(sum(p["home"] or 0 for p in stored(page)["purchases"]), 2)


def scenarios(browser, url):
    seed = int(os.environ.get("FUZZ_SEED", "1"))
    steps = int(os.environ.get("FUZZ_STEPS", "25"))
    rnd = random.Random(seed)
    drive = DriveFake()
    done = []
    with two.device(browser, url, drive) as a, two.device(browser, url, drive) as b:
        two.paid(a, "Kiosk Start", 10)
        tab(a, "settings/sync")
        two.button(a, "Sign in with Google").click()
        two.passphrase(a, two.PASS, again=True)
        two.button(a, "Turn on sync").click()
        expect(a.locator("main")).to_contain_text("Sync is on")
        a.wait_for_function(f"async () => !!(await ({two.SYNC})()).status().lastSync")
        two.join(b)
        pages = {"A": a, "B": b}
        away = set()
        wanted = {"Kiosk Start": ""}
        # What each device has in its list, so that only what is on screen is picked.
        try:
            for step in range(steps):
                who = rnd.choice("AB")
                page = pages[who]
                have = [n for n in names(page) if n in wanted]
                what = rnd.choice(["paid", "paid", "note", "note", "delete", "sync", "sync", "net"])
                if what == "paid":
                    shop = f"Butik {'abcdefghijklmnopqrstuvwxyz'[step % 26]}{'bcdfg'[step % 5]}"
                    amount = rnd.randint(5, 400)
                    done.append(f"{who} is told of {amount} at {shop}")
                    two.paid(page, shop, amount)
                    wanted[shop] = ""
                elif what == "note" and have:
                    shop = rnd.choice(have)
                    done.append(f"{who} writes a note on {shop}")
                    two.note(page, shop, f"note {step}")
                    wanted[shop] = f"note {step}"
                    # A later edit is later by the clock as well.
                    page.wait_for_timeout(20)
                elif what == "delete" and have:
                    shop = rnd.choice(have)
                    done.append(f"{who} deletes {shop}")
                    two.delete(page, shop)
                    del wanted[shop]
                elif what == "net":
                    if who in away:
                        two.online(page)
                        away.remove(who)
                    else:
                        two.offline(page)
                        away.add(who)
                    done.append(f"{who} goes {'offline' if who in away else 'online'}")
                else:
                    done.append(f"{who} syncs: {two.sync_now(page)}")
            for who in list(away):
                two.online(pages[who])
            two.settle(a, b)
            two.settle(a, b)
            for page in (a, b):
                got = {p["merchant"]: p.get("note", "") for p in stored(page)["purchases"]}
                # A deletion after an unseen note removes it; a note after an unseen deletion keeps
                # it: the last thing done wins, which is what `wanted` holds.
                assert got == wanted, f"expected {wanted}, got {got}"
                assert len(names(page)) == len(set(names(page))), names(page)
            assert total(a) == total(b), (total(a), total(b))
            print(f"seed {seed}: {len(done)} steps, {len(wanted)} purchases at the end")
        except Exception:
            print(f"seed {seed}:\n  " + "\n  ".join(done))
            raise


if __name__ == "__main__":
    run(__file__, scenarios)
