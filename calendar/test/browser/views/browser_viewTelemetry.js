/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests the collection of telemetry when calendar views are initialized.
 */

const { cal } = ChromeUtils.importESModule("resource:///modules/calendar/calUtils.sys.mjs");

const expectedTelemetryValue = {};

function checkTelemetry(itemToAdd) {
  if (itemToAdd) {
    expectedTelemetryValue[itemToAdd] = 1;
    Assert.deepEqual(
      Glean.calendar.viewInitialized.testGetValue(),
      expectedTelemetryValue,
      `${itemToAdd} should have been recorded`
    );
  } else {
    Assert.deepEqual(
      Glean.calendar.viewInitialized.testGetValue(),
      expectedTelemetryValue,
      "no changes expected"
    );
  }
}

add_setup(async function () {
  // Mochitests can begin before delayed startup has finished loading Calendar.
  // Wait for its deactivator to be ready before enabling the test calendar.
  await window.delayedStartupPromise;

  // No views should have been initialized at the start of the test.
  checkTelemetry();

  cal.manager.getCalendars()[0].setProperty("disabled", false);
  checkTelemetry("agenda");
});

add_task(async function testTodayPane() {
  const pane = document.getElementById("today-pane-panel");
  if (pane.collapsed) {
    const toggle = document.getElementById("calendar-status-todaypane-button");
    EventUtils.synthesizeMouseAtCenter(toggle, {}, window);
    registerCleanupFunction(() => EventUtils.synthesizeMouseAtCenter(toggle, {}, window));
  }

  const todayHeader = document.getElementById("today-pane-header");
  Assert.ok(BrowserTestUtils.isVisible(todayHeader), "The Today Pane picker should be visible");
  Assert.ok(!todayHeader.disabled, "Mail should offer all Today Pane views");
  Assert.equal(todayHeader.value, "events", "The agenda should be selected");

  const newEvent = document.getElementById("todaypane-new-event-button");
  await CalendarTestUtils.selectTodayPaneView(window, "both");
  Assert.equal(todayHeader.value, "both", "Both sections should be selected");
  Assert.ok(BrowserTestUtils.isVisible(newEvent), "A new event should be available");
  checkTelemetry("unifinder-todo-tree");

  await CalendarTestUtils.selectTodayPaneView(window, "tasks");
  Assert.equal(todayHeader.value, "tasks", "Tasks should be selected");
  Assert.ok(BrowserTestUtils.isHidden(newEvent), "Tasks should hide the new event button");
  checkTelemetry();

  await CalendarTestUtils.selectTodayPaneView(window, "events");
  Assert.equal(todayHeader.value, "events", "The agenda should be selected");
  Assert.ok(BrowserTestUtils.isVisible(newEvent), "A new event should be available");
  checkTelemetry();
});

add_task(async function testCalendarTab() {
  // Week view is this default view when starting a new profile.
  await CalendarTestUtils.setCalendarView(window, "week");
  checkTelemetry("week-view");

  await CalendarTestUtils.setCalendarView(window, "day");
  checkTelemetry("day-view");

  await CalendarTestUtils.setCalendarView(window, "week");
  checkTelemetry();

  await CalendarTestUtils.setCalendarView(window, "multiweek");
  checkTelemetry("multiweek-view");

  await CalendarTestUtils.setCalendarView(window, "month");
  checkTelemetry("month-view");

  await CalendarTestUtils.setCalendarView(window, "day");
  checkTelemetry();

  await CalendarTestUtils.closeCalendarTab(window);
});

add_task(async function testTasksTab() {
  await CalendarTestUtils.openTasksTab(window);
  checkTelemetry("calendar-task-tree");

  EventUtils.synthesizeMouseAtCenter(document.getElementById("opt_next7days_filter"), {}, window);
  checkTelemetry();

  EventUtils.synthesizeMouseAtCenter(document.getElementById("opt_all_filter"), {}, window);
  checkTelemetry();

  await CalendarTestUtils.closeTasksTab(window);
});

add_task(async function testSwitchTabs() {
  await CalendarTestUtils.openCalendarTab(window);
  await CalendarTestUtils.openTasksTab(window);

  const tabmail = document.getElementById("tabmail");
  tabmail.switchToTab(0);
  checkTelemetry();

  tabmail.switchToTab(1);
  checkTelemetry();

  tabmail.switchToTab(2);
  checkTelemetry();

  tabmail.closeOtherTabs(0);
  checkTelemetry();

  await CalendarTestUtils.closeCalendarTab(window);
  await CalendarTestUtils.closeTasksTab(window);
});
