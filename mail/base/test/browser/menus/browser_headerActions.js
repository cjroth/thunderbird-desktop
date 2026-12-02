/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { openMessageHeaderMenu } = ChromeUtils.importESModule(
  "resource://testing-common/MailViewHelpers.sys.mjs"
);
var GlodaTestHelper = ChromeUtils.importESModule(
  "resource://testing-common/gloda/GlodaTestHelper.sys.mjs"
);
var { MessageGenerator } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MessageGenerator.sys.mjs"
);

var { Gloda } = ChromeUtils.importESModule(
  "resource:///modules/gloda/Gloda.sys.mjs"
);
var { GlodaIndexer } = ChromeUtils.importESModule(
  "resource:///modules/gloda/GlodaIndexer.sys.mjs"
);

const tabmail = document.getElementById("tabmail");
const about3Pane = tabmail.currentAbout3Pane;
const { threadTree } = about3Pane;

const helper = new ContextMenuTestHelper(undefined, {
  hdrForwardButton: {},
  hdrArchiveButton: {},
  hdrJunkButton: {},
  hdrTrashButton: {},
  otherActionsRedirect: {},
  otherActionsOpenConversation: {},
  otherActionsOpenInNewWindow: {},
  otherActionsOpenInNewTab: {},
  otherActionsTag: {},
  "hdrTagDropdown-addNewTag": {},
  manageTags: {},
  "hdrTagDropdown-tagRemoveAll": {},
  markAsReadMenuItem: { hidden: true },
  markAsUnreadMenuItem: {},
  saveAsMenuItem: {},
  otherActionsPrint: {},
  "otherActions-calendar-convert-menu": { hidden: true },
  "otherActions-calendar-convert-event-menuitem": {},
  "otherActions-calendar-convert-task-menuitem": {},
  otherActionsCopyMessageLink: {},
  otherActionsCopyNewsLink: { hidden: true },
  viewSourceMenuItem: {},
  charsetRepairMenuitem: {},
  otherActionsMessageBodyAs: {},
  otherActionsMenu_bodyAllowHTML: { checked: true },
  otherActionsMenu_bodySanitized: {},
  otherActionsMenu_bodyAsPlaintext: {},
  otherActionsMenu_bodyAllParts: { hidden: true },
  otherActionsFeedBodyAs: { hidden: true },
  otherActionsMenu_bodyFeedGlobalWebPage: {},
  otherActionsMenu_bodyFeedGlobalSummary: {},
  otherActionsMenu_bodyFeedPerFolderPref: {},
  otherActionsMenu_bodyFeedSummaryAllowHTML: {},
  otherActionsMenu_bodyFeedSummarySanitized: {},
  otherActionsMenu_bodyFeedSummaryAsPlaintext: {},
  darkReaderEnabled: { hidden: true },
  messageHeaderMoreMenuCustomize: {},
});

add_setup(async function () {
  // Dark and high-contrast mode availability is covered in browser_darkReader.
  await SpecialPowers.pushPrefEnv({
    set: [["mail.dark-reader.show-toggle", false]],
  });
  const generator = new MessageGenerator();
  const account = MailServices.accounts.createLocalMailAccount();
  account.addIdentity(MailServices.accounts.createIdentity());
  const rootFolder = account.incomingServer.rootFolder.QueryInterface(
    Ci.nsIMsgLocalMailFolder
  );

  const testFolder = rootFolder
    .createLocalSubfolder("mailContextFolder")
    .QueryInterface(Ci.nsIMsgLocalMailFolder);
  const messages = generator.makeMessages({ count: 8, msgsPerThread: 3 });
  const messageStrings = messages.map(message => message.toMessageString());
  testFolder.addMessageBatch(messageStrings);

  GlodaTestHelper.prepareIndexerForTesting();
  testFolder.updateFolder(false);
  await TestUtils.waitForCondition(
    () => !GlodaIndexer.indexing,
    "waiting for Gloda to finish indexing"
  );

  // Clear persisted position/size possibly left from earlier tests.
  Services.xulStore.removeDocument(
    "chrome://messenger/content/messageWindow.xhtml"
  );

  about3Pane.restoreState({ messagePaneVisible: true, folderURI: testFolder });

  registerCleanupFunction(() => {
    for (const folder of MailServices.accounts.allFolders) {
      Gloda.setFolderIndexingPriority(folder, -1);
    }
    MailServices.accounts.removeAccount(account, false);
  });
});

async function selectThread() {
  threadTree.selectedIndex = 0;
  const browser = await TestUtils.waitForCondition(
    () => about3Pane.messagePane.activeMessageBrowser,
    "Wait for the expanded message’s reader"
  );
  await messageLoadedIn(browser);
  return browser.contentWindow;
}

add_task(async function testAllMenuItems() {
  const aboutMessage1 = await selectThread();

  helper.menu = await openMessageHeaderMenu(aboutMessage1, EventUtils);
  await helper.checkMenuitems("actions");
});

add_task(async function testOpenActions() {
  const aboutMessage1 = await selectThread();

  const actionsPopup1 = await openMessageHeaderMenu(aboutMessage1, EventUtils);
  checkHeaderPopup(actionsPopup1, true, true, true);

  // Open in new window. Test the menu in the new window.
  info("Will open in new window.");

  const winPromise = BrowserTestUtils.domWindowOpenedAndLoaded();
  actionsPopup1.activateItem(
    actionsPopup1.querySelector("#otherActionsOpenInNewWindow")
  );
  await BrowserTestUtils.waitForPopupEvent(actionsPopup1, "hidden");
  const win = await winPromise;
  await messageLoadedIn(win.messageBrowser);
  await SimpleTest.promiseFocus(win);
  const aboutMessage2 = win.messageBrowser.contentWindow;

  const popup2 = await openMessageHeaderMenu(aboutMessage2, EventUtils);
  checkHeaderPopup(popup2, false, false, false);
  popup2.hidePopup();
  await BrowserTestUtils.waitForPopupEvent(popup2, "hidden");
  await BrowserTestUtils.closeWindow(win);

  // Open in new tab. Test the menu in the new tab.
  info("Will open in new tab.");

  await openMessageHeaderMenu(aboutMessage1, EventUtils);
  let tabPromise = BrowserTestUtils.waitForEvent(window, "aboutMessageLoaded");
  actionsPopup1.activateItem(
    actionsPopup1.querySelector("#otherActionsOpenInNewTab")
  );
  const { target: aboutMessage3 } = await tabPromise;
  Assert.equal(tabmail.currentTabInfo.mode.name, "mailMessageTab");
  await messageLoadedInBrowser(aboutMessage3.getMessagePaneBrowser());

  await SimpleTest.promiseFocus(aboutMessage3);
  await new Promise(resolve => aboutMessage3.requestAnimationFrame(resolve));
  const popup3 = await openMessageHeaderMenu(aboutMessage3, EventUtils);
  checkHeaderPopup(popup3, true, false, false);
  popup3.hidePopup();
  await BrowserTestUtils.waitForPopupEvent(popup3, "hidden");

  tabmail.closeOtherTabs(0);

  // Open conversation.

  await openMessageHeaderMenu(aboutMessage1, EventUtils);
  tabPromise = BrowserTestUtils.waitForEvent(window, "aboutMessageLoaded");
  actionsPopup1.activateItem(
    actionsPopup1.querySelector("#otherActionsOpenConversation")
  );
  const { target: aboutMessage4 } = await tabPromise;
  Assert.equal(tabmail.currentTabInfo.mode.name, "mail3PaneTab");
  await messageLoadedInBrowser(aboutMessage4.getMessagePaneBrowser());

  tabmail.closeOtherTabs(0);
});

add_task(async function testMarkActions() {
  const aboutMessage1 = await selectThread();

  const message = aboutMessage1.gMessage;
  Assert.ok(message.isRead);

  const actionsPopup = await openMessageHeaderMenu(aboutMessage1, EventUtils);
  actionsPopup.activateItem(
    actionsPopup.querySelector("#markAsUnreadMenuItem")
  );
  await BrowserTestUtils.waitForPopupEvent(actionsPopup, "hidden");
  Assert.ok(!message.isRead);

  helper.menu = await openMessageHeaderMenu(aboutMessage1, EventUtils);
  await helper.checkMenuitems("actions", {
    markAsReadMenuItem: {},
    markAsUnreadMenuItem: { hidden: true },
  });

  await openMessageHeaderMenu(aboutMessage1, EventUtils);
  actionsPopup.activateItem(actionsPopup.querySelector("#markAsReadMenuItem"));
  await BrowserTestUtils.waitForPopupEvent(actionsPopup, "hidden");
  Assert.ok(message.isRead);

  const starButton = aboutMessage1.document.getElementById("starMessageButton");
  Assert.ok(!starButton.classList.contains("flagged"));
  Assert.equal(starButton.ariaPressed, "false");
  Assert.ok(!message.isFlagged);

  EventUtils.synthesizeMouseAtCenter(starButton, {}, aboutMessage1);
  Assert.ok(starButton.classList.contains("flagged"));
  Assert.equal(starButton.ariaPressed, "true");
  Assert.ok(message.isFlagged);

  EventUtils.synthesizeMouseAtCenter(starButton, {}, aboutMessage1);
  Assert.ok(!starButton.classList.contains("flagged"));
  Assert.equal(starButton.ariaPressed, "false");
  Assert.ok(!message.isFlagged);
});

add_task(async function testConversationQuickActions() {
  // Keep the fixture's thread in one folder even after one member is moved.
  await SpecialPowers.pushPrefEnv({
    set: [
      ["mailnews.database.global.indexer.enabled", false],
      ["mail.thread.conversation.enabled", true],
      ["mail.operate_on_msgs_in_collapsed_threads", true],
    ],
  });
  const folder = about3Pane.gFolder;
  const root = folder.rootFolder.QueryInterface(Ci.nsIMsgLocalMailFolder);
  const archives = root.createLocalSubfolder("Quick Action Archives");
  const identity = MailServices.accounts.getIdentitiesForServer(
    folder.server
  )[0];
  identity.archivesFolderURI = archives.URI;
  identity.archiveGranularity = Ci.nsIMsgIdentity.singleArchiveFolder;
  const trash = root.getFolderWithFlags(Ci.nsMsgFolderFlags.Trash);

  about3Pane.sortController.sortThreaded();
  about3Pane.commandController.doCommand("cmd_collapseAllThreads");
  for (const [buttonId, destination] of [
    ["hdrQuickArchiveButton", archives],
    ["hdrQuickTrashButton", trash],
  ]) {
    const threadIndex = Array.from(
      { length: about3Pane.gDBView.rowCount },
      (_, index) => index
    ).find(
      index =>
        about3Pane.gDBView.getThreadContainingIndex(index).numChildren >= 2
    );
    Assert.notEqual(
      threadIndex,
      undefined,
      "A multi-message thread is available"
    );
    threadTree.selectedIndex = -1;
    threadTree.selectedIndex = threadIndex;
    const browser = await TestUtils.waitForCondition(
      () => about3Pane.messagePane.conversationView?.messageBrowser,
      "The collapsed list thread opens a conversation"
    );
    await messageLoadedIn(browser);
    const reader = browser.contentWindow;
    const { gMessage: target } = reader;
    const siblings = about3Pane.messagePane.conversationView.messages.filter(
      message => message != target
    );
    const siblingStates = siblings.map(message => message.isRead);
    const toggle = reader.document.getElementById("hdrQuickReadButton");
    const wasRead = target.isRead;
    const unreadIcon = 'url("chrome://messenger/skin/icons/new/compact/unread.svg")';
    const readIcon = 'url("chrome://messenger/skin/icons/sm/mail-open.svg")';
    Assert.equal(
      reader.getComputedStyle(toggle).listStyleImage,
      wasRead ? unreadIcon : readIcon,
      "The envelope shows the action available on the displayed message"
    );
    EventUtils.synthesizeMouseAtCenter(toggle, {}, reader);
    Assert.equal(target.isRead, !wasRead, "The displayed message toggled");
    Assert.equal(
      reader.getComputedStyle(toggle).listStyleImage,
      target.isRead ? unreadIcon : readIcon,
      "The envelope changes along with the read state"
    );
    Assert.equal(
      toggle.dataset.l10nId,
      target.isRead ? "message-header-mark-unread" : "message-header-mark-read",
      "The action label now offers the reverse operation"
    );
    Assert.deepEqual(
      siblings.map(message => message.isRead),
      siblingStates,
      "Other members kept their original read state"
    );
    const conversation = about3Pane.messagePane.conversationView;
    const count = conversation.messages.filter(message => !message.isRead)
      .length;
    const details = conversation.shadowRoot.querySelector(".details");
    Assert.equal(
      details.hidden ? 0 : JSON.parse(details.dataset.l10nArgs).count,
      count,
      "The thread's unread total follows the open message"
    );

    const id = target.messageId;
    const key = target.messageKey;
    EventUtils.synthesizeMouseAtCenter(
      reader.document.getElementById(buttonId),
      {},
      reader
    );
    await TestUtils.waitForCondition(
      () =>
        destination.msgDatabase.getMsgHdrForMessageID(id) &&
        !folder.msgDatabase.containsKey(key),
      "The open message alone moved to the expected folder"
    );
    for (const sibling of siblings) {
      Assert.ok(
        folder.msgDatabase.containsKey(sibling.messageKey),
        "A sibling stayed in the source folder"
      );
    }
    await TestUtils.waitForCondition(
      () =>
        about3Pane.messagePane.activeMessageBrowser?.contentWindow.gMessage !=
        target,
      "The reader stopped showing the removed message"
    );
  }
});

/**
 * Wait for a message to be fully loaded in the given about:message.
 * See messageLoadedIn() - but the conditions from that are not fulfilled here.
 *
 * @param {browser} aboutMessageBrowser - The browser for the about:message
 *   window displaying the message.
 */
async function messageLoadedInBrowser(aboutMessageBrowser) {
  await TestUtils.waitForCondition(
    () => aboutMessageBrowser.contentDocument.readyState == "complete"
  );
  // We need to be sure the ContextMenu actors are ready before trying to open a
  // context menu from the message. I can't find a way to be sure, so let's wait.
  // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
  await new Promise(resolve => setTimeout(resolve, 500));
}

function checkHeaderPopup(popup, expectConversation, expectWindow, expectTab) {
  const openConversation = popup.querySelector("#otherActionsOpenConversation");
  const openInNewWindow = popup.querySelector("#otherActionsOpenInNewWindow");
  const openInNewTab = popup.querySelector("#otherActionsOpenInNewTab");
  Assert.equal(
    BrowserTestUtils.isVisible(openConversation),
    expectConversation,
    expectConversation
      ? `${openConversation.id} should be visible`
      : `${openConversation.id} should NOT be visible`
  );
  Assert.equal(BrowserTestUtils.isVisible(openInNewWindow), expectWindow);
  Assert.equal(BrowserTestUtils.isVisible(openInNewTab), expectTab);
}
