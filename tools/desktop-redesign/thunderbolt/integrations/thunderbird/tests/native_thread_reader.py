# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Exercise thread selection, native message bodies and reply targeting in Thunderbird."""
import argparse
from pathlib import Path

from native_chat import until
from native_smoke import execute, launch


def run(binary, gecko, *, indexed):
    with launch(binary, gecko) as request:
        def chrome(script, *args):
            return execute(request, """
                const win = Services.wm.getMostRecentWindow("mail:3pane");
                const pane = win.document.getElementById("tabmail").currentAbout3Pane;
                const view = pane.messagePane?.conversationView;
                const articles = Array.from(view?.shadowRoot?.querySelectorAll("#mainConversation > article") ?? []);
                const card = pane.document.querySelector(".reader-compose:not([inert])");
                const editor = card?.querySelector("browser").contentWindow;
            """ + script, *args)

        chrome(r"""
            const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
            Services.prefs.setBoolPref("mailnews.database.global.indexer.enabled", arguments[0]);
            const server = MailServices.accounts.localFoldersServer;
            const account = MailServices.accounts.findAccountForServer(server);
            const identity = MailServices.accounts.createIdentity();
            identity.email = "reader@example.invalid";
            identity.fullName = "Reader";
            account.addIdentity(identity);
            server.rootFolder.createSubfolder("Thread Reader", null);
            const folder = server.rootFolder.getChildNamed("Thread Reader").QueryInterface(Ci.nsIMsgLocalMailFolder);
            server.rootFolder.createSubfolder("Thread Archive", null);
            const archive = server.rootFolder.getChildNamed("Thread Archive").QueryInterface(Ci.nsIMsgLocalMailFolder);
            const ids = ["original", "middle", "latest", "archived", "standalone"];
            for (const [index, id] of ids.entries()) {
              const parents = id === "standalone" ? [] : ids.slice(0, index);
              const raw = [
                "From reader@example.invalid Tue Nov 24 12:00:00 2026",
                `From: ${id === "standalone" ? "Independent Regional Communications and Operations Team" : id} <${id}@example.invalid>`,
                "To: reader@example.invalid",
                `Date: Tue, 24 Nov 2026 ${10 + index}:00:00 +0000`,
                `Subject: ${parents.length ? "Re: " : ""}${id === "standalone" ? "Independent" : "Thread fixture"} ${"long subject ".repeat(40)}end`,
                `Message-ID: <${id}@example.invalid>`,
                ...(parents.length ? [
                  `References: ${parents.map(parent => "<" + parent + "@example.invalid>").join(" ")}`,
                  `In-Reply-To: <${parents.at(-1)}@example.invalid>`,
                ] : []),
                "Content-Type: text/html; charset=UTF-8",
                "",
                "<p>" + "Opening paragraph. ".repeat(40) + "</p>",
                `<p><strong>Closing paragraph from ${id}.</strong></p>`,
                "",
              ].join("\r\n");
              if (id !== "archived") {
                folder.addMessage(raw);
              }
              if (id === "archived" || id === "middle") {
                archive.addMessage(raw);
              }
            }
            pane.displayFolder(folder.URI);
        """, indexed)
        until(lambda: chrome("return pane.gDBView?.rowCount >= 2"), "fixture folder")
        chrome("""
            pane.paneLayout.messagePaneVisible = true;
            pane.gViewWrapper.showThreaded = true;
            pane.gDBView.doCommand(Ci.nsMsgViewCommandType.collapseAll);
        """)
        until(lambda: chrome("return pane.gDBView.rowCount === 2"), "collapsed message list")

        def click_row(name, *, twisty=False, extend=False):
            chrome("""
                const index = Array.from({ length: pane.gDBView.rowCount }, (_, i) => i)
                  .find(i => pane.gDBView.getMsgHdrAt(i).messageId === arguments[0] + "@example.invalid");
                const row = pane.threadTree.getRowAtIndex(index);
                const target = arguments[1] ? row.querySelector(".twisty") : row;
                target.dispatchEvent(new pane.MouseEvent("click", {
                  bubbles: true, detail: 1, ctrlKey: arguments[2], metaKey: arguments[2],
                }));
            """, name, twisty, extend)

        def expect_thread(active):
            names = ["original", "middle", "latest"]
            if indexed:
                names.append("archived")
            expected = [
                [name + "@example.invalid", str(name == active).lower()]
                for name in names
            ]
            until(lambda: chrome("""
                return articles.length === arguments[1] && !view.hidden &&
                  view.currentMessage?.messageId === arguments[0] + "@example.invalid";
            """, active, len(expected)), f"expanded {active} message", seconds=12)
            state = chrome("""
                return articles.map(row => [row.dataset.messageId, row.querySelector("button").ariaExpanded]);
            """)
            assert state == expected, state
            until(lambda: chrome("""
                const doc = view.messageBrowser?.contentWindow.getMessagePaneBrowser?.()?.contentDocument;
                const tail = doc?.querySelector("strong");
                return tail?.textContent === "Closing paragraph from " + arguments[0] + "." &&
                  tail.getBoundingClientRect().height > 0 && view.messageBrowser.getBoundingClientRect().height > 0;
            """, active), f"full HTML body of {active}")
            assert chrome("""
                return articles.every(row => row.querySelector("button").getBoundingClientRect().height > 0 &&
                  (row.querySelector(".message-body").getBoundingClientRect().height > 0) ===
                    (row.dataset.messageId === arguments[0] + "@example.invalid"));
            """, active)

        def expect_reply_to(active, *, via_button=False):
            if via_button:
                until(lambda: chrome("""
                    return !!pane.messagePane.activeMessageBrowser?.contentDocument.getElementById("hdrReplyButton")?.getBoundingClientRect().width;
                """), "message header Reply button")
                chrome('pane.messagePane.activeMessageBrowser.contentDocument.getElementById("hdrReplyButton").click()')
            else:
                chrome('pane.commandController.doCommand("cmd_reply")')
            until(lambda: chrome("return editor?.composeEditorReady"), f"inline reply to {active}")
            assert chrome('return editor.gMsgCompose.compFields.to.includes(arguments[0] + "@example.invalid")', active)
            assert chrome('return !Services.wm.getMostRecentWindow("msgcompose")')
            chrome('card.querySelector(".reader-compose-close").click()')
            until(lambda: chrome("return !card"), "closed composer")

        if indexed:
            chrome('pane.document.getElementById("threadPaneCompactView").doCommand()')
            def check_compact_rows():
                assert chrome("""
                    const rows = pane.threadTree.querySelectorAll("tr.card-layout");
                    return rows.length >= 2 && Array.from(rows).every(row => {
                      const bounds = row.getBoundingClientRect();
                      const rect = selector => row.querySelector(selector).getBoundingClientRect();
                      const sender = rect(".sender"), subject = rect(".subject");
                      const clipped = selector => {
                        const node = row.querySelector(selector);
                        return node.scrollWidth > node.clientWidth &&
                          pane.getComputedStyle(node).textOverflow === "ellipsis";
                      };
                      return (!row.querySelector(".subject").textContent.startsWith("Independent") ||
                        (clipped(".sender") && clipped(".subject"))) &&
                        sender.width <= rect(".thread-card-column").width / 4 + 1 &&
                        !rect(".twisty").height && sender.width && subject.width &&
                        [sender, subject].every(item => item.top >= bounds.top - 1 &&
                          item.bottom <= bounds.bottom + 1) &&
                        Math.abs((sender.top + sender.bottom) - (subject.top + subject.bottom)) < 4;
                    });
                """), "compact rows must fit sender and subject on one line"

            check_compact_rows()
            jobs = chrome("""
                ChromeUtils.importESModule("resource:///modules/gloda/GlodaPublic.sys.mjs");
                const { GlodaMsgIndexer } = ChromeUtils.importESModule("resource:///modules/gloda/IndexMsg.sys.mjs");
                const folders = [pane.gFolder, pane.gFolder.parent.getChildNamed("Thread Archive")];
                return Promise.all(folders.map(folder => new Promise(callback => {
                  folder.callFilterPlugins(null);
                  if (!GlodaMsgIndexer.indexFolder(folder, { callback, force: true })) {
                    callback(false);
                  }
                })));
            """)
            assert jobs == [True, True], jobs
            until(lambda: chrome("""
                const { Gloda } = ChromeUtils.importESModule("resource:///modules/gloda/GlodaPublic.sys.mjs");
                return [pane.gFolder, pane.gFolder.parent.getChildNamed("Thread Archive")]
                  .every(folder => Array.from(folder.messages).every(hdr => Gloda.isMessageIndexed(hdr)));
            """), "all physical message copies indexed")
            click_row("original")
            expect_thread("archived")
            chrome("pane.threadTree.focus()")
            until(lambda: chrome("""
                const cell = pane.threadTree.querySelector(".card-layout.current .card-container");
                const style = pane.getComputedStyle(cell);
                return pane.threadTree.matches(":focus-within") &&
                  style.borderTopColor !== "rgba(0, 0, 0, 0)" &&
                  style.borderTopColor === style.borderBottomColor;
            """), "focused thread has an uninterrupted selection border")
            assert chrome('return view.currentMessage.folder.name === "Thread Archive"')
            expect_reply_to("archived")
            chrome("""
                const row = pane.threadTree.getRowAtIndex(pane.threadTree.currentIndex);
                row.dispatchEvent(new pane.KeyboardEvent("keydown", {key: "ArrowRight", bubbles: true}));
            """)
            until(lambda: chrome("return pane.gDBView.rowCount === 4"), "keyboard-expanded compact thread")
            check_compact_rows()
            click_row("middle")
            expect_thread("middle")
            assert chrome("return view.currentMessage.folder.URI === pane.gFolder.URI")

            chrome("""
                const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
                const root = pane.gFolder.parent;
                root.createSubfolder("Thread Drafts", null);
                const drafts = root.getChildNamed("Thread Drafts");
                drafts.setFlag(Ci.nsMsgFolderFlags.Drafts);
                MailServices.accounts.findAccountForServer(pane.gFolder.server)
                  .defaultIdentity.draftsFolderURI = drafts.URI;
                pane.commandController.doCommand("cmd_reply");
            """)
            until(lambda: chrome("return editor?.composeEditorReady"), "reply to save in Drafts")
            chrome('editor.GetCurrentEditor().insertText("Saved conversation draft."); editor.SaveAsDraft()')
            until(lambda: chrome("return !!editor.gMsgCompose.compFields.draftId && !editor.gSaveOperationInProgress"), "saved reply")
            draft_uri = chrome("return editor.gMsgCompose.compFields.draftId")
            chrome('card.querySelector(".reader-compose-close").click()')
            until(lambda: chrome("return !card"), "closed saved reply")
            chrome("""
                const { GlodaMsgIndexer } = ChromeUtils.importESModule("resource:///modules/gloda/IndexMsg.sys.mjs");
                const folder = pane.gFolder.parent.getChildNamed("Thread Drafts");
                folder.callFilterPlugins(null);
                return new Promise(callback => {
                  if (!GlodaMsgIndexer.indexFolder(folder, { callback, force: true })) callback(false);
                });
            """)
            click_row("original")
            until(lambda: chrome("return view.messages.some(hdr => hdr.folder.getUriForMsg(hdr) === arguments[0])", draft_uri), "indexed saved draft in inbox conversation")

            def click_draft(uri):
                chrome("""
                    const hdr = view.messages.find(item => item.folder.getUriForMsg(item) === arguments[0]);
                    articles.find(row => row.dataset.messageId === hdr.messageId).querySelector("button").click();
                """, uri)

            click_draft(draft_uri)
            until(lambda: chrome("return editor?.composeEditorReady"), "editable conversation draft")
            assert chrome("""
                return editor.gMsgCompose.compFields.draftId === arguments[0] &&
                  editor.gMsgCompose.compFields.to.includes("middle@example.invalid") &&
                  editor.GetCurrentEditor().document.body.textContent.includes("Saved conversation draft.") &&
                  view.getBoundingClientRect().height > 0 &&
                  view.shadowRoot.querySelector(".message-body:not([hidden])").getBoundingClientRect().height === 0;
            """, draft_uri)
            chrome('editor.GetCurrentEditor().insertText("Revised."); editor.SaveAsDraft()')
            until(lambda: chrome("""
                const uri = view.currentMessage?.folder.getUriForMsg(view.currentMessage);
                return uri && uri !== arguments[0] && editor?.gMsgCompose.compFields.draftId === uri;
            """, draft_uri), "updated conversation row after saving the draft")
            saved_uri = chrome("return editor.gMsgCompose.compFields.draftId")
            chrome('articles[0].querySelector("button").click()')
            until(lambda: chrome("return !card"), "returned to the original message")
            click_draft(saved_uri)
            until(lambda: chrome("return editor?.composeEditorReady"), "reopened revised draft")
            assert chrome("""
                return editor.gMsgCompose.compFields.draftId === arguments[0] &&
                  editor.GetCurrentEditor().document.body.textContent.includes("Revised.") &&
                  !Services.wm.getMostRecentWindow("msgcompose");
            """, saved_uri)
            print("Verified indexed cross-folder conversation, deduplication, selected copy, and reply targeting.")
            print("Verified editing an indexed conversation draft and reopening the saved revision.")
            return

        def select_standalone():
            click_row("standalone")
            until(lambda: chrome("""
                return pane.messagePane.isMessageBrowserVisible() &&
                  pane.messagePane.messageBrowser.contentWindow.gMessage?.messageId === "standalone@example.invalid";
            """), "independent message")

        select_standalone()
        expect_reply_to("standalone", via_button=True)
        click_row("original")
        expect_thread("latest")
        assert chrome("""
            const title = view.shadowRoot.querySelector(".title");
            const style = pane.getComputedStyle(title);
            return title.scrollWidth > title.clientWidth &&
              style.textOverflow === "ellipsis" &&
              title.getBoundingClientRect().height <= Math.ceil(parseFloat(style.lineHeight)) &&
              title.title === view.messages[0].mime2DecodedSubject;
        """), "A long conversation subject fits on one line and exposes the full subject on hover"
        expect_reply_to("latest")

        click_row("original", twisty=True)
        until(lambda: chrome("return pane.gDBView.rowCount === 4"), "expanded message list")
        click_row("middle")
        expect_thread("middle")
        click_row("original")
        expect_thread("original")
        click_row("middle")
        expect_thread("middle")
        chrome('articles[0].querySelector("button").click()')
        expect_thread("original")
        expect_reply_to("original", via_button=True)
        chrome('articles[0].querySelector("button").click()')
        assert chrome("""
            return articles.length === 3 &&
              articles.every(row => row.querySelector("button").ariaExpanded === "false") &&
              !pane.messagePane.activeMessageBrowser &&
              !pane.commandController.isCommandEnabled("cmd_reply");
        """)
        select_standalone()
        expect_reply_to("standalone", via_button=True)
        click_row("middle", extend=True)
        until(lambda: chrome("return pane.messagePane.isMultiMessageBrowserVisible()"), "mixed selection summary")
        click_row("latest")
        expect_thread("latest")

        click_row("standalone")
        chrome('Services.prefs.setBoolPref("mail.operate_on_msgs_in_collapsed_threads", false)')
        click_row("original", twisty=True)
        until(lambda: chrome("return pane.gDBView.rowCount === 2"), "collapsed thread with per-message actions")
        click_row("original")
        expect_thread("latest")
        print("Verified default thread selection, full HTML bodies, targeted reply, child selection, and mixed selection.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path)
    parser.add_argument("gecko", type=Path)
    options = parser.parse_args()
    for indexed in (False, True):
        run(options.binary.resolve(), options.gecko.resolve(), indexed=indexed)
