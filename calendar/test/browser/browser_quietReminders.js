/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const { cal } = ChromeUtils.importESModule("resource:///modules/calendar/calUtils.sys.mjs");
const { CalAlarm } = ChromeUtils.importESModule("resource:///modules/CalAlarm.sys.mjs");
const { CalEvent } = ChromeUtils.importESModule("resource:///modules/CalEvent.sys.mjs");
const { CalRecurrenceInfo } = ChromeUtils.importESModule(
  "resource:///modules/CalRecurrenceInfo.sys.mjs"
);
const { NotificationSounds } = ChromeUtils.importESModule(
  "resource:///modules/NotificationSounds.sys.mjs"
);
const { MockAlertsService } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MockAlertsService.sys.mjs"
);
const { sinon } = ChromeUtils.importESModule("resource://testing-common/Sinon.sys.mjs");
const alarmService = Cc["@mozilla.org/calendar/alarm-service;1"].getService(
  Ci.calIAlarmService
).wrappedJSObject;
const monitor = Cc["@mozilla.org/calendar/alarm-monitor;1"].getService(
  Ci.calIAlarmServiceObserver
).wrappedJSObject;

let sound;

add_setup(() => {
  sound = sinon.stub(NotificationSounds, "playCustomSound");
  registerCleanupFunction(() => sound.restore());
});

async function createReminder(calendar, title) {
  const item = new CalEvent();
  item.title = title;
  item.startDate = cal.dtz.now();
  item.startDate.day++;
  item.endDate = item.startDate.clone();
  item.endDate.hour++;
  const alarm = new CalAlarm();
  alarm.action = "DISPLAY";
  alarm.related = Ci.calIAlarm.ALARM_RELATED_START;
  alarm.offset = cal.createDuration("-PT5M");
  item.addAlarm(alarm);
  return calendar.addItem(item);
}

add_task(async function test_passiveDeliveryAndReminderActions() {
  const button = document.getElementById("calendar-reminders-button");
  const panel = document.getElementById("calendar-reminders-panel");
  const menu = document.getElementById("calendar-pending-reminders-menuitem");
  const count = () =>
    document.l10n.getAttributes(document.getElementById("calendar-reminders-label")).args.count;
  const status = document.getElementById("status-bar");
  const previouslyHidden = status.hidden;
  Assert.ok(button && panel, "The main mail window should have a reminder center");
  const calendar = CalendarTestUtils.createCalendar("Quiet reminders", "memory");
  sound.resetHistory();
  registerCleanupFunction(() => {
    status.hidden = previouslyHidden;
    panel.hidePopup();
    CalendarTestUtils.removeCalendar(calendar);
  });
  await SpecialPowers.pushPrefEnv({
    set: [["calendar.alarms.defaultsnoozelength", 12]],
  });
  const first = await createReminder(calendar, "Print review");
  const second = await createReminder(calendar, "Copy editing");
  await TestUtils.waitForCondition(() => !alarmService.isLoading, "The calendar should be ready");

  const field = document.querySelector("#unifiedToolbarContent global-search-bar");
  field.focus();
  Assert.equal(document.activeElement, field, "Mail search should own focus");
  alarmService.alarmFired(first, first.getAlarms()[0]);
  alarmService.alarmFired(second, second.getAlarms()[0]);
  await TestUtils.waitForCondition(
    () => BrowserTestUtils.isVisible(button),
    "Firing a reminder should reveal the inbox indicator"
  );
  Assert.equal(document.activeElement, field, "Reminders should leave the current field focused");
  Assert.equal(panel.state, "closed", "Reminders should wait for the user to open the panel");
  Assert.ok(
    !Services.wm.getMostRecentWindow("Calendar:AlarmWindow"),
    "Delivery should keep the manager closed"
  );
  Assert.equal(sound.callCount, 1, "A burst of reminders should play one sound");
  Assert.ok(
    sound.alwaysCalledWithExactly("chrome://calendar/content/sound.wav"),
    "The default sound should be preserved"
  );

  const openPanel = async () => {
    const shown = BrowserTestUtils.waitForPopupEvent(panel, "shown");
    EventUtils.synthesizeMouseAtCenter(button, {}, window);
    await shown;
  };
  Assert.equal(count(), 2, "The indicator should count both pending reminders");
  Assert.ok(!menu.disabled, "The Events and Tasks menu should offer the pending reminders");
  await openPanel();
  const titles = () =>
    Array.from(panel.querySelectorAll(".calendar-reminder-title"), el => el.textContent);
  Assert.deepEqual(
    titles().sort(),
    [second.title, first.title].sort(),
    "Both reminders should be available"
  );
  const hidden = BrowserTestUtils.waitForPopupEvent(panel, "hidden");
  EventUtils.synthesizeKey("KEY_Escape", {}, window);
  await hidden;
  status.hidden = true;
  Assert.ok(BrowserTestUtils.isHidden(button), "The indicator should follow the hidden status bar");
  const openedFromMenu = BrowserTestUtils.waitForPopupEvent(panel, "shown");
  menu.doCommand();
  await openedFromMenu;
  Assert.equal(titles().length, 2, "Closing the panel should acknowledge neither reminder");

  const row = title =>
    Array.from(panel.querySelectorAll(".calendar-reminder-row")).find(
      el => el.querySelector(".calendar-reminder-title").textContent == title
    );
  EventUtils.synthesizeMouseAtCenter(
    row(first.title).querySelector(".calendar-reminder-snooze"),
    {},
    window
  );
  const snoozed = await TestUtils.waitForCondition(async () => {
    const item = await calendar.getItem(first.id);
    return item.getProperty("X-MOZ-SNOOZE-TIME");
  }, "Snooze should persist the new alarm time");
  const secondsUntilAlarm = cal.createDateTime(snoozed).subtractDate(cal.dtz.now()).inSeconds;
  Assert.lessOrEqual(
    Math.abs(secondsUntilAlarm - 12 * 60),
    5,
    "Snooze should use the configured interval"
  );
  Assert.deepEqual(titles(), [second.title], "Snooze should leave the other reminder available");

  Assert.equal(count(), 1, "The indicator count should follow snoozing");
  const emptied = BrowserTestUtils.waitForPopupEvent(panel, "hidden");
  EventUtils.synthesizeMouseAtCenter(
    row(second.title).querySelector(".calendar-reminder-dismiss"),
    {},
    window
  );
  await emptied;
  await TestUtils.waitForCondition(async () => {
    const item = await calendar.getItem(second.id);
    return item.alarmLastAck;
  }, "Dismiss should persist the acknowledgement");
  status.hidden = previouslyHidden;
  Assert.ok(menu.disabled, "The menu should disable after the last reminder is handled");
  Assert.ok(BrowserTestUtils.isHidden(button), "The indicator should clear after the final action");
});

add_task(async function test_backgroundAlertOpensPendingReminders() {
  await SpecialPowers.pushPrefEnv({ set: [["alerts.useSystemBackend", true]] });
  const foreground = sinon.stub(monitor, "_isAppActive").returns(false);
  MockAlertsService.init();
  const calendar = CalendarTestUtils.createCalendar("Background delivery", "memory");
  const panel = document.getElementById("calendar-reminders-panel");
  registerCleanupFunction(() => {
    panel.hidePopup();
    foreground.restore();
    CalendarTestUtils.removeCalendar(calendar);
    MockAlertsService.cleanup();
  });
  const first = await createReminder(calendar, "Private meeting");
  const second = await createReminder(calendar, "Private follow-up");
  await TestUtils.waitForCondition(
    () => !alarmService.isLoading,
    "The background calendar should be ready"
  );
  const shown = MockAlertsService.promiseShown();
  for (const item of [first, second]) {
    alarmService.alarmFired(item, item.getAlarms()[0]);
  }
  await shown;
  const alert = MockAlertsService.alert;
  Assert.ok(alert.silent, "The desktop alert should leave sound to Thunderbird");
  Assert.ok(alert.textClickable, "The desktop alert should open pending reminders");
  const text = alert.title + alert.text;
  Assert.ok(
    !text.includes(first.title) && !text.includes(second.title),
    "The desktop alert should keep event titles private"
  );
  Assert.equal(panel.state, "closed", "Background delivery should keep the reminder panel closed");
  const displayed = BrowserTestUtils.waitForPopupEvent(panel, "shown");
  foreground.returns(true);
  MockAlertsService.clickAlert();
  await displayed;
  Assert.equal(
    panel.querySelectorAll(".calendar-reminder-row").length,
    2,
    "Clicking the desktop alert should show both pending reminders"
  );
  const hidden = BrowserTestUtils.waitForPopupEvent(panel, "hidden");
  await alarmService.dismissAlarm(first);
  await alarmService.dismissAlarm(second);
  await hidden;

  MockAlertsService.reset();
  foreground.returns(false);
  const third = await createReminder(calendar, "Release review");
  const nextAlert = MockAlertsService.promiseShown();
  alarmService.alarmFired(third, third.getAlarms()[0]);
  await nextAlert;
  const withdrawn = MockAlertsService.promiseClosed();
  await SpecialPowers.pushPrefEnv({ set: [["calendar.alarms.show", false]] });
  await withdrawn;
  Assert.equal(
    monitor.pendingAlarms.length,
    1,
    "Turning off visual alerts should withdraw the notification without dismissing the reminder"
  );
  await alarmService.dismissAlarm(third);
  foreground.returns(true);
});

add_task(async function test_noVisualAlertsKeepsSound() {
  await SpecialPowers.pushPrefEnv({ set: [["calendar.alarms.show", false]] });
  const calendar = CalendarTestUtils.createCalendar("Sound only", "memory");
  sound.resetHistory();
  registerCleanupFunction(() => {
    CalendarTestUtils.removeCalendar(calendar);
  });
  const item = await createReminder(calendar, "Sound only reminder");
  alarmService.alarmFired(item, item.getAlarms()[0]);
  await TestUtils.waitForCondition(() => sound.called, "Sound-only delivery should complete");
  Assert.equal(sound.callCount, 1, "Disabling visual alerts should preserve reminder sound");
  Assert.ok(
    BrowserTestUtils.isHidden(document.getElementById("calendar-reminders-button")),
    "Disabling visual alerts should keep the indicator hidden"
  );
  Assert.ok(
    !Services.wm.getMostRecentWindow("Calendar:AlarmWindow"),
    "Disabling visual alerts should keep the manager closed"
  );
  await alarmService.dismissAlarm(item);
});

add_task(async function test_providerRefreshAndRecurringReminders() {
  const calendar = CalendarTestUtils.createCalendar("Recurring reminders", "memory");
  const otherCalendar = CalendarTestUtils.createCalendar("Shared events", "memory");
  registerCleanupFunction(() => {
    CalendarTestUtils.removeCalendar(calendar);
    CalendarTestUtils.removeCalendar(otherCalendar);
  });
  await SpecialPowers.pushPrefEnv({ set: [["calendar.alarms.maxsoundsperminute", 20]] });
  const reminder = await createReminder(calendar, "Weekly print review");
  let master = reminder.clone();
  master.recurrenceInfo = new CalRecurrenceInfo(master);
  master.recurrenceInfo.appendRecurrenceItem(cal.createRecurrenceRule("RRULE:FREQ=WEEKLY;COUNT=2"));
  master = await calendar.modifyItem(master, reminder);
  const shared = await otherCalendar.addItem(reminder.clone());
  const later = master.startDate.clone();
  later.day += 7;
  const occurrences = [master.startDate, later].map(id =>
    master.recurrenceInfo.getOccurrenceFor(id)
  );
  await TestUtils.waitForCondition(() => !alarmService.isLoading, "Both calendars should be ready");
  const changed = () => TestUtils.topicObserved("calendar-pending-reminders-changed");
  sound.resetHistory();
  let update = changed();
  for (const item of [...occurrences, shared]) {
    monitor.onAlarm(item, item.getAlarms()[0]);
  }
  await update;
  Assert.equal(monitor.pendingAlarms.length, 3, "Calendar and occurrence IDs should be distinct");
  Assert.equal(sound.callCount, 1, "All three deliveries should share one sound");

  const first = occurrences[0];
  const alarm = first.getAlarms()[0];
  update = changed();
  monitor.onRemoveAlarmsByItem(first);
  monitor.onAlarm(first, alarm.clone());
  await update;
  Assert.equal(sound.callCount, 1, "An equivalent alert in the same refresh should remain quiet");

  const loading = sinon.stub(alarmService, "isCalendarLoading");
  loading.withArgs(calendar.id).returns(true);
  try {
    update = changed();
    monitor.onRemoveAlarmsByItem(first);
    await update;
    update = changed();
    monitor.onAlarm(first, alarm.clone());
    await update;
    Assert.equal(sound.callCount, 1, "A provider refresh across turns should remain quiet");

    update = changed();
    monitor.onRemoveAlarmsByItem(shared);
    await update;
    update = changed();
    monitor.onAlarm(shared, shared.getAlarms()[0]);
    await update;
    Assert.equal(
      sound.callCount,
      2,
      "A different loading calendar must not silence a new delivery"
    );
  } finally {
    loading.restore();
  }

  update = changed();
  monitor.onRemoveAlarmsByItem(master);
  await update;
  Assert.deepEqual(
    monitor.pendingAlarms.map(({ item }) => item.hashId),
    [shared.hashId],
    "Removing a recurring series should preserve the same UID in another calendar"
  );
  update = changed();
  monitor.onRemoveAlarmsByCalendar(otherCalendar);
  await update;
  Assert.equal(
    monitor.pendingAlarms.length,
    0,
    "Unregistering the calendar should clear its reminders"
  );
});
