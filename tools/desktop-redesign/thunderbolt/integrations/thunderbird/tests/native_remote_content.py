# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Check image presentation and the privacy menu’s message, sender and site permissions."""
import argparse
from base64 import b64decode
from email.message import EmailMessage
from email.policy import SMTP
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from native_chat import until
from native_smoke import execute, launch


def exercise(request, url, hits, action):
    other_url = url.replace("127.0.0.1", "localhost")
    message = EmailMessage(policy=SMTP)
    message["From"] = "Fixture <sender@example.invalid>"
    message["To"] = "reader@example.invalid"
    message["Subject"] = "Remote images"
    message["Message-ID"] = "<remote-images@example.invalid>"
    message.set_content(f"""
        <p>Image fixtures</p>
        <img id="decorative" src="{url}/decorative" alt="" width="32" height="32">
        <img id="unlabelled" src="{url}/unlabelled" width="16" height="16">
        <img id="labelled" src="{other_url}/labelled" alt="Chart summary" width="120" height="32">
        <img id="embedded" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" alt="Embedded">
    """, subtype="html")

    def chrome(script, *args):
        return execute(request, """
            const win = Services.wm.getMostRecentWindow("mail:3pane");
            const pane = win.document.getElementById("tabmail").currentAbout3Pane;
            const reader = pane.messagePane.messageBrowser.contentWindow;
            const body = reader.getMessagePaneBrowser?.().contentDocument;
            const notice = reader.gMessageNotificationBar?.msgNotificationBar.getNotificationWithValue("remoteContent");
            const popup = reader.document.getElementById("remoteContentOptions");
            const sites = reader.document.getElementById("remoteContentSites");
            const sitePopup = reader.document.getElementById("remoteContentSiteOptions");
        """ + script, *args)

    chrome("""
        const {MailServices} = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
        const root = MailServices.accounts.localFoldersServer.rootFolder;
        root.createSubfolder("Privacy fixture", null);
        const folder = root.getChildNamed("Privacy fixture").QueryInterface(Ci.nsIMsgLocalMailFolder);
        folder.addMessage(arguments[0]);
        pane.displayFolder(folder.URI);
    """, message.as_string())
    until(lambda: chrome("return pane.gDBView?.rowCount == 1"), "fixture folder")
    chrome("pane.paneLayout.messagePaneVisible = true; pane.threadTree.selectedIndex = 0")
    until(lambda: chrome("return !!notice?.buttonContainer.firstElementChild && body?.getElementById('embedded')?.naturalWidth == 1"), "blocked content notice")
    assert not hits, hits

    def image_styles():
        return chrome("""
            return [...body.images].map(img => {
                const rect = img.getBoundingClientRect();
                return [img.id, body.defaultView.getComputedStyle(img).opacity, rect.width, rect.height];
            });
        """)

    decorative, unlabelled, labelled, embedded = image_styles()
    assert decorative == ["decorative", "0", 32, 32] and unlabelled == ["unlabelled", "0", 16, 16]
    assert labelled[:2] == ["labelled", "1"] and labelled[2] > 0 and labelled[3] > 0
    assert embedded == ["embedded", "1", 1, 1]
    assert chrome("return body.getElementById('labelled').alt") == "Chart summary"
    until(lambda: chrome("return !!notice.buttonContainer.firstElementChild.label"), "translated menu label")
    assert chrome("""
        return reader.document.l10n.getAttributes(notice.buttonContainer.firstElementChild).id;
    """) == "message-bar-remote-content-options"
    assert chrome("return notice.buttonContainer.firstElementChild.ariaHasPopup") == "menu"

    chrome("notice.closeButton.click()")
    until(lambda: chrome("return !notice"), "dismissal")
    assert not hits, hits
    chrome("reader.ReloadMessage()")
    until(lambda: chrome("return !!notice?.buttonContainer.firstElementChild"), "notice on reloading a blocked message")
    def open_options():
        chrome("notice.buttonContainer.firstElementChild.click()")
        until(lambda: chrome("return popup.state === 'open'"), "privacy options menu")

    def open_sites():
        chrome("sites.openMenu(true)")
        until(lambda: chrome("return sitePopup.state === 'open'"), "site submenu")
        return chrome("return [...sitePopup.querySelectorAll('.allow-remote-uri')].map(item => item.value)")

    def permissions():
        return chrome("""
            return arguments[0].map(origin => {
                const principal = Services.scriptSecurityManager.createContentPrincipal(Services.io.newURI(origin), {});
                return Services.perms.testPermissionFromPrincipal(principal, "image") === Services.perms.ALLOW_ACTION;
            });
        """, [url, other_url, "chrome://messenger/content/email=sender@example.invalid"])

    open_options()
    assert chrome("""
        return [...popup.children].filter(item =>
            item.localName !== "menuseparator" && !item.hidden && !item.collapsed).map(item => item.id);
    """) == ["remoteContentOptionAllowForMsg", "remoteContentOptionAllowSender", "remoteContentSites", "editRemoteContentSettings"]
    assert not hits and permissions() == [False, False, False]
    if action == "sender":
        chrome("popup.activateItem(reader.document.getElementById('remoteContentOptionAllowSender'))")
    else:
        assert sorted(open_sites()) == sorted([url, other_url])
        assert chrome("return !!sitePopup.querySelector('#remoteContentOptionAllowAll').getBoundingClientRect().height")
        assert not hits and permissions() == [False, False, False]
        if action == "all sites":
            chrome("sitePopup.activateItem(reader.document.getElementById('remoteContentOptionAllowAll'))")
        else:
            chrome("""
                const item = [...sitePopup.querySelectorAll('.allow-remote-uri')].find(site => site.value === arguments[0]);
                sitePopup.activateItem(item);
            """, url)
            until(lambda: chrome("""
                return body?.getElementById('decorative')?.naturalWidth === 1 && !!notice?.buttonContainer.firstElementChild;
            """), "one site to load with the other still blocked")
            assert permissions() == [True, False, False] and set(hits) == {"/decorative", "/unlabelled"}
            open_options()
            assert open_sites() == [other_url]
            assert chrome("return !sitePopup.querySelector('#remoteContentOptionAllowAll').getBoundingClientRect().height")
            chrome("sites.openMenu(false)")
            until(lambda: chrome("return sitePopup.state === 'closed'"), "site submenu to close")
            chrome("popup.activateItem(reader.document.getElementById('remoteContentOptionAllowForMsg'))")
    until(lambda: chrome("""
        return !notice && ['decorative', 'unlabelled', 'labelled'].every(id => body?.getElementById(id)?.naturalWidth == 1);
    """), "per-message permission and all remote images")
    assert set(hits) == {"/decorative", "/unlabelled", "/labelled"}, hits
    assert all(opacity == "1" for _, opacity, _, _ in image_styles())
    assert chrome("return Services.prefs.getBoolPref('mailnews.message_display.disable_remote_image')")
    expected = {"sender": [False, False, True], "all sites": [True, True, False], "one site then message": [True, False, False]}
    assert permissions() == expected[action]
    print(f"Verified {action} permissions and image loads.", flush=True)


def run(binary, gecko):
    hits = []

    class ImageHandler(BaseHTTPRequestHandler):
        def do_GET(self):
            hits.append(self.path)
            image = b64decode("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==")
            self.send_response(200)
            self.send_header("Content-Type", "image/gif")
            self.send_header("Content-Length", str(len(image)))
            self.end_headers()
            self.wfile.write(image)

        def log_message(self, *args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), ImageHandler) as server:
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            for action in ("one site then message", "all sites", "sender"):
                hits.clear()
                with launch(binary, gecko) as request:
                    exercise(request, f"http://127.0.0.1:{server.server_port}", hits, action)
        finally:
            server.shutdown()
            worker.join()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path)
    parser.add_argument("gecko", type=Path)
    options = parser.parse_args()
    run(options.binary.resolve(), options.gecko.resolve())
