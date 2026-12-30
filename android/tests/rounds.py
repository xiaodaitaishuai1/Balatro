"""Play consecutive, accelerated small blinds in one runtime. No device or server needed."""
import argparse
import statistics
from pathlib import Path
from zipfile import ZipFile

from playwright.sync_api import sync_playwright

from motion import launch


def benchmark(page, rounds, shop, live=False):
    page.evaluate(Path(__file__).with_name("rounds.js").read_text(encoding="utf8"), live)
    rows = []
    for i in range(rounds):
        row = page.evaluate("shop => runRound(shop)", shop)
        print(i + 1, row, flush=True)
        assert row["orphan"] == 0, "cash-out button survived its panel"
        assert row["removed"] == 0, "removed object still registered"
        if rows and not shop:
            assert row["nodes"] == rows[0]["nodes"], "live object count changed at the same hand"
        rows.append(row)
    if rounds >= 30 and not shop:
        # Exclude shader warm-up. Each round samples the same four transitions.
        def median(part):
            return statistics.median(r["frame"] for r in part)
        first, last = rows[1:11], rows[-10:]
        change = median(last) / median(first) - 1
        print(f"early {median(first):.2f} ms, late {median(last):.2f} ms, change {change:.1%}")
        assert max(r["boxes"] for r in last) <= max(r["boxes"] for r in first)
        assert change <= 0.15


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("apk")
    parser.add_argument("--rounds", type=int, default=30)
    parser.add_argument("--shop", action="store_true")
    parser.add_argument("--canvas", action="store_true")
    parser.add_argument("--live", action="store_true", help="use actual APK pacing instead of accelerated frames")
    args = parser.parse_args()
    with ZipFile(args.apk) as apk, sync_playwright() as pw:
        flags = ["--disable-webgl"] if args.canvas else ["--enable-unsafe-swiftshader"]
        browser = pw.chromium.launch(channel="chrome", args=flags)
        page = browser.new_page(viewport={"width": 820, "height": 400}, locale="zh-CN")
        launch(apk, page, "gameplay")
        assert page.evaluate("!!rt.gfx.fallback") == args.canvas
        benchmark(page, args.rounds, args.shop, args.live)
        browser.close()
