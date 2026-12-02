/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const { cal } = ChromeUtils.importESModule("resource:///modules/calendar/calUtils.sys.mjs");
const { CalEvent } = ChromeUtils.importESModule("resource:///modules/CalEvent.sys.mjs");
const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
const { MessageGenerator } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MessageGenerator.sys.mjs"
);

add_task(async function test_sidebarShowsOnlyToday() {
  const calendar = CalendarTestUtils.createCalendar("Schedule", "memory");
  registerCleanupFunction(() => CalendarTestUtils.removeCalendar(calendar));
  const initialView = CalendarTestUtils.saveCalendarViewsState(window);

  const today = cal.dtz.now();
  today.isDate = true;
  const tomorrow = today.clone();
  tomorrow.day++;

  async function addEvent(title, start, end) {
    const event = new CalEvent();
    event.title = title;
    event.startDate = cal.createDateTime(start);
    event.endDate = cal.createDateTime(end);
    return calendar.addItem(event);
  }

  await addEvent("Publishing day", today.icalString, tomorrow.icalString);
  await addEvent("Proof review", today.icalString + "T100000", today.icalString + "T110000");
  await addEvent(
    "Tomorrow's meeting",
    tomorrow.icalString + "T130000",
    tomorrow.icalString + "T140000"
  );

  await CalendarTestUtils.setCalendarView(window, "day");
  const pane = document.getElementById("today-pane-panel");
  const picker = document.getElementById("today-pane-header");
  const originalView = picker.value;
  const wasVisible = pane.isVisible();
  registerCleanupFunction(async () => {
    window.TodayPane.setPaneView(originalView);
    if (!wasVisible) {
      document.getElementById("calendar-status-todaypane-button").click();
    }
    await CalendarTestUtils.restoreCalendarViewsState(window, initialView);
  });
  await CalendarTestUtils.goToDate(window, tomorrow.year, tomorrow.month + 1, tomorrow.day);
  const mainEvent = await CalendarTestUtils.dayView.waitForEventBoxAt(window, 1);
  Assert.equal(
    mainEvent.occurrence.title,
    "Tomorrow's meeting",
    "The main calendar should show tomorrow"
  );
  document.getElementById("day-view").setSelectedItems([mainEvent.occurrence]);
  const mainHeading = document.getElementById("intervalDescription");
  const tomorrowHeading = mainHeading.textContent;

  if (!wasVisible) {
    EventUtils.synthesizeMouseAtCenter(
      document.getElementById("calendar-status-todaypane-button"),
      {},
      window
    );
  }
  Assert.ok(picker.querySelector('menuitem[value="day"]'), "The picker should offer a day grid");
  await CalendarTestUtils.selectTodayPaneView(window, "day");

  const grid = document.getElementById("today-day-view");
  const timed = ".multiday-events-list calendar-event-box";
  const allDay = "calendar-header-container calendar-editable-item";
  const changes = { childList: true, subtree: true };
  await BrowserTestUtils.waitForMutationCondition(
    grid,
    changes,
    () => grid.querySelector(timed) && grid.querySelector(allDay),
    { msg: "Today's timed and all-day events should appear in the sidebar" }
  );
  Assert.deepEqual(
    Array.from(grid.querySelectorAll(timed), box => box.occurrence.title),
    ["Proof review"],
    "The timed column should show only today's meeting"
  );
  Assert.equal(
    grid.querySelector(allDay).occurrence.title,
    "Publishing day",
    "The all-day event should appear above the hourly grid"
  );
  Assert.ok(BrowserTestUtils.isVisible(grid), "The sidebar day grid should be visible");
  Assert.equal(
    CalendarTestUtils.dayView.getEventBoxAt(window, 1).occurrence.title,
    "Tomorrow's meeting",
    "Choosing a sidebar view should preserve the main calendar's date"
  );
  Assert.equal(
    mainHeading.textContent,
    tomorrowHeading,
    "The main heading should still show tomorrow"
  );

  await addEvent("Final approval", today.icalString + "T150000", today.icalString + "T160000");
  await BrowserTestUtils.waitForMutationCondition(
    grid,
    changes,
    () => grid.querySelectorAll(timed).length == 2,
    { msg: "The sidebar should update when a meeting is added" }
  );
  const [review, approval] = grid.querySelectorAll(timed);
  Assert.ok(
    approval.getBoundingClientRect().top >= review.getBoundingClientRect().bottom,
    "The afternoon meeting should be below the morning meeting on the timeline"
  );
  approval.scrollIntoView({ block: "center" });
  EventUtils.synthesizeMouseAtCenter(approval, {}, window);
  const summary = await CalendarTestUtils.waitForEventPopover(window, "view");
  Assert.equal(summary.querySelector(".calendar-dialog-title").textContent, "Final approval");
  EventUtils.synthesizeKey("KEY_Escape", {}, window);
  Assert.equal(
    grid.getSelectedItems()[0]?.title,
    "Final approval",
    "Clicking the afternoon event should select it in the sidebar"
  );
  calendar.readOnly = true;
  Assert.ok(
    !window.getEnabledControllerForCommand("cmd_delete"),
    "A focused event on a read-only calendar should disable Delete"
  );
  calendar.readOnly = false;
  window.goDoCommand("cmd_delete");
  await BrowserTestUtils.waitForMutationCondition(
    grid,
    changes,
    () => grid.querySelectorAll(timed).length == 1,
    { msg: "Delete should remove the selected sidebar meeting" }
  );
  Assert.equal(grid.querySelector(timed).occurrence.title, "Proof review");
  Assert.equal(
    CalendarTestUtils.dayView.getEventBoxAt(window, 1).occurrence.title,
    "Tomorrow's meeting",
    "Deleting a sidebar event should preserve the main calendar's selection"
  );
  const emptyHour = grid.querySelectorAll("calendar-event-column .multiday-hour-box")[12];
  emptyHour.scrollIntoView({ block: "center" });
  EventUtils.synthesizeMouseAtCenter(emptyHour, {}, window);
  const editor = await CalendarTestUtils.waitForEventPopover(window, "edit");
  const frame = editor.querySelector("#calendar-event-popover-editor");
  Assert.equal(
    frame.contentWindow.calendarItem.startDate.day,
    today.day,
    "Creating from a sidebar hour should use today's date, even while the main calendar shows tomorrow"
  );
  const closed = BrowserTestUtils.waitForEvent(editor, "close");
  EventUtils.synthesizeMouseAtCenter(editor.querySelector("#event-popover-close"), {}, window);
  await closed;
  Assert.ok(
    !window.getEnabledControllerForCommand("cmd_delete"),
    "An empty hour in the sidebar should disable Delete even when the main calendar has a selection"
  );

  // Both ends round to 12:30, but a deliberate drag still represents one block.
  const height = emptyHour.getBoundingClientRect().height;
  EventUtils.synthesizeMouse(emptyHour, 12, height * 0.4, { type: "mousedown" }, window);
  EventUtils.synthesizeMouse(
    emptyHour,
    12,
    height * 0.6,
    { type: "mousemove", buttons: 1 },
    window
  );
  const preview = grid.querySelector(".fgdragbox[dragging]");
  Assert.greaterOrEqual(
    preview.getBoundingClientRect().height,
    height / 4 - 1,
    "A short drag in the sidebar should preview at least one quarter hour"
  );
  EventUtils.synthesizeMouse(emptyHour, 12, height * 0.6, { type: "mouseup" }, window);
  const rangeEditor = await CalendarTestUtils.waitForEventPopover(window, "edit");
  const range = rangeEditor.querySelector("#calendar-event-popover-editor").contentWindow
    .calendarItem;
  Assert.deepEqual(
    [
      range.startDate.day,
      range.startDate.hour,
      range.startDate.minute,
      range.endDate.hour,
      range.endDate.minute,
    ],
    [today.day, 12, 30, 12, 45],
    "The sidebar editor should use today's date and the highlighted interval"
  );
  const rangeClosed = BrowserTestUtils.waitForEvent(rangeEditor, "close");
  EventUtils.synthesizeMouseAtCenter(rangeEditor.querySelector("#event-popover-close"), {}, window);
  await rangeClosed;
  Assert.ok(
    !grid.querySelector(".calendar-draft-range"),
    "Dismissing the editor should remove the sidebar draft"
  );
  Assert.equal(
    grid.querySelectorAll(timed).length,
    1,
    "Dismissing the draft should preserve the existing schedule"
  );

  await CalendarTestUtils.selectTodayPaneView(window, "events");
  Assert.ok(BrowserTestUtils.isHidden(grid), "Switching to Events should hide the day grid");
  Assert.ok(
    BrowserTestUtils.isVisible(document.getElementById("agenda")),
    "Switching to Events should bring back the agenda"
  );
});

add_task(async function test_editMenuPreservesSelectedMail() {
  await selectFolderTab();
  const account = MailServices.accounts.createLocalMailAccount();
  registerCleanupFunction(() => MailServices.accounts.removeAccount(account, false));
  const folder = account.incomingServer.rootFolder
    .QueryInterface(Ci.nsIMsgLocalMailFolder)
    .createLocalSubfolder("Correspondence");
  folder
    .QueryInterface(Ci.nsIMsgLocalMailFolder)
    .addMessage(
      new MessageGenerator().makeMessage({ subject: "Keep this message" }).toMessageString()
    );
  const mail = document.getElementById("tabmail").currentAbout3Pane;
  mail.displayFolder(folder);
  await TestUtils.waitForCondition(
    () => mail.gDBView?.rowCount == 1,
    "The local message should load"
  );
  mail.threadTree.selectedIndex = 0;
  mail.threadTree.focus();

  const menuDelete = document.getElementById("menu_delete");
  window.InitEditMessagesMenu();
  Assert.equal(
    document.l10n.getAttributes(menuDelete).id,
    "menu-edit-delete-messages",
    "The Edit menu should initially offer to delete the selected email"
  );

  const calendar = CalendarTestUtils.createCalendar("Briefings", "memory");
  registerCleanupFunction(() => CalendarTestUtils.removeCalendar(calendar));
  const event = new CalEvent();
  event.title = "One-day briefing";
  event.startDate = cal.dtz.now();
  event.startDate.isDate = true;
  event.endDate = event.startDate.clone();
  event.endDate.day++;
  await calendar.addItem(event);

  const pane = document.getElementById("today-pane-panel");
  const wasVisible = pane.isVisible();
  const originalView = document.getElementById("today-pane-header").value;
  if (!wasVisible) {
    document.getElementById("calendar-status-todaypane-button").click();
  }
  registerCleanupFunction(() => {
    window.TodayPane.setPaneView(originalView);
    if (!wasVisible) {
      document.getElementById("calendar-status-todaypane-button").click();
    }
  });
  await CalendarTestUtils.selectTodayPaneView(window, "day");
  const grid = document.getElementById("today-day-view");
  const changes = { childList: true, subtree: true };
  const box = await BrowserTestUtils.waitForMutationCondition(
    grid,
    changes,
    () => grid.querySelector("calendar-header-container calendar-editable-item"),
    { msg: "The all-day briefing should appear in Mail's sidebar" }
  );
  function checkScheduleHeaderHeight() {
    const allDayBand = grid.querySelector("calendar-header-container").getBoundingClientRect();
    const heading = grid.querySelector(".day-column-heading").getBoundingClientRect();
    const headerHeight = parseFloat(
      getComputedStyle(pane).getPropertyValue("--desk-pane-header-height")
    );
    Assert.greater(allDayBand.height, 0, "The band should accept all-day events");
    Assert.lessOrEqual(
      Math.abs(allDayBand.top - heading.bottom),
      1,
      "The sticky all-day band should sit directly below the whole date heading"
    );
    Assert.lessOrEqual(
      Math.abs(allDayBand.bottom - pane.getBoundingClientRect().top - headerHeight),
      1,
      "The visible schedule header, including its all-day band, should fit the shared height"
    );
  }

  checkScheduleHeaderHeight();
  mail.threadTree.focus();
  const ruler = grid.querySelectorAll(".multiday-timebar-time")[12];
  ruler.scrollIntoView({ block: "center" });
  EventUtils.synthesizeMouseAtCenter(ruler, {}, window);
  window.InitEditMessagesMenu();
  Assert.equal(
    menuDelete.getAttribute("command"),
    "cmd_delete",
    "The Edit menu should stay in the sidebar after clicking its time ruler"
  );
  Assert.ok(
    !window.getEnabledControllerForCommand("cmd_delete"),
    "The time ruler should disable Delete even when an email is selected"
  );
  EventUtils.synthesizeMouseAtCenter(box, {}, window);
  await CalendarTestUtils.waitForEventPopover(window, "view");
  EventUtils.synthesizeKey("KEY_Escape", {}, window);
  window.InitEditMessagesMenu();
  Assert.equal(
    menuDelete.getAttribute("command"),
    "cmd_delete",
    "The Edit menu should use the focused sidebar's Delete command"
  );
  menuDelete.doCommand();
  await BrowserTestUtils.waitForMutationCondition(grid, changes, () => !box.isConnected, {
    msg: "The Edit menu should delete the sidebar event",
  });
  Assert.equal(folder.getTotalMessages(false), 1, "The selected email should stay in its folder");
  checkScheduleHeaderHeight();
});
