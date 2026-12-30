"""Run with Python Playwright and local Chrome: python android/tests/motion.py path/to/app.apk"""
import statistics
import sys
from urllib.parse import urlsplit
from zipfile import ZipFile

from playwright.sync_api import sync_playwright


def launch(apk, page, stage):
    def local_asset(route):
        url = urlsplit(route.request.url)
        if url.hostname != "appassets.androidplatform.net" or not url.path.startswith("/game/"):
            return route.abort()
        name = "assets/" + url.path[len("/game/"):]
        mime = {"js": "application/javascript", "html": "text/html", "ogg": "audio/ogg"}
        data = apk.read(name)
        if name == "assets/android.js":
            # Expose the runtime only inside this isolated test.
            data = data.replace(b"const rt = new ATB.Runtime", b"const rt = window.rt = new ATB.Runtime")
        route.fulfill(body=data, content_type=mime[name.split(".")[-1]] + ("; charset=utf-8" if not name.endswith(".ogg") else ""))

    page.route("**/*", local_asset)
    if stage == "stage2":
        # Old settings must not bring back shake on upgrade or reset unrelated preferences.
        page.add_init_script("""localStorage.setItem('atb_balatro_fs:settings.jkr',
            'return {screenshake=95,reduced_motion=false,play_button_pos=2}')""")
    page.on("pageerror", lambda err: print("ERROR", err))
    page.on("console", lambda msg: print(msg.text[:240]) if "verify scene" in msg.text or msg.type == "error" else None)
    page.goto("https://appassets.androidplatform.net/game/index.html?atb_verify_stage=" + stage)
    page.locator('#loading[hidden], button:not([hidden])').first.wait_for(state='attached', timeout=90000)
    assert page.locator("button").is_hidden(), page.locator("#message").inner_text()
    page.mouse.click(10, 10)


def run(apk, page, stage):
    launch(apk, page, stage)
    page.evaluate("""() => {
      rt.host.run(`function monitor()
        local c = G.hand and G.hand.cards[1]
        return {G.SETTINGS.screenshake or -1, G.SETTINGS.reduced_motion or false,
          G.ROOM.T.x-G.ROOM_ORIG.x, G.ROOM.T.y-G.ROOM_ORIG.y, G.ROOM.T.r,
          c and c.T.r or 0, c and c.T.y or 0, #G.I.MOVEABLE, #G.I.UIBOX, #G.E_MANAGER.queues.base}
      end
      G.ROOM.jiggle = 4`)
      window.monitor = rt.host.getGlobalRef('monitor')
    }""")
    samples = []
    for i in range(5):
        result = page.evaluate("""async () => {
          const values = [], times = []
          for (let i=0; i<24; i++) {
            await new Promise(requestAnimationFrame)
            values.push(rt.host.callRef(monitor))
            times.push(performance.now())
          }
          return {values, ms: (times.at(-1)-times[0])/23, audio:rt.audio.sources.size,
              text:rt.text.entries.size, fonts:rt.text.fonts.length, lua:rt.perf.lua,
              renderer:rt.gfx.fallback?'2D':'GL', frames:rt.frames}
        }""")
        samples.extend(result.pop("values"))
        print(result, samples[-1], flush=True)
    print("position ranges", [max(col)-min(col) for col in list(zip(*samples))[2:7]])
    silent = page.evaluate("""() => [...rt.audio.sources.values()]
      .filter(s => s.stream && s.vol <= 0.001 && s.el && !s.el.paused).map(s => s.name)""")
    assert not silent, f"silent streams still playing: {silent}"
    assert page.evaluate("""() => [...rt.audio.sources.values()].some(
      s => s.name.startsWith('music') && s.vol > 0.001 && s.el && !s.el.paused)"""), "no audible music"
    assert all(row[0] == 0 and row[1] for row in samples), "screen shake or idle motion enabled"
    assert all(row[2:5] == [0, 0, 0] for row in samples), "camera moved"
    if stage == "stage2":
        page.evaluate("rt.host.run('assert(G.shop and G.STATE == G.STATES.SHOP and G.SETTINGS.play_button_pos == 2)')")
    if stage == "gameplay":
        assert all(statistics.pstdev(col) < 1e-6 for col in list(zip(*samples))[5:7]), "idle card moved"
        page.wait_for_timeout(2300)
        idle_frames = page.evaluate("""async () => {
          const start = rt.frames
          await new Promise(r => setTimeout(r, 1000))
          return rt.frames - start
        }""")
        print("frames while waiting for input:", idle_frames)
        assert 0 < idle_frames <= 22, "full speed while waiting for input"
        page.evaluate("gameBack()")
        page.wait_for_timeout(550)
        page.evaluate("rt.host.run('assert(G.OVERLAY_MENU, \"menu did not open\")')")
        page.evaluate("gamePause(true)")
        old = page.evaluate("rt.frames")
        page.wait_for_timeout(200)
        assert page.evaluate("rt.frames") == old
        page.evaluate("gamePause(false)")
        page.wait_for_timeout(250)
        assert page.evaluate("rt.frames") > old
    assert page.evaluate("rt.running && !rt.lastError")


if __name__ == "__main__":
    with ZipFile(sys.argv[1]) as apk, sync_playwright() as pw:
        args = ["--disable-webgl"] if "--canvas" in sys.argv else ["--enable-unsafe-swiftshader"]
        browser = pw.chromium.launch(channel="chrome", args=args)
        page = browser.new_page(viewport={"width": 820, "height": 400}, locale="zh-CN")
        run(apk, page, sys.argv[2] if len(sys.argv) > 2 else "gameplay")
        browser.close()
