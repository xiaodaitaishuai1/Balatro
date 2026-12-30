"""Exercise the old and new APK against one disposable, persistent Chrome profile."""
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from playwright.sync_api import sync_playwright
from motion import launch


def session(pw, path):
    return pw.chromium.launch_persistent_context(
        path, channel="chrome", args=['--disable-webgl'], locale="zh-CN",
        viewport={"width": 820, "height": 400})


def check(pw, path, old, new):
    account = """function account()
        local card = G.jokers.cards[1] or G.consumeables.cards[1]
        return {G.GAME.dollars, #G.jokers.cards, #G.consumeables.cards, assert(card).config.center.key}
    end"""
    with session(pw, path) as context:
        page = context.pages[0]
        launch(old, page, 'stage2')
        page.wait_for_timeout(1400)
        page.evaluate("""account => {
            rt.host.run(account)
            rt.host.run(`
                local c = assert(G.shop_jokers.cards[1])
                assert(c.ability.set == 'Joker' or c.ability.consumeable, c.ability.set)
                G.GAME.dollars = 100
                purchase_cost = c.cost
                G.FUNCS.buy_from_shop({config={ref_table=c}})
            `)
        }""", account)
        page.wait_for_timeout(2500)
        before = page.evaluate("""() => {
            rt.host.run("assert(G.GAME.dollars == 100 - purchase_cost)")
            return rt.host.callRef(rt.host.getGlobalRef("account"))
        }""")
        print("before closing", before)
        assert page.evaluate("!!localStorage.getItem('atb_balatro_fs:1/save.jkr')")
        # Close without calling gamePause, simulating loss of the running VM.
        page.close()
    with session(pw, path) as context:
        page = context.pages[0]
        launch(new, page, 'initial')
        page.wait_for_timeout(1800)
        page.evaluate("""account => {
            rt.host.run(account)
            rt.host.run(`
                local save = assert(STR_UNPACK(get_compressed(G.SETTINGS.profile..'/save.jkr')))
                G.FUNCS.start_run(nil, {savetext=save})
            `)
        }""", account)
        page.wait_for_timeout(3600)
        after = page.evaluate("""() => {
            rt.host.run("assert(G.shop and G.STATE == G.STATES.SHOP)")
            return rt.host.callRef(rt.host.getGlobalRef("account"))
        }""")
        print("restored", after)
        assert before == after
        assert page.evaluate("rt.running && !rt.lastError")


if __name__ == "__main__":
    with TemporaryDirectory() as path, sync_playwright() as pw:
        with ZipFile(sys.argv[1]) as old, ZipFile(sys.argv[2]) as new:
            check(pw, path, old, new)
