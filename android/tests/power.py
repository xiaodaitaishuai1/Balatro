"""Measure WebView work proxies in desktop Chrome, never device power or temperature."""
import sys
from zipfile import ZipFile

from playwright.sync_api import sync_playwright
from motion import launch


def sample(page, duration, active=False):
    return page.evaluate("""async ([duration,active]) => {
        let start = performance.now(), frames = rt.frames
        let timer = active ? setInterval(() => rt.pushEvent('mousemoved', 10, 10, 0, 0, false), 20) : 0
        await new Promise(r => setTimeout(r, duration))
        clearInterval(timer)
        const fps = (rt.frames-frames)*1000/(performance.now()-start)
        return {fps:+fps.toFixed(1), size:[rt.canvas.width,rt.canvas.height],
            state:rt.host.callRef(window.probe), idle:rt.canIdle()}
    }""", [duration, active])


def check(page, apk, stage):
    launch(apk, page, stage)
    page.evaluate("""() => {
        rt.verifyScale = null
        rt.fit(true)
        rt.host.run(`function probe()
          local state = '?'
          for k,v in pairs(G.STATES) do if G.STATE == v then state=k end end
          return {state, #G.E_MANAGER.queues.base, G.CONTROLLER.locked or false,
            G.CONTROLLER.is_cursor_down or false, G.SETTINGS.paused or false}
        end`)
        window.probe = rt.host.getGlobalRef("probe")
    }""")
    page.wait_for_timeout(5500 if stage == 'initial' else 900)
    active = sample(page, 1500, True)
    page.wait_for_timeout(2600)
    resting = sample(page, 1800)
    print(stage, 'input', active, 'resting', resting, flush=True)
    if stage == 'gameplay':
        for status, target in [(1, 24), (2, 20), (3, 15), (0, 30)]:
            page.evaluate("status => gameThermal(status)", status)
            fps = sample(page, 1600, True)['fps']
            print('thermal status', status, 'fps', fps)
            assert 0 < fps <= target + 1.5
            assert page.evaluate("rt.frameRate") == target
    page.mouse.down()
    page.wait_for_timeout(400)
    assert sample(page, 450)['fps'] > 0
    page.mouse.up()
    page.evaluate("gamePause(true)")
    assert sample(page, 350)['fps'] == 0
    page.evaluate("gamePause(false)")
    assert sample(page, 500)['fps'] > 0
    assert page.evaluate("rt.running && !rt.lastError")
    return 0 < resting['fps'] <= 12 and 0 < active['fps'] <= 32 and resting['size'][0]*resting['size'][1] <= 810000


if __name__ == "__main__":
    with ZipFile(sys.argv[1]) as apk, sync_playwright() as pw:
        canvas = '--canvas' in sys.argv
        browser = pw.chromium.launch(channel="chrome", args=["--disable-webgl"] if canvas else ["--enable-unsafe-swiftshader"])
        results = []
        for stage in ['stage2', 'gameplay', 'initial']:
            page = browser.new_page(viewport={"width":820,"height":400}, device_scale_factor=3, locale="zh-CN")
            results.append(check(page, apk, stage))
            assert page.evaluate("!!rt.gfx.fallback") == canvas
            page.close()
        browser.close()
        assert all(results), results
