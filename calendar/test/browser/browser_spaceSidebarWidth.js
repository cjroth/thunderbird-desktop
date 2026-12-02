/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const sidebarPreference = "mail.spaces.sidebar.width";

function openBooks() {
  return new Promise(resolve => {
    window.openTab("addressBookTab", {
      onLoad: (_event, browser) => resolve(browser.contentWindow),
    });
  });
}

function paneWidth(document, id) {
  return Math.round(document.getElementById(id).getBoundingClientRect().width);
}

add_task(async function testSharedWidthAcrossSpaces() {
  const shared = window.SpaceSidebarWidth;
  const tabmail = document.getElementById("tabmail");
  const mail = tabmail.currentAbout3Pane;
  const folderSplitter = mail.document.getElementById("folderPaneSplitter");
  const initiallyCollapsed = folderSplitter.isCollapsed;
  await SpecialPowers.pushPrefEnv({ set: [[sidebarPreference, 220]] });
  registerCleanupFunction(() => {
    folderSplitter.isCollapsed = initiallyCollapsed;
  });

  folderSplitter.isCollapsed = false;
  Assert.equal(paneWidth(mail.document, "folderPane"), 220, "Mail shows the shared width");
  folderSplitter.focus();
  EventUtils.synthesizeKey("KEY_ArrowRight", {}, mail);
  Assert.greater(shared.width, 220, "Resizing with the keyboard saves the Mail width");
  const fromMail = shared.width;

  const books = await openBooks();
  Assert.equal(
    paneWidth(books.document, "booksPane"),
    fromMail,
    "Address Book uses the Mail width"
  );

  await CalendarTestUtils.openCalendarTab(window);
  Assert.equal(paneWidth(document, "calSidebar"), fromMail, "Calendar uses the Mail width");
  const divider = document.getElementById("calsidebar_splitter");
  const rect = divider.getBoundingClientRect();
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  EventUtils.synthesizeMouseAtPoint(x, y, { type: "mousedown", buttons: 1 }, window);
  EventUtils.synthesizeMouseAtPoint(x + 24, y, { type: "mousemove", buttons: 1 }, window);
  EventUtils.synthesizeMouseAtPoint(x + 48, y, { type: "mousemove", buttons: 1 }, window);
  EventUtils.synthesizeMouseAtPoint(x + 48, y, { type: "mouseup" }, window);
  const fromCalendar = paneWidth(document, "calSidebar");
  Assert.greater(fromCalendar, fromMail, "Dragging increases the calendar sidebar width");
  Assert.equal(shared.width, fromCalendar, "The calendar drag saves the visible width");

  await CalendarTestUtils.openTasksTab(window);
  Assert.equal(paneWidth(document, "calSidebar"), fromCalendar, "Tasks keeps the same divider");
  await openChatTab();
  Assert.equal(paneWidth(document, "listPaneBox"), fromCalendar, "Chat uses the Calendar width");
  Assert.equal(folderSplitter.width, fromCalendar, "The existing Mail tab received the update");
  document.getElementById("listSplitter").focus();
  EventUtils.synthesizeKey("KEY_ArrowLeft", {}, window);
  const fromChat = paneWidth(document, "listPaneBox");
  Assert.less(fromChat, fromCalendar, "Chat can also be resized with the keyboard");
  Assert.equal(shared.width, fromChat, "The Chat width is saved");
  folderSplitter.isCollapsed = true;
  Assert.equal(shared.width, fromChat, "Collapsing Mail leaves the shared width intact");
  shared.setWidth(260);
  Assert.ok(folderSplitter.isCollapsed, "A width update leaves a hidden sidebar collapsed");
  Assert.equal(paneWidth(document, "listPaneBox"), 260, "The visible Chat tab updates");

  await closeAddressBookTab();
  const reopened = await openBooks();
  Assert.equal(paneWidth(reopened.document, "booksPane"), 260, "Reopening uses the saved width");
  await selectFolderTab();
  folderSplitter.isCollapsed = false;
  Assert.equal(
    paneWidth(mail.document, "folderPane"),
    260,
    "Expanding Mail restores the new width"
  );
});

add_task(async function testLegacyWidthAndBounds() {
  const shared = window.SpaceSidebarWidth;
  const widthAtStart = shared.width;
  const { XULStoreUtils } = ChromeUtils.importESModule("resource:///modules/XULStoreUtils.sys.mjs");
  const oldWidth = XULStoreUtils.getValue("messenger", "folderPaneBox", "width");
  try {
    XULStoreUtils.setValue("messenger", "folderPaneBox", "width", "275");
    Services.prefs.clearUserPref(sidebarPreference);
    Assert.equal(shared.width, 275, "An existing Mail width initializes the shared setting");
    Assert.equal(Services.prefs.getIntPref(sidebarPreference), 275, "Migration stores the width");
    shared.setWidth(0);
    Assert.equal(shared.width, shared.minWidth, "An oversized inward drag respects the minimum");
    shared.setWidth(10000);
    Assert.equal(shared.width, shared.maxWidth, "An oversized outward drag respects the maximum");
  } finally {
    shared.setWidth(widthAtStart);
    if (oldWidth) {
      XULStoreUtils.setValue("messenger", "folderPaneBox", "width", oldWidth);
    } else {
      XULStoreUtils.removeValue("messenger", "folderPaneBox", "width");
    }
  }
});

add_task(async function testWideSidebarLeavesRoomForContacts() {
  const shared = window.SpaceSidebarWidth;
  const widthAtStart = shared.width;
  const books = await openBooks();
  try {
    const width = Math.min(shared.maxWidth, Math.floor(books.innerWidth / 2));
    shared.setWidth(width);
    Assert.equal(
      paneWidth(books.document, "booksPane"),
      width,
      "Contact columns yield to the sidebar"
    );
    Assert.lessOrEqual(
      books.document.body.scrollWidth,
      books.innerWidth + 1,
      "Address Book still fits"
    );
  } finally {
    shared.setWidth(widthAtStart);
    await closeAddressBookTab();
  }
});
