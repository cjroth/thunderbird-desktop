# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Check Mail and Thunderbolt appearance in both native themes."""
import argparse
import base64
from pathlib import Path
import time

from native_smoke import TESTS, execute, launch
from native_space import open_space, space_chrome, space_content


def wait_for(check, description):
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        if check():
            return
        time.sleep(0.2)
    raise AssertionError(f"Timed out waiting for {description}")


def relative_luminance(rgb):
    channels = [c / 255 for c in rgb]
    linear = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels]
    return sum(weight * value for weight, value in zip((0.2126, 0.7152, 0.0722), linear))


def contrast_ratio(foreground, background):
    low, high = sorted((relative_luminance(foreground), relative_luminance(background)))
    return (high + 0.05) / (low + 0.05)


def check_mail_palette(chrome, mode):
    chrome("""
        const button = tabmail.currentAbout3Pane.document.getElementById("folderPaneWriteMessage");
        return Promise.all(button.getAnimations().map(animation => animation.finished)).then(() => true);
    """)
    colors = chrome("""
        const pane = tabmail.currentAbout3Pane;
        const ctx = pane.document.createElement("canvas").getContext("2d");
        const read = (id, property) => {
            const el = pane.document.getElementById(id);
            if (!el.getBoundingClientRect().width) throw new Error(id + " is hidden");
            ctx.clearRect(0, 0, 1, 1);
            ctx.fillStyle = pane.getComputedStyle(el)[property];
            ctx.fillRect(0, 0, 1, 1);
            const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
            if (a !== 255) throw new Error(id + " needs an opaque " + property);
            return [r, g, b];
        };
        return {
            canvas: read("messagePane", "backgroundColor"),
            sidebar: read("folderPane", "backgroundColor"),
            header: read("threadPaneHeaderBar", "backgroundColor"),
            title: read("threadPaneFolderName", "color"),
            button: read("folderPaneWriteMessage", "backgroundColor"),
            label: read("folderPaneWriteMessage", "color"),
        };
    """)
    if mode == "light":
        assert colors["canvas"] == [245, 246, 250] and colors["sidebar"] == [242, 244, 248], colors
        assert colors["header"] == [255, 255, 255] and colors["button"] == [11, 92, 189], colors
    else:
        for name in ("canvas", "sidebar", "header"):
            rgb = colors[name]
            assert max(rgb) - min(rgb) <= 4, (name, rgb)
        assert relative_luminance(colors["canvas"]) < relative_luminance(colors["header"]) < 0.1, colors
        assert colors["button"] == [88, 201, 255], colors
    assert contrast_ratio(colors["title"], colors["header"]) >= 4.5, colors
    assert contrast_ratio(colors["label"], colors["button"]) >= 4.5, colors


def run(args):
    with launch(args.binary, args.gecko, headless=not args.show_window) as request:
        def chrome(script, *params):
            return space_chrome(request, script, *params)

        def content(script):
            return space_content(request, script)

        def screenshot(name):
            if args.screenshots:
                args.screenshots.mkdir(parents=True, exist_ok=True)
                image = request("WebDriver:TakeScreenshot", {"full": False})["value"]
                (args.screenshots / f"{name}.png").write_bytes(base64.b64decode(image))

        request("WebDriver:SetWindowRect", {"width": 1320, "height": 860})
        fixture = execute(request, (TESTS / "native-fixture.js").read_text())
        chrome("tabmail.currentAbout3Pane.displayFolder(arguments[0])", fixture["folderURI"])
        wait_for(lambda: chrome("return tabmail.currentAbout3Pane.gDBView?.rowCount === 1"), "fixture folder")
        chrome("""
            const pane = tabmail.currentAbout3Pane;
            pane.paneLayout.messagePaneVisible = true;
            pane.threadTree.selectedIndex = 0;
        """)
        wait_for(lambda: chrome("return !!tabmail.currentAbout3Pane.messagePane.messageBrowser.contentWindow.gMessage"),
                 "fixture message")
        request("Addon:Install", {"temporary": True, "path": str(args.xpi.resolve())})
        open_space(request)
        wait_for(lambda: content("return !!document.querySelector('textarea')"), "chat composer")
        route = content("return location.hash")
        assert route == "#/chats/new", route
        tab_id = chrome("return tabmail.currentTabInfo.tabId")
        chrome("doc.getElementById('mailButton').click()")
        wait_for(lambda: chrome("return win.gSpacesToolbar.currentSpace?.name === 'mail'"), "mail space")
        open_space(request)
        assert chrome("return tabmail.currentTabInfo.tabId") == tab_id
        assert content("return location.hash") == route
        print("Returned from Mail to the same Thunderbolt tab.", flush=True)
        # Exercise the native redesign when the host exposes space labels.
        if chrome("return !!space.button.querySelector('.space-label')"):
            assert chrome("return space.button.querySelector('.space-label').textContent") == "Thunderbolt"
            chrome("""return new Promise(resolve => {
                const menu = doc.getElementById('spacesContextMenu');
                menu.addEventListener('popupshown', () => resolve(true), {once: true});
                space.button.dispatchEvent(new win.MouseEvent('contextmenu', {bubbles: true, button: 2}));
            })""")
            assert chrome("return !doc.getElementById('spacesContextNewTabItem').hidden")
            assert chrome("return doc.querySelectorAll('#spacesContextMenu .switch-to-tab').length") == 1
            chrome("doc.getElementById('spacesContextMenu').activateItem(doc.getElementById('spacesContextNewTabItem'))")
            wait_for(lambda: chrome("return tabmail.currentTabInfo.tabId !== arguments[0] && space.tabInSpace(tabmail.currentTabInfo)", tab_id),
                     "new native space tab")
            wait_for(lambda: chrome("return browser.currentURI.scheme === 'moz-extension' && tabmail.currentTabInfo.root.getAttribute('tabtoolbar') === 'false'"),
                     "the space document to use the native toolbar")
            chrome("""const { MailE10SUtils } = ChromeUtils.importESModule('resource:///modules/MailE10SUtils.sys.mjs');
                MailE10SUtils.loadURI(browser, 'data:text/html,<title>Ordinary content</title>');
            """)
            wait_for(lambda: chrome("return browser.currentURI.scheme === 'data' && tabmail.currentTabInfo.root.getAttribute('tabtoolbar') === 'true'"),
                     "location controls to return for ordinary content")
            chrome("tabmail.closeTab(tabmail.currentTabInfo)")
            open_space(request)
            assert chrome("return tabmail.currentTabInfo.tabId") == tab_id

        for mode in ("light", "dark"):
            chrome("""
              const { AddonManager } = ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs')
              return AddonManager.getAddonByID('thunderbird-compact-' + arguments[0] + '@mozilla.org')
                .then(addon => addon.enable())
            """, mode)
            wait_for(lambda: content("return getComputedStyle(document.documentElement).colorScheme") == mode, mode)
            chrome("doc.getElementById('mailButton').click()")
            wait_for(lambda: chrome("return !!tabmail.currentAbout3Pane"), "mail view")
            chrome("""
                win.gSpacesToolbar.setPlacement("dropdown");
                const popup = doc.getElementById("spacesButtonMenuPopup");
                const shown = new Promise(resolve => popup.addEventListener("popupshown", () => resolve(true), {once: true}));
                popup.openPopup(doc.getElementById("spacesPinnedButton"), "after_start");
                return shown;
            """)
            assert chrome("""
                const icons = doc.querySelectorAll("#spacesButtonMenuPopup > .spaces-popup-menuitem > .menu-icon");
                const reveal = doc.querySelector("#spacesPopupButtonReveal > .menu-icon");
                return win.getComputedStyle(reveal).transform !== "none" && Array.from(icons).every(icon => {
                    const style = win.getComputedStyle(icon);
                    return icon.checkVisibility({visibilityProperty: true}) &&
                      style.stroke === win.getComputedStyle(icon.parentElement).color;
                });
            """), f"Spaces menu icons should use the {mode} menu foreground"
            chrome('doc.getElementById("spacesButtonMenuPopup").hidePopup(); win.gSpacesToolbar.setPlacement("top")')
            check_mail_palette(chrome, mode)
            assert chrome("""
                const pane = tabmail.currentAbout3Pane;
                const row = pane.threadTree.querySelector(".card-layout");
                const box = row.querySelector(".card-container");
                const style = pane.getComputedStyle(box);
                return style.borderRadius === "0px" &&
                    Math.abs(box.getBoundingClientRect().width - row.getBoundingClientRect().width) < 1 &&
                    pane.getComputedStyle(row.querySelector(".subject")).fontFamily.includes("Arial");
            """), "Square, full-width cards with the desktop typeface"
            def paper_colors():
                return chrome("""
                    const pane = tabmail.currentAbout3Pane;
                    const reader = pane.messagePane.messageBrowser.contentWindow;
                    const body = reader.getMessagePaneBrowser();
                    return [reader.getComputedStyle(body).paddingLeft,
                      reader.getComputedStyle(body).backgroundColor,
                      pane.getComputedStyle(pane.document.getElementById("messagePane"), "::before").backgroundColor];
                """)

            width, gutter, footer = paper_colors()
            assert float(width[:-2]) > 0 and gutter == footer == "rgb(255, 255, 255)", (width, gutter, footer)
            screenshot(f"mail-{mode}")
            chrome("""
                const pane = tabmail.currentAbout3Pane;
                pane.document.getElementById("threadPaneCompactView").doCommand();
            """)
            wait_for(lambda: chrome("""
                const pane = tabmail.currentAbout3Pane;
                const row = pane.threadTree.querySelector("tr.card-layout");
                if (!row || pane.threadTree.dataset.listView !== "compact") return false;
                const rect = sel => row.querySelector(sel).getBoundingClientRect();
                const sender = rect(".sender"), subject = rect(".subject");
                return sender.width > 0 && subject.width > 0 && sender.right <= subject.left &&
                    sender.top < subject.bottom && subject.top < sender.bottom &&
                    row.getBoundingClientRect().height < 40 && pane.threadTree.headerHidden &&
                    [".date", ".sender-monogram", ".tree-button-more", ".button-star", ".message-excerpt"]
                        .every(sel => rect(sel).width === 0);
            """), "one-line sender and subject")
            screenshot(f"mail-compact-{mode}")
            chrome('tabmail.currentAbout3Pane.document.getElementById("threadPaneCardsView").doCommand()')
            if mode == "dark":
                for label in ("Darken messages", "Use original message colors"):
                    chrome("""
                        const reader = tabmail.currentAbout3Pane.messagePane.messageBrowser.contentDocument;
                        const popup = reader.getElementById("otherActionsPopup");
                        const shown = new Promise(resolve => popup.addEventListener("popupshown", () => resolve(true), {once: true}));
                        popup.openPopup(reader.getElementById("otherActionsButton"), "after_end");
                        return shown;
                    """)
                    assert chrome("""
                        const reader = tabmail.currentAbout3Pane.messagePane.messageBrowser.contentDocument;
                        const action = reader.getElementById("darkReaderEnabled");
                        const customize = reader.getElementById("messageHeaderMoreMenuCustomize");
                        const left = el => el.querySelector(".menu-text").getBoundingClientRect().left;
                        return action.label === arguments[0] && left(action) === left(customize) &&
                          !action.querySelector(".menu-icon").checkVisibility({visibilityProperty: true});
                    """, label), label
                    chrome("""
                        const reader = tabmail.currentAbout3Pane.messagePane.messageBrowser.contentDocument;
                        reader.getElementById("otherActionsPopup").activateItem(reader.getElementById("darkReaderEnabled"));
                    """)
                    if label == "Darken messages":
                        wait_for(lambda: paper_colors()[0] == "0px" and paper_colors()[2] != footer, "dark reader sheet")
                    else:
                        wait_for(lambda: paper_colors()[2] == footer, "original message colors")
            open_space(request)
            appearance = content("return window.messenger.thunderboltPanel.getAppearance()")
            content("document.activeElement.blur()")
            rendered = content("""
              const root = getComputedStyle(document.documentElement)
              const composer = document.querySelector('.composer-surface')
              const textarea = composer.querySelector('textarea')
              return {
                scheme: root.colorScheme,
                font: getComputedStyle(document.body).fontSize,
                editorWidth: textarea.clientWidth,
                editorHeight: textarea.clientHeight,
                hasOverflow: document.documentElement.scrollWidth > innerWidth,
              }
            """)
            assert rendered["scheme"] == mode and rendered["font"] == appearance["fontSize"], rendered
            assert rendered["editorWidth"] >= 200 and rendered["editorHeight"] >= 20, rendered
            assert not rendered["hasOverflow"], rendered
            text, background = content("""
              const ctx = document.createElement('canvas').getContext('2d')
              const textarea = document.querySelector('textarea')
              const ancestry = []
              for (let el = textarea; el; el = el.parentElement) ancestry.unshift(el)
              // Composite ancestor fills, including transparency, behind the text.
              ctx.fillStyle = getComputedStyle(document.documentElement).colorScheme === 'dark' ? 'black' : 'white'
              ctx.fillRect(0, 0, 1, 1)
              for (const el of ancestry) {
                ctx.fillStyle = getComputedStyle(el).backgroundColor
                ctx.fillRect(0, 0, 1, 1)
              }
              const bg = [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3)
              ctx.fillStyle = getComputedStyle(textarea).color
              ctx.fillRect(0, 0, 1, 1)
              return [[...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3), bg]
            """)
            if mode == "dark":
                assert max(background) - min(background) <= 4, ("Thunderbolt composer", background)
            contrast = contrast_ratio(text, background)
            assert contrast >= 4.5, (mode, text, background, contrast)
            content("document.querySelector('[data-testid=thunderbird-settings]').click()")
            wait_for(lambda: content("return !!document.querySelector('[role=dialog] input[name=key]')"),
                     "provider settings in the active tab")
            content("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
            wait_for(lambda: content("return !document.querySelector('[role=dialog]')"), "dialog dismissal")
            print(f"Thunderbird {mode} theme: composer text contrast {contrast:.2f}:1.", flush=True)
            screenshot(f"space-{mode}")

        request("WebDriver:SetWindowRect", {"width": 690, "height": 720})
        wait_for(lambda: content("return innerWidth <= 690"), "narrow window")
        assert content("""
            const r = document.querySelector('textarea').getBoundingClientRect()
            return r.width > 200 && r.left >= 0 && r.right <= innerWidth &&
                document.documentElement.scrollWidth <= innerWidth
        """), "The narrow composer must fit the tab"
        screenshot("space-narrow")

        if args.japanese_langpack:
            request("Addon:Install", {"temporary": True, "path": str(args.japanese_langpack.resolve())})
            chrome("Services.locale.requestedLocales = ['ja-JP-mac', 'en-US']")
            wait_for(lambda: chrome("return Services.locale.appLocaleAsBCP47.startsWith('ja')"), "Japanese host")
            wait_for(lambda: content("return document.documentElement.lang") == "ja", "Japanese space")
            placeholder = content("return document.querySelector('textarea').placeholder")
            assert any(ord(c) > 127 for c in placeholder), placeholder
            print(f"Thunderbird switched to Japanese and the composer now reads {placeholder!r}.", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--binary", required=True, type=Path)
    parser.add_argument("--gecko", required=True, type=Path)
    parser.add_argument("--xpi", required=True, type=Path)
    parser.add_argument("--japanese-langpack", type=Path)
    parser.add_argument("--screenshots", type=Path)
    parser.add_argument("--show-window", action="store_true")
    run(parser.parse_args())
