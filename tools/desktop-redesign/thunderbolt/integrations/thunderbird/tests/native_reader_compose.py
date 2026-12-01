"""Exercise the packaged Thunderbird reader composer with local fixture mail."""
import argparse
import tempfile
from email import policy
from email.parser import BytesParser
from pathlib import Path

from native_chat import until
from native_smoke import execute, launch


def run(binary, gecko, *, plain_text=False):
    with tempfile.TemporaryDirectory(prefix="tb-reader-draft-") as tmp:
        check_compose(binary, gecko, Path(tmp), plain_text)


def check_compose(binary, gecko, profile, plain_text):
    with launch(binary, gecko, fixture_profile=profile) as request:
        fixture = execute(request, Path(__file__).with_name("native-fixture.js").read_text())

        def chrome(script, *args):
            return execute(request, """
                const win = Services.wm.getMostRecentWindow("mail:3pane");
                const pane = win.document.getElementById("tabmail").currentAbout3Pane;
                const card = pane.document.querySelector(".reader-compose:not([inert])");
                const editor = card?.querySelector("browser").contentWindow;
            """ + script, *args)

        def wait_for_editor(description):
            until(lambda: chrome("return editor?.composeEditorReady"), description)
            assert chrome("""
                const context = editor.GetCurrentEditorElement().browsingContext;
                return [context.allowJavascript, context.docShell.allowAuth, context.docShell.allowMetaRedirects];
            """) == [False, False, False], description

        chrome("""
            const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
            MailServices.accounts.getIdentity(arguments[0]).composeHtml = !arguments[1];
            pane.displayFolder(arguments[2]);
        """, fixture["identityId"], plain_text, fixture["folderURI"])
        until(lambda: chrome("return pane.gDBView?.rowCount === 1"), "fixture folder")
        chrome("pane.paneLayout.messagePaneVisible = true; pane.threadTree.selectedIndex = 0")
        until(lambda: chrome("return !!pane.messagePane.messageBrowser.contentWindow.gMessage"), "message")
        until(lambda: chrome('return !!pane.document.querySelector(".reader-reply-launch")?.getBoundingClientRect().width'), "reader reply button")
        until(lambda: chrome("""
            const view = pane.messagePane.messageBrowser.contentWindow;
            return !!view.getMessagePaneBrowser().contentDocument?.querySelector(".moz-text-plain");
        """), "message body")
        assert chrome("""
            const view = pane.messagePane.messageBrowser.contentWindow;
            const browser = view.getMessagePaneBrowser();
            const doc = browser.contentDocument;
            const header = view.document.querySelector(".message-header-container");
            const headerStyle = view.getComputedStyle(header);
            const bodyStyle = doc.defaultView.getComputedStyle(doc.body);
            const browserStyle = view.getComputedStyle(browser);
            doc.body.style.width = "100%";
            return ["Left", "Right"].every(side =>
              parseFloat(browserStyle["margin" + side]) + parseFloat(browserStyle["padding" + side])
                + parseFloat(bodyStyle["margin" + side])
                === parseFloat(headerStyle["padding" + side])
            ) && doc.defaultView.scrollMaxX === 0;
        """), "reader gutters and full-width email"
        chrome('pane.messagePane.messageBrowser.contentDocument.getElementById("hdrForwardButton").doCommand()')
        wait_for_editor("inline forward")
        chrome("""
            const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
            const { Gloda } = ChromeUtils.importESModule("resource:///modules/gloda/GlodaPublic.sys.mjs");
            const { GlodaMsgIndexer } = ChromeUtils.importESModule("resource:///modules/gloda/IndexMsg.sys.mjs");
            Gloda._initMyIdentities();
            const root = MailServices.accounts.localFoldersServer.rootFolder;
            root.createSubfolder("History test", null);
            const folder = root.getChildNamed("History test").QueryInterface(Ci.nsIMsgLocalMailFolder);
            const hdr = folder.addMessage([
              "From fixture-user@example.invalid Tue Nov 24 12:01:00 2026",
              "From: Fixture <fixture-user@example.invalid>", "To: Ryan Test <ryan@example.invalid>",
              "Subject: Previous outgoing message", "Message-ID: <recipient-history@example.invalid>",
              "Date: Tue, 24 Nov 2026 12:01:00 +0000", "", "Test", "",
            ].join("\\r\\n"));
            GlodaMsgIndexer.indexMessages([[folder, hdr.messageKey]]);
        """)
        until(lambda: chrome("""
            const { GlodaDatastore } = ChromeUtils.importESModule("resource:///modules/gloda/GlodaDatastore.sys.mjs");
            return GlodaDatastore.findOutgoingRecipients(["ry"]).then(rows =>
              rows.some(row => row.email === "ryan@example.invalid"));
        """), "indexed outgoing recipient")
        chrome("""
            const input = editor.document.getElementById("toAddrInput");
            input.focus();
            input.setUserInput("ry");
        """)
        until(lambda: chrome("""
            const input = editor.document.getElementById("toAddrInput");
            return input.popupOpen && Array.from({length: input.controller.matchCount}, (_, i) =>
              input.controller.getValueAt(i)).some(value => value.includes("ryan@example.invalid"));
        """), "outgoing recipient visible in the inline Forward popup")
        chrome("""
            const input = editor.document.getElementById("toAddrInput");
            input.closePopup();
            input.setUserInput("");
        """)
        forward = chrome("""
            const fields = editor.gMsgCompose.compFields;
            return [card.dataset.composeKind, fields.to, fields.cc, fields.bcc,
              fields.attachments.length, fields.attachments[0]?.contentType,
              fields.attachments[0]?.name, !!Services.wm.getMostRecentWindow("msgcompose")];
        """)
        assert forward[:6] == ["forward", "", "", "", 1, "message/rfc822"], forward
        assert forward[6:] == ["Thunderbolt MCP sample.eml", False], forward
        assert chrome("""
            const doc = editor.document;
            const box = selector => doc.querySelector(selector).getBoundingClientRect();
            const details = doc.getElementById("readerComposeDetails");
            const visible = node => editor.getComputedStyle(node).visibility === "visible";
            const from = doc.getElementById("top-gradient-box");
            if (visible(from) || !visible(doc.getElementById("msgSubject"))) {
              return false;
            }
            details.click();
            if (!visible(from)) {
              return false;
            }
            details.click();
            const gutter = box("#MsgHeadersToolbar").left;
            const pad = (node, side) => parseFloat(node.ownerDocument.defaultView.getComputedStyle(node)["padding" + side]);
            return [card.querySelector("header"), doc.querySelector("#attachmentArea > summary"),
              doc.querySelector("#attachmentBucket"), doc.querySelector("#compose-toolbox")].every(
                node => ["Left", "Right"].every(side => Math.abs(pad(node, side) - gutter) < 1)
              );
        """), "aligned composer header, attachment tray and footer"
        chrome("editor.SaveAsDraft()")
        until(lambda: chrome("return !!editor.gMsgCompose.compFields.draftId && !editor.gSaveOperationInProgress"), "saved forward")
        chrome('card.querySelector(".reader-compose-close").click()')
        until(lambda: chrome("return !card"), "closed forward")
        chrome('pane.document.querySelector(".reader-reply-launch").click()')
        wait_for_editor("inline reply")
        assert chrome('return editor.gMsgCompose.compFields.to.includes("fixture@example.invalid")')
        assert chrome('return editor.document.getElementById("msgSubject").value === "Re: Thunderbolt MCP sample"')
        assert chrome('return !Services.wm.getMostRecentWindow("msgcompose")')
        assert chrome("return editor.gMsgCompose.composeHTML") == (not plain_text)
        assert chrome("""
            const message = pane.messagePane.messageBrowser;
            const sheet = message.getBoundingClientRect();
            const draft = card.getBoundingClientRect();
            const style = pane.getComputedStyle(card);
            const sheetStyle = pane.getComputedStyle(message);
            const radius = style.borderStartStartRadius;
            return parseFloat(radius) > 0 && radius === style.borderStartEndRadius &&
              sheetStyle.boxShadow.includes(sheetStyle.borderBlockEndColor) &&
              sheetStyle.boxShadow.includes("0px " + radius + " 0px 0px") &&
              parseFloat(style.borderEndStartRadius) > 0 && sheet.left === draft.left && sheet.right === draft.right &&
              Math.abs(sheet.bottom - draft.top) < 1 &&
              parseFloat(pane.getComputedStyle(message).borderBlockEndWidth) >= 8 &&
              pane.getComputedStyle(pane.messagePane, "::before").content === "none";
        """), "the sheet meets the full-width draft without painting behind its sides or bottom"
        quote_state = """
            const button = editor.document.getElementById("readerComposeQuote");
            const body = editor.GetCurrentEditor().document.body;
            const quote = body.querySelector('blockquote[type="cite"],span[_moz_quote]');
            return [!button.hidden, button.ariaExpanded, !!quote?.getBoundingClientRect().height];
        """
        assert chrome(quote_state) == [True, "false", False], chrome(quote_state)
        chrome('editor.document.getElementById("readerComposeQuote").click()')
        assert chrome(quote_state) == [True, "true", True]
        chrome('editor.document.getElementById("readerComposeQuote").click()')
        original_height = chrome("return pane.messagePane.messageBrowser.getBoundingClientRect().height")
        editor_height = chrome('return editor.document.getElementById("messageEditor").getBoundingClientRect().height')
        assert original_height > 0 and editor_height > 0
        chrome('card.querySelector(".reader-compose-expand").click()')
        until(lambda: chrome('return editor.document.getElementById("messageEditor").getBoundingClientRect().height > arguments[0]', editor_height), "expanded editor")
        chrome('card.querySelector(".reader-compose-expand").click()')
        until(lambda: chrome('return pane.messagePane.messageBrowser.getBoundingClientRect().height === arguments[0]', original_height), "restored original message")
        chrome('editor.GetCurrentEditor().insertText("Reader draft fixture"); editor.SaveAsDraft()')
        until(lambda: chrome("return !!editor.gMsgCompose.compFields.draftId && !editor.gSaveOperationInProgress"), "saved draft")
        assert chrome('return editor.gMsgCompose.compFields.references.includes("thunderbolt-test@example.invalid")')
        saved_message = chrome("""
            const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
            const { NetUtil } = ChromeUtils.importESModule("resource://gre/modules/NetUtil.sys.mjs");
            const uri = editor.gMsgCompose.compFields.draftId;
            const hdr = MailServices.messageServiceFromURI(uri).messageURIToMsgHdr(uri);
            const input = hdr.folder.getMsgInputStream(hdr);
            let raw = "";
            while (input.available()) {
              raw += NetUtil.readInputStreamToString(input, input.available());
            }
            input.close();
            return raw;
        """)
        saved_mime = BytesParser(policy=policy.default).parsebytes(saved_message.encode("latin-1"))
        body = saved_mime.get_body().get_content()
        assert "Reader draft fixture" in body, repr(saved_message)
        assert "fixture telescope is ready" in body, body
        chrome("pane.threadTree.selectedIndex = -1")
        until(lambda: chrome("return !card"), "hidden reply")
        chrome("pane.threadTree.selectedIndex = 0")
        wait_for_editor("restored reply")
        assert chrome('return editor.GetCurrentEditor().document.body.textContent.includes("Reader draft fixture")')
        chrome('card.querySelector(".reader-compose-close").click()')
        until(lambda: chrome("return !card"), "closed reply")
        chrome("win.MsgNewMessage(null)")
        wait_for_editor("inline new message")
        assert chrome("return !editor.gMsgCompose.compFields.to")
        chrome('card.querySelector(".reader-compose-close").click()')
        until(lambda: chrome("return !card"), "closed new message")
        chrome("""
            win.composeShows = 0;
            win.watchComposeShow = subject => {
              const doc = subject.QueryInterface(Ci.nsIAppWindow).docShell?.domWindow?.document;
              if (doc?.documentElement?.getAttribute("windowtype") === "msgcompose") {
                win.composeShows++;
              }
            };
            Services.obs.addObserver(win.watchComposeShow, "xul-window-visible");
        """)
        chrome('pane.messagePane.messageBrowser.contentDocument.getElementById("hdrReplyButton").doCommand()')
        wait_for_editor("saved reply after closing earlier editors")
        assert chrome('return editor.GetCurrentEditor().document.body.textContent.includes("Reader draft fixture")')
        assert chrome('return editor.gComposeType === Ci.nsIMsgCompType.Draft && !!editor.gMsgCompose.compFields.draftId')
        assert chrome('return !Services.wm.getMostRecentWindow("msgcompose")')
        assert chrome('return editor.gMsgCompose.compFields.to.includes("fixture@example.invalid")')
        assert chrome('return win.composeShows === 0'), "restoring a reader draft showed a native compose window"
        chrome('card.querySelector(".reader-compose-close").click(); Services.prefs.setBoolPref("mail.compose.inReader", false)')
        chrome('pane.commandController.doCommand("cmd_reply")')
        until(lambda: chrome('return !!Services.wm.getMostRecentWindow("msgcompose") && !card'), "window preference")
        until(lambda: chrome("return win.composeShows > 0"), "native show observer detects standalone compose")
        chrome('Services.obs.removeObserver(win.watchComposeShow, "xul-window-visible")')
        chrome('Services.wm.getMostRecentWindow("msgcompose").close(); Services.prefs.setBoolPref("mail.compose.inReader", true)')

    with launch(binary, gecko, fixture_profile=profile) as request:
        chrome(r"""
            const { MailUtils } = ChromeUtils.importESModule("resource:///modules/MailUtils.sys.mjs");
            const folder = MailUtils.getExistingFolder(arguments[0]).QueryInterface(Ci.nsIMsgLocalMailFolder);
            const hdr = folder.addMessage([
              "From fixture@example.invalid Tue Nov 24 13:00:00 2026",
              "From: Fixture <fixture@example.invalid>", "To: user@example.invalid",
              "Subject: Re: Thunderbolt MCP sample", "Message-ID: <later@example.invalid>",
              "References: <thunderbolt-test@example.invalid>",
              "Date: Tue, 24 Nov 2026 13:00:00 +0000", "", "Later message", "",
            ].join("\r\n"));
            pane.displayFolder(folder.URI);
            pane.selectMessage(hdr);
        """, fixture["folderURI"])
        until(lambda: chrome('return pane.messagePane.activeMessageBrowser?.contentWindow.gMessage?.messageId === "later@example.invalid"'), "other message in saved conversation")
        chrome('pane.commandController.doCommand("cmd_reply")')
        wait_for_editor("saved draft after process restart")
        assert chrome('return editor.GetCurrentEditor().document.body.textContent.includes("Reader draft fixture")')
        assert chrome('return editor.gComposeType === Ci.nsIMsgCompType.Draft')
        chrome('card.querySelector(".reader-compose-close").click()')
        print("Verified inline compose and saved reply recovery from another message after restart.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path)
    parser.add_argument("gecko", type=Path)
    parser.add_argument("--plain-text", action="store_true")
    options = parser.parse_args()
    run(options.binary.resolve(), options.gecko.resolve(), plain_text=options.plain_text)
