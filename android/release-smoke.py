#!/usr/bin/env python3
"""Smoke test of the RELEASE build on an emulator, with adb only.

The instrumented tests run against the debug build, which R8 does not touch. This installs the
release APK, goes through the first run by tapping what is on screen, lets the made-up bank of the
test APK post a payment, and then times cold starts.

  python3 -I android/release-smoke.py app-release.apk app-debug-androidTest.apk [out-folder]
  python3 -I android/release-smoke.py --self-test

It erases the app's data, so it refuses to run on anything but an emulator.
"""
import os
import re
import statistics
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

APP = 'dk.baldissera.spendvice'
BANK = APP + '.test'
ACTIVITY = APP + '/.MainActivity'
BROKEN = re.compile('FATAL EXCEPTION|ClassNotFoundException|NoClassDefFoundError|NoSuchMethodError'
                    '|NoSuchFieldError|AbstractMethodError|VerifyError|Uncaught|Unable to find a Capacitor plugin')
RUNS = 5


class Failed(Exception):
    pass


def adb(*args, check=True):
    done = subprocess.run(('adb',) + args, capture_output=True, text=True, timeout=180)
    if check and done.returncode:
        raise Failed('adb %s: %s' % (' '.join(args), done.stdout + done.stderr))
    return done.stdout


def nodes(dump):
    """(text, x, y) of everything with words in a uiautomator dump."""
    start = dump.find('<?xml')
    end = dump.rfind('</hierarchy>')
    if start < 0 or end < 0:
        return []
    out = []
    for node in ET.fromstring(dump[start:end + len('</hierarchy>')].encode()).iter('node'):
        box = re.match(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]', node.get('bounds', ''))
        words = node.get('text') or node.get('content-desc')
        if box and words:
            left, top, right, bottom = map(int, box.groups())
            if right > left and bottom > top:
                out.append((words, (left + right) // 2, (top + bottom) // 2))
    return out


def screen():
    return nodes(adb('exec-out', 'uiautomator', 'dump', '/dev/tty', check=False))


def find(part, seconds=60, scroll=False):
    end = time.time() + seconds
    seen = []
    while time.time() < end:
        seen = screen()
        # A slow boot can leave "Pixel Launcher isn't responding" on screen, which takes every tap.
        if any("isn't responding" in words for words, _, _ in seen):
            for words, x, y in seen:
                if words == 'Wait':
                    adb('shell', 'input', 'tap', str(x), str(y))
            time.sleep(2)
            continue
        for words, x, y in seen:
            # The page's style may show a word in capitals.
            if part.lower() in words.lower():
                return x, y
        if scroll:
            adb('shell', 'input', 'swipe', '540', '1600', '540', '900', '300')
        time.sleep(2)
    raise Failed('"%s" did not appear. On screen: %s' % (part, [w for w, _, _ in seen][:30]))


def tap(part, scroll=False):
    x, y = find(part, scroll=scroll)
    adb('shell', 'input', 'tap', str(x), str(y))
    time.sleep(2)


def broken_lines(log):
    """Lines that tell of a fault in the app. A crash of another process, such as the tool that
    reads the screen, is not one: a crash report counts when it names the app as its process."""
    lines = log.splitlines()
    ours = set()
    for line in lines:
        found = re.match(r'\S+\s+\S+\s+(\d+)\s+\d+\s+E AndroidRuntime: Process: (\S+?),', line)
        if found and found.group(2).startswith(APP) and found.group(2) != BANK:
            ours.add(found.group(1))
    out = []
    for line in lines:
        if not BROKEN.search(line):
            continue
        crash = re.match(r'\S+\s+\S+\s+(\d+)\s+\d+\s+E AndroidRuntime:', line)
        if crash:
            if crash.group(1) in ours:
                out.append(line[:300])
        elif 'spendvice' in line.lower() or 'Capacitor' in line or 'chromium' in line:
            out.append(line[:300])
    return out


def process_events(log):
    telling = re.compile('am_proc_died|am_kill|am_crash|am_anr|ANR in|Force stopping|Process .* has died'
                         '|depends on provider|FATAL EXCEPTION|Fatal signal|Renderer process')
    return [line[:400] for line in log.splitlines() if telling.search(line) and (APP in line or 'FATAL' in line
            or 'Fatal signal' in line)]


def killed_with_play_services(log):
    """Android closes every app that holds Google Play services' font provider (the WebView does)
    when that process dies on the emulator."""
    return any('depends on provider com.google.android.gms' in line and APP in line
               and BANK + '/' not in line and BANK + ',' not in line for line in log.splitlines())


def total_time(output):
    found = re.search(r'TotalTime:\s*(\d+)', output)
    return int(found.group(1)) if found else None


def cold_starts():
    times = []
    for _ in range(RUNS):
        adb('shell', 'am', 'force-stop', APP)
        time.sleep(3)
        took = total_time(adb('shell', 'am', 'start', '-W', '-n', ACTIVITY))
        if took is None:
            raise Failed('am start -W gave no TotalTime')
        times.append(took)
        time.sleep(3)
    return times


def run(apk, test_apk):
    if adb('shell', 'getprop', 'ro.boot.qemu').strip() != '1' and adb('shell', 'getprop', 'ro.kernel.qemu').strip() != '1':
        raise Failed('Not an emulator: this erases data, so it does not run on a phone')
    api = adb('shell', 'getprop', 'ro.build.version.sdk').strip()
    adb('shell', 'settings', 'put', 'global', 'hide_error_dialogs', '1')
    adb('shell', 'input', 'keyevent', 'KEYCODE_HOME', check=False)
    for package in (APP, BANK):
        adb('uninstall', package, check=False)
    adb('install', apk)
    adb('install', test_apk)
    adb('shell', 'settings', 'put', 'global', 'hide_error_dialogs', '1')
    for package in (APP, BANK):
        adb('shell', 'pm', 'grant', package, 'android.permission.POST_NOTIFICATIONS', check=False)
    adb('shell', 'cmd', 'notification', 'allow_listener', '%s/%s.PurchaseListener' % (APP, APP))
    adb('logcat', '-b', 'all', '-c', check=False)

    adb('shell', 'am', 'start', '-W', '-n', ACTIVITY)
    find('Next', 120)
    # Play services answered through the sync plugin.
    print('Sign-in offered:', any('another device' in words for words, _, _ in screen()))
    tap('Next')
    tap('I agree', scroll=True)
    find('Eksempel Bank', scroll=True)
    tap('Done', scroll=True)
    find('Today')
    adb('shell', "am broadcast -f 0x20 -n %s/%s.fakebank.FakeBankReceiver --ei id 1 --es title 'Card payment'"
        " --es text 'You paid 45,00 DKK at Corner Deli'" % (BANK, APP))
    find('Corner Deli', 90)
    print('The release build read a payment and shows it.')

    log = adb('logcat', '-d', '-b', 'main,system,crash', check=False)
    broken = broken_lines(log)
    if broken:
        raise Failed('The log of the release build:\n' + '\n'.join(broken[:40]))

    times = cold_starts()
    print('COLDSTART api=%s median_ms=%d runs_ms=%s (emulator, release build, set up, one purchase)'
          % (api, statistics.median(times), times))


def self_test():
    dump = ('<?xml version=\'1.0\'?><hierarchy rotation="0"><node text="" content-desc="" bounds="[0,0][1080,2400]">'
            '<node text="Next" bounds="[40,100][240,200]"/><node text="" content-desc="Eksempel Bank" '
            'bounds="[0,300][100,400]"/><node text="Hidden" bounds="[0,0][0,0]"/></node></hierarchy>UI dumped to: /dev/tty')
    assert nodes(dump) == [('Next', 140, 150), ('Eksempel Bank', 50, 350)]
    assert nodes('ERROR: could not get idle state.') == []
    assert total_time('Status: ok\nTotalTime: 812\nWaitTime: 830\n') == 812
    assert total_time('Error') is None
    assert BROKEN.search('java.lang.NoSuchMethodError: x') and not BROKEN.search('Displayed ' + ACTIVITY)
    tool = ('12-31 18:22:34.399  3694  3765 E AndroidRuntime: FATAL EXCEPTION: UiAutomation\n'
            '12-31 18:22:34.399  3694  3765 E AndroidRuntime: Process: com.android.commands.uiautomator, PID: 3694')
    assert broken_lines(tool) == []
    app = ('12-31 18:22:34.399  4000  4000 E AndroidRuntime: FATAL EXCEPTION: main\n'
           '12-31 18:22:34.399  4000  4000 E AndroidRuntime: Process: dk.baldissera.spendvice, PID: 4000\n'
           '12-31 18:22:34.399  4000  4000 E AndroidRuntime: java.lang.NoSuchMethodError: x')
    assert len(broken_lines(app)) == 2
    assert len(broken_lines('01-01 00:00:00.000  1  1 E Capacitor: Unable to find a Capacitor plugin x')) == 1
    kill = ('12-31 17:50:33.526   486  1792 I am_kill : [0,7793,dk.baldissera.spendvice,0,depends on provider '
            'com.google.android.gms/.fonts.provider.FontsProvider in dying proc com.google.android.gms.persistent (adj -10000)]')
    assert killed_with_play_services(kill) and len(process_events(kill)) == 1
    assert not killed_with_play_services(kill.replace('dk.baldissera.spendvice,', 'dk.baldissera.spendvice.test,'))
    assert not killed_with_play_services('I am_proc_died: [0,7793,dk.baldissera.spendvice,0,2]')
    print('ok')


def main(args):
    if args == ['--self-test']:
        self_test()
        return 0
    if len(args) not in (2, 3):
        print(__doc__)
        return 2
    folder = args[2] if len(args) == 3 else '.'
    for attempt in (1, 2):
        try:
            run(args[0], args[1])
            return 0
        except (Failed, subprocess.TimeoutExpired) as error:
            print('RELEASE SMOKE FAILED (run %d):' % attempt, error)
            os.makedirs(folder, exist_ok=True)
            with open(os.path.join(folder, 'release-smoke-screen-%d.png' % attempt), 'wb') as picture:
                subprocess.run(['adb', 'exec-out', 'screencap', '-p'], stdout=picture, timeout=60)
            log = adb('logcat', '-d', '-b', 'main,system,crash,events', check=False)
            with open(os.path.join(folder, 'release-smoke-logcat-%d.txt' % attempt), 'w') as saved:
                saved.write(log)
            # Why the app went away, if it did: the job's own log must be enough to tell.
            events = process_events(log)
            print('Process events of the app:')
            print('\n'.join(events[-25:]) or '(none)')
            if attempt == 1 and killed_with_play_services(log):
                print("NOTE: Android closed the app because the emulator's Google Play services died."
                      ' That says nothing about the app; the whole run is done once more.')
                continue
            return 1
    return 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
