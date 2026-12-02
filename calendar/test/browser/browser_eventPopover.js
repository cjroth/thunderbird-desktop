/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const { cal } = ChromeUtils.importESModule("resource:///modules/calendar/calUtils.sys.mjs");
const { CalEvent } = ChromeUtils.importESModule("resource:///modules/CalEvent.sys.mjs");
const { CalRecurrenceInfo } = ChromeUtils.importESModule(
  "resource:///modules/CalRecurrenceInfo.sys.mjs"
);

let calendar;
const openedWindows = [];

add_setup(async function () {
  Assert.ok(
    Services.prefs.getBoolPref("calendar.event.popover.enabled", false),
    "Calendar events should use the in-window experience by default"
  );
  calendar = CalendarTestUtils.createCalendar("Editorial calendar", "memory");
  registerCleanupFunction(() => CalendarTestUtils.removeCalendar(calendar));
  const initialView = CalendarTestUtils.saveCalendarViewsState(window);
  registerCleanupFunction(() => CalendarTestUtils.restoreCalendarViewsState(window, initialView));
  registerCleanupFunction(() => {
    document.querySelector("#calendarDialog[open]")?.close();
    document.querySelector("#calendar-event-popover[open]")?.close();
  });

  await CalendarTestUtils.setCalendarView(window, "day");
  await CalendarTestUtils.goToDate(window, 2030, 6, 8);

  const observer = (win, topic) => {
    if (topic == "domwindowopened") {
      openedWindows.push(win);
    }
  };
  Services.ww.registerNotification(observer);
  registerCleanupFunction(() => Services.ww.unregisterNotification(observer));
});

function click(element) {
  EventUtils.synthesizeMouseAtCenter(element, {}, element.documentGlobal);
}

async function closePopover(dialog, button) {
  const action = dialog.querySelector(button);
  action.scrollIntoView({ block: "nearest" });
  await TestUtils.waitForCondition(() => {
    const rect = action.getBoundingClientRect();
    return (
      !action.disabled &&
      action.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
    );
  }, `The ${button} action should be ready for a pointer click`);
  const closed = BrowserTestUtils.waitForEvent(dialog, "close");
  click(action);
  await closed;
}

async function startEdit(reader) {
  click(reader.querySelector("#edit"));
  return CalendarTestUtils.waitForEventPopover(window, "edit");
}

async function useEventSubdialog(
  owner,
  trigger,
  expectedURL,
  complete = doc => doc.querySelector("dialog").cancelDialog()
) {
  const opened = BrowserTestUtils.waitForEvent(owner, "dialogopen");
  trigger();
  const { dialog } = (await opened).detail;
  const embedded = dialog.frameContentWindow.document;
  Assert.equal(
    embedded.documentURI,
    expectedURL,
    "The requested settings should open in the popover"
  );
  const sheet = embedded.defaultView.frameElement.closest(".calendar-event-subdialog");
  Assert.ok(sheet.open && owner.contains(sheet), "The settings should belong to the current event");
  const closed = BrowserTestUtils.waitForMutationCondition(
    owner,
    { childList: true, subtree: true },
    () => !sheet.isConnected,
    { msg: "The event settings should close" }
  );
  complete(embedded);
  await closed;
  Assert.ok(owner.open, "Closing the settings should return to the same event");
}

function enterTitle(dialog, title) {
  const iframe = dialog.querySelector("#calendar-event-popover-editor");
  const input = iframe.contentDocument.getElementById("item-title");
  input.focus();
  input.select();
  EventUtils.sendString(title, iframe.contentWindow);
  Assert.equal(input.value, title, "Typing should update the event title");
}

add_task(async function test_taskDatesAndDiscard() {
  await SpecialPowers.pushPrefEnv({
    set: [["calendar.task.defaultstart", "none"], ["calendar.alarms.onfortodos", 0]],
  });
  const due = cal.createDateTime("20300612T163000Z");
  window.createTodoWithDialog(calendar, due);
  let popover = await CalendarTestUtils.waitForEventPopover(window, "edit");
  const form = popover.querySelector("#calendar-event-popover-editor").contentDocument;
  Assert.ok(!form.getElementById("todo-has-entrydate").checked, "A start date is optional");
  Assert.ok(form.getElementById("todo-has-duedate").checked, "The requested due date is enabled");
  Assert.ok(popover.querySelector("#event-popover-save").disabled, "A blank title cannot be saved");
  enterTitle(popover, "Publish proofs");
  await closePopover(popover, "#event-popover-save");
  const tasks = () => calendar.getItemsAsArray(
    Ci.calICalendar.ITEM_FILTER_TYPE_TODO | Ci.calICalendar.ITEM_FILTER_COMPLETED_ALL, 0, null, null
  );
  const saved = await TestUtils.waitForCondition(
    async () => (await tasks()).find(task => task.title == "Publish proofs"),
    "Save writes a task into the requested calendar"
  );
  Assert.equal(saved.entryDate, null, "Saving a due-only task preserves its missing start");
  Assert.equal(saved.dueDate.compare(due), 0, "The due date is preserved");
  await calendar.deleteItem(saved);

  window.createTodoWithDialog(calendar);
  popover = await CalendarTestUtils.waitForEventPopover(window, "edit");
  enterTitle(popover, "Discard these proofs");
  click(popover.querySelector("#event-popover-close"));
  Assert.ok(popover.querySelector(".confirm-discard"), "A changed task asks before discarding");
  await closePopover(popover, "#event-popover-discard");
  Assert.ok(!(await tasks()).some(task => task.title == "Discard these proofs"));
  Assert.equal(openedWindows.length, 0, "Task creation, save and discard stay in the same window");
});

add_task(async function test_reminderPersistsAfterReopening() {
  const event = new CalEvent();
  event.title = "Reminder check";
  event.startDate = cal.createDateTime("20300608T151500Z");
  event.endDate = cal.createDateTime("20300608T154500Z");
  const saved = await calendar.addItem(event);
  const getBox = () => document.querySelector(`#day-view [data-event-id="${saved.id}"]`);
  const box = await TestUtils.waitForCondition(getBox, "The reminder event should appear");
  CalendarTestUtils.scrollViewToTarget(box, true);
  click(box);
  let reader = await CalendarTestUtils.waitForEventPopover(window, "view");
  const actions = reader.querySelector("menupopup");
  const shown = BrowserTestUtils.waitForPopupEvent(actions, "shown");
  click(reader.querySelector(".menu-button"));
  await shown;
  await useEventSubdialog(
    reader,
    () => actions.activateItem(actions.querySelector("#eventReminderSettings")),
    "chrome://calendar/content/calendar-event-dialog-reminder.xhtml",
    doc => {
      click(doc.getElementById("reminder-new-button"));
      doc.querySelector("dialog").acceptDialog();
    }
  );
  await TestUtils.waitForCondition(
    async () => (await calendar.getItem(saved.id)).getAlarms().length == 1,
    "The new reminder should be stored on this event"
  );
  await closePopover(reader, ".close-button");
  click(await TestUtils.waitForCondition(getBox, "The updated event should appear"));
  reader = await CalendarTestUtils.waitForEventPopover(window, "view");
  Assert.ok(
    BrowserTestUtils.isVisible(reader.querySelector("calendar-dialog-reminders-row")),
    "The saved reminder should appear when the event reopens"
  );

  await closePopover(reader, ".close-button");
  await calendar.deleteItem(await calendar.getItem(saved.id));
});

add_task(async function test_createViewAndEditEvent() {
  const hour = CalendarTestUtils.dayView.getHourBoxAt(window, 11);
  CalendarTestUtils.scrollViewToTarget(hour, true);
  EventUtils.synthesizeMouse(hour, 5, 5, {}, window);
  let editor = await CalendarTestUtils.waitForEventPopover(window, "edit");
  const iframe = editor.querySelector("#calendar-event-popover-editor");
  const options = iframe.contentDocument.getElementById("event-popover-options");
  const root = iframe.contentDocument.documentElement;
  Assert.lessOrEqual(
    root.scrollWidth,
    root.clientWidth + 1,
    "Calendar date and time controls should fit the width of the popover"
  );
  Assert.equal(
    options.getAttribute("aria-expanded"),
    "false",
    "Extra options should start collapsed"
  );
  click(options);
  Assert.equal(options.getAttribute("aria-expanded"), "true", "The disclosure should open");
  Assert.ok(
    BrowserTestUtils.isVisible(iframe.contentDocument.getElementById("item-repeat")),
    "Recurrence should be available under more options"
  );
  const attendees = iframe.contentDocument.querySelector('button[command="cmd_attendees"]');
  attendees.scrollIntoView({ block: "center" });
  await TestUtils.waitForCondition(() => {
    const { x, y, width, height } = attendees.getBoundingClientRect();
    const frame = iframe.getBoundingClientRect();
    return document.elementFromPoint(frame.x + x + width / 2, frame.y + y + height / 2) == iframe;
  }, "The expanded form should finish positioning its guest button inside the popover");
  await useEventSubdialog(
    editor,
    () => click(attendees),
    "chrome://calendar/content/calendar-event-dialog-attendees.xhtml"
  );
  options.scrollIntoView({ block: "center" });
  click(options);
  enterTitle(editor, "Proof review");
  await closePopover(editor, "#event-popover-save");

  let box = await CalendarTestUtils.dayView.waitForEventBoxAt(window, 1);
  const saved = await calendar.getItem(box.occurrence.id);
  Assert.equal(saved.title, "Proof review", "Save should write the event to the selected calendar");
  Assert.equal(saved.startDate.hour, 11, "The selected hour should carry into the event");
  CalendarTestUtils.scrollViewToTarget(box, true);
  click(box);
  let reader = await CalendarTestUtils.waitForEventPopover(window, "view");
  Assert.equal(reader.querySelector(".calendar-dialog-title").textContent, saved.title);

  editor = await startEdit(reader);
  enterTitle(editor, "Unpublished review");
  click(editor.querySelector("#event-popover-close"));
  Assert.ok(
    BrowserTestUtils.isVisible(editor.querySelector("#event-popover-keep")),
    "An unsaved edit should offer to keep editing"
  );
  click(editor.querySelector("#event-popover-keep"));
  Assert.ok(editor.open, "Keep editing should leave the draft open");
  click(editor.querySelector("#event-popover-close"));
  await closePopover(editor, "#event-popover-discard");
  Assert.equal(
    (await calendar.getItem(saved.id)).title,
    saved.title,
    "Discarding an edit should preserve the saved event"
  );

  box = await CalendarTestUtils.dayView.waitForEventBoxAt(window, 1);
  click(box);
  reader = await CalendarTestUtils.waitForEventPopover(window, "view");
  editor = await startEdit(reader);
  enterTitle(editor, "Final proof review");
  await closePopover(editor, "#event-popover-save");
  const edited = await TestUtils.waitForCondition(async () => {
    const item = await calendar.getItem(saved.id);
    return item?.title == "Final proof review" && item;
  }, "Editing and saving should update the same event");
  await calendar.deleteItem(edited);
  Assert.equal(
    openedWindows.length,
    0,
    "Creating, reading, and editing should stay in the calendar window"
  );
});

add_task(async function test_dragToScheduleTimeRange() {
  const earlier = CalendarTestUtils.dayView.getHourBoxAt(window, 13);
  const later = CalendarTestUtils.dayView.getHourBoxAt(window, 14);
  earlier.scrollIntoView({ block: "center" });
  const hourHeight = later.getBoundingClientRect().height;
  const column = later.closest("calendar-event-column");
  EventUtils.synthesizeMouse(later, 20, hourHeight * 0.75, { type: "mousedown" }, window);
  EventUtils.synthesizeMouse(
    later,
    20,
    hourHeight * 0.25,
    { type: "mousemove", buttons: 1 },
    window
  );
  const preview = column.querySelector(".fgdragbox[dragging]");
  Assert.ok(
    BrowserTestUtils.isVisible(preview),
    "The selected block should appear during the drag"
  );
  Assert.lessOrEqual(
    Math.abs(preview.getBoundingClientRect().height - hourHeight / 2),
    2,
    "The upward selection should cover the half hour between the pointer and its anchor"
  );
  Assert.ok(
    !document.querySelector("#calendar-event-popover[open]"),
    "Dragging should keep the editor closed"
  );
  // No final mousemove is guaranteed before the button is released.
  EventUtils.synthesizeMouse(earlier, 20, hourHeight / 2, { type: "mouseup" }, window);
  const editor = await CalendarTestUtils.waitForEventPopover(window, "edit");
  const item = editor.querySelector("#calendar-event-popover-editor").contentWindow.calendarItem;
  Assert.deepEqual(
    [item.startDate.hour, item.startDate.minute, item.endDate.hour, item.endDate.minute],
    [13, 30, 14, 45],
    "An upward drag should start at the released time and end at the pressed time"
  );
  Assert.ok(BrowserTestUtils.isHidden(preview), "Releasing should clear the selection preview");
  const draftBlock = editor.trigger;
  Assert.ok(
    draftBlock?.classList.contains("calendar-draft-range") &&
      BrowserTestUtils.isVisible(draftBlock),
    "The editor should anchor to the provisional event on the calendar"
  );
  const bounds = draftBlock.getBoundingClientRect();
  Assert.lessOrEqual(
    Math.abs(bounds.top - earlier.getBoundingClientRect().top - hourHeight / 2),
    2,
    "The draft should begin at the selected half hour"
  );
  Assert.lessOrEqual(
    Math.abs(bounds.height - hourHeight * 1.25),
    2,
    "The draft block should represent the full 75-minute range"
  );
  const revisedEnd = item.endDate.clone();
  revisedEnd.minute += 15;
  const frame = editor.querySelector("#calendar-event-popover-editor").contentWindow;
  await CalendarTestUtils.items.setData(window, frame, { endtime: revisedEnd });
  EventUtils.synthesizeKey("KEY_Tab", {}, frame);
  await TestUtils.waitForCondition(
    () => Math.abs(editor.trigger.getBoundingClientRect().height - hourHeight * 1.5) <= 2,
    "Editing the end time should extend the provisional block to 90 minutes"
  );
  enterTitle(editor, "Selected time");
  await closePopover(editor, "#event-popover-save");
  const savedBox = await CalendarTestUtils.dayView.waitForEventBoxAt(window, 1);
  Assert.equal(
    savedBox.occurrence.title,
    "Selected time",
    "Saving should replace the draft with an event"
  );
  Assert.equal(
    savedBox.occurrence.endDate.compare(revisedEnd),
    0,
    "Save should use the edited end time"
  );
  Assert.ok(
    !column.querySelector(".calendar-draft-range"),
    "Saving should remove the provisional block"
  );
  await calendar.deleteItem(savedBox.occurrence);
});

add_task(async function test_dragWithUnavailableDefaultCalendar() {
  const composite = cal.view.getCompositeCalendar(window);
  const original = composite.defaultCalendar;
  const otherWritable = cal.manager.getCalendars().filter(c => c.id != calendar.id && !c.readOnly);
  const selected = CalendarTestUtils.createCalendar("Selected calendar", "memory");

  function dragHour(expectRange) {
    const hour = CalendarTestUtils.dayView.getHourBoxAt(window, 12);
    hour.scrollIntoView({ block: "center" });
    const height = hour.getBoundingClientRect().height;
    EventUtils.synthesizeMouse(hour, 15, height / 4, { type: "mousedown" }, window);
    EventUtils.synthesizeMouse(hour, 15, height * 0.75, { type: "mousemove", buttons: 1 }, window);
    const range = hour.closest("calendar-event-column").querySelector(".fgdragbox[dragging]");
    EventUtils.synthesizeMouse(hour, 15, height * 0.75, { type: "mouseup" }, window);
    Assert.equal(!!range, expectRange, "A time range should appear only if an event can be saved");
  }

  try {
    for (const c of otherWritable) {
      c.readOnly = true;
    }
    for (const reason of ["disabled", "readOnly"]) {
      selected.setProperty("disabled", reason == "disabled");
      selected.readOnly = reason == "readOnly";
      composite.defaultCalendar = selected;
      Assert.equal(
        window.getSelectedCalendar().id,
        selected.id,
        "An unavailable calendar is selected"
      );

      dragHour(true);
      const editor = await CalendarTestUtils.waitForEventPopover(window, "edit");
      const item = editor.querySelector("#calendar-event-popover-editor").contentWindow.calendarItem;
      Assert.equal(item.calendar.id, calendar.id, "The editor should use the writable calendar");
      enterTitle(editor, "From an unavailable calendar");
      await closePopover(editor, "#event-popover-save");
      const box = await CalendarTestUtils.dayView.waitForEventBoxAt(window, 1);
      const saved = await calendar.getItem(box.occurrence.id);
      Assert.equal(
        saved.title,
        "From an unavailable calendar",
        "Save should use the writable calendar"
      );
      Assert.equal(
        window.getSelectedCalendar().id,
        selected.id,
        "Using a fallback should preserve the selected calendar"
      );
      await calendar.deleteItem(saved);
    }

    // The inline-title editor writes immediately instead of opening a draft.
    await SpecialPowers.pushPrefEnv({ set: [["calendar.event.popover.enabled", false]] });
    try {
      dragHour(true);
      const box = await CalendarTestUtils.dayView.waitForEventBoxAt(window, 1);
      const saved = await calendar.getItem(box.occurrence.id);
      Assert.ok(saved, "The legacy drag should create its event in the writable calendar");
      await TestUtils.waitForCondition(() => box.isEditing, "The new title should be editable");
      EventUtils.synthesizeKey("KEY_Escape", {}, window);
      await calendar.deleteItem(saved);
    } finally {
      await SpecialPowers.popPrefEnv();
    }

    calendar.readOnly = true;
    dragHour(false);
    await TestUtils.waitForTick();
    Assert.ok(
      !document.querySelector("#calendar-event-popover[open]"),
      "No editor should open when every calendar is unavailable"
    );
  } finally {
    calendar.readOnly = false;
    for (const c of otherWritable) {
      c.readOnly = false;
    }
    composite.defaultCalendar = original;
    CalendarTestUtils.removeCalendar(selected);
  }
});

add_task(async function test_weekTimeSelection() {
  const originalDate = document.getElementById("day-view").selectedDay.clone();
  await CalendarTestUtils.setCalendarView(window, "week");
  const hour = CalendarTestUtils.weekView.getHourBoxAt(window, 3, 12);
  hour.scrollIntoView({ block: "center" });
  const height = hour.getBoundingClientRect().height;
  EventUtils.synthesizeMouse(hour, 12, height / 4, { type: "mousedown" }, window);
  EventUtils.synthesizeMouse(hour, 12, height * 0.75, { type: "mousemove", buttons: 1 }, window);
  const preview = hour.closest("calendar-event-column").querySelector(".fgdragbox");
  const label = preview.querySelector(".fgdragbox-range");
  Assert.ok(
    label && BrowserTestUtils.isVisible(label),
    "The week grid should show the time range on the selected block"
  );
  EventUtils.synthesizeKey("KEY_Escape", {}, window);
  EventUtils.synthesizeMouse(hour, 12, height * 0.75, { type: "mouseup" }, window);
  Assert.ok(BrowserTestUtils.isHidden(preview), "Escape should clear the selected block");
  Assert.ok(
    !document.querySelector("#calendar-event-popover[open]"),
    "Releasing after Escape should leave the editor closed"
  );

  const nextDay = CalendarTestUtils.weekView.getHourBoxAt(window, 4, 12);
  EventUtils.synthesizeMouse(hour, 12, height / 2, { type: "mousedown" }, window);
  EventUtils.synthesizeMouse(nextDay, 12, height / 4, { type: "mousemove", buttons: 1 }, window);
  EventUtils.synthesizeMouse(nextDay, 12, height / 4, { type: "mouseup" }, window);
  const editor = await CalendarTestUtils.waitForEventPopover(window, "edit");
  const event = editor.querySelector("#calendar-event-popover-editor").contentWindow.calendarItem;
  const startColumn = hour.closest("calendar-event-column");
  const endColumn = nextDay.closest("calendar-event-column");
  Assert.deepEqual(
    [
      event.startDate.day,
      event.startDate.hour,
      event.startDate.minute,
      event.endDate.day,
      event.endDate.hour,
      event.endDate.minute,
    ],
    [startColumn.date.day, 12, 30, endColumn.date.day, 12, 15],
    "Dragging across columns should use the dates and times from both days"
  );
  Assert.equal(
    document.querySelectorAll("#week-view .calendar-draft-range").length,
    2,
    "Both days should retain the provisional time range while editing"
  );
  const allDay = editor
    .querySelector("#calendar-event-popover-editor")
    .contentDocument.getElementById("event-all-day");
  click(allDay);
  Assert.ok(allDay.checked, "The event should now be all-day");
  Assert.ok(
    !document.querySelector("#week-view .calendar-draft-range"),
    "An all-day event should leave the timed grid"
  );
  click(editor.querySelector("#event-popover-close"));
  await closePopover(editor, "#event-popover-discard");
  Assert.ok(
    !document.querySelector("#week-view .calendar-draft-range"),
    "Dismissing a multi-day draft should clear both blocks"
  );

  // 23:57 and the next day's 00:03 both snap to the same midnight.
  const beforeMidnight = CalendarTestUtils.weekView.getHourBoxAt(window, 3, 23);
  const afterMidnight = CalendarTestUtils.weekView.getHourBoxAt(window, 4, 0);
  const midnight = endColumn.date.clone();
  midnight.isDate = false;
  for (const forward of [true, false]) {
    const from = forward ? beforeMidnight : afterMidnight;
    const to = forward ? afterMidnight : beforeMidnight;
    const pressY = from.getBoundingClientRect().height * (forward ? 0.95 : 0.05);
    const releaseY = to.getBoundingClientRect().height * (forward ? 0.05 : 0.95);
    CalendarTestUtils.scrollViewToTarget(from, !forward);
    EventUtils.synthesizeMouse(from, 15, pressY, { type: "mousedown" }, window);
    CalendarTestUtils.scrollViewToTarget(to, forward);
    EventUtils.synthesizeMouse(to, 15, releaseY, { type: "mousemove", buttons: 1 }, window);
    EventUtils.synthesizeMouse(to, 15, releaseY, { type: "mouseup" }, window);
    const draft = await CalendarTestUtils.waitForEventPopover(window, "edit");
    const item = draft.querySelector("#calendar-event-popover-editor").contentWindow.calendarItem;
    const start = midnight.clone();
    const end = midnight.clone();
    if (forward) {
      end.minute += 15;
    } else {
      start.minute -= 15;
    }
    Assert.equal(
      item.startDate.compare(start),
      0,
      "The selected quarter hour should start on the correct side of midnight"
    );
    Assert.equal(
      item.endDate.compare(end),
      0,
      "The selected quarter hour should end on the correct side of midnight"
    );
    await closePopover(draft, "#event-popover-close");
  }
  await CalendarTestUtils.setCalendarView(window, "day");
  await CalendarTestUtils.goToDate(
    window,
    originalDate.year,
    originalDate.month + 1,
    originalDate.day
  );
});

add_task(async function test_recurringOccurrenceAndReadOnlyEvent() {
  const series = new CalEvent();
  series.title = "Editorial stand-up";
  series.startDate = cal.createDateTime("20300607T100000Z");
  series.endDate = cal.createDateTime("20300607T103000Z");
  series.recurrenceInfo = new CalRecurrenceInfo(series);
  series.recurrenceInfo.appendRecurrenceItem(cal.createRecurrenceRule("RRULE:FREQ=DAILY;COUNT=3"));
  const stored = await calendar.addItem(series);
  const box = await CalendarTestUtils.dayView.waitForEventBoxAt(window, 1);
  const recurrenceId = box.occurrence.recurrenceId;
  CalendarTestUtils.scrollViewToTarget(box, true);
  click(box);
  let reader = await CalendarTestUtils.waitForEventPopover(window, "view");
  const menu = reader.querySelector("menupopup");
  const shown = BrowserTestUtils.waitForPopupEvent(menu, "shown");
  click(reader.querySelector(".menu-button"));
  await shown;
  await useEventSubdialog(
    reader,
    () => menu.activateItem(menu.querySelector("#deleteEvent")),
    "chrome://messenger/content/calendarPrompt.xhtml"
  );
  Assert.ok(await calendar.getItem(stored.id), "Canceling Delete should preserve the series");
  click(reader.querySelector("#edit"));
  const occurrenceAction = await BrowserTestUtils.waitForMutationCondition(
    document.documentElement,
    { subtree: true, childList: true, attributes: true, attributeFilter: ["open"] },
    () => document.querySelector("#calendar-event-popover[open] #event-popover-occurrence"),
    { msg: "Editing a recurring event should offer an in-window choice of scope" }
  );
  Assert.ok(
    BrowserTestUtils.isVisible(document.getElementById("event-popover-series")),
    "The series should be an explicit alternative"
  );
  click(occurrenceAction);
  const editor = await CalendarTestUtils.waitForEventPopover(window, "edit");
  enterTitle(editor, "Revised stand-up");
  await closePopover(editor, "#event-popover-save");
  const updated = await TestUtils.waitForCondition(async () => {
    const item = await calendar.getItem(stored.id);
    return item?.recurrenceInfo.getExceptionFor(recurrenceId)?.title == "Revised stand-up" && item;
  }, "Saving one occurrence should persist an exception");
  Assert.equal(
    updated.title,
    series.title,
    "Editing the occurrence should preserve the series title"
  );

  calendar.readOnly = true;
  const currentBox = await CalendarTestUtils.dayView.waitForEventBoxAt(window, 1);
  click(currentBox);
  reader = await CalendarTestUtils.waitForEventPopover(window, "view");
  Assert.equal(reader.querySelector(".calendar-dialog-title").textContent, "Revised stand-up");
  Assert.ok(
    BrowserTestUtils.isHidden(reader.querySelector("#edit")),
    "A read-only event should have no Edit action"
  );
  await closePopover(reader, ".close-button");
  calendar.readOnly = false;
  await calendar.deleteItem(updated);
  Assert.equal(
    openedWindows.length,
    0,
    "Choosing a recurrence scope and viewing read-only events should stay in the calendar window"
  );
});
