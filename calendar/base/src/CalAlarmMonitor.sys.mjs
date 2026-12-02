/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";
import { cal } from "resource:///modules/calendar/calUtils.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  CalEvent: "resource:///modules/CalEvent.sys.mjs",
  NotificationSounds: "resource:///modules/NotificationSounds.sys.mjs",
});
ChromeUtils.defineLazyGetter(
  lazy,
  "l10n",
  () => new Localization(["calendar/calendar-alarms.ftl"], true)
);

const REMINDER_ALERT_NAME = "calendar-pending-reminders";

const AlertNotification = Components.Constructor(
  "@mozilla.org/alert-notification;1",
  "nsIAlertNotification",
  "initWithObject"
);

function peekAlarmWindow() {
  return Services.wm.getMostRecentWindow("Calendar:AlarmWindow");
}

/**
 * Owns the pending DISPLAY reminders for all main windows. Sound and alert
 * delivery happen here once, independently of how many windows are open.
 */
export function CalAlarmMonitor() {
  this.wrappedJSObject = this;
  this._pending = new Map();
  this._announced = new Map();

  Services.obs.addObserver(this, "alarm-service-startup");
  Services.obs.addObserver(this, "alarm-service-shutdown");
  Services.prefs.addObserver("calendar.alarms.show", this);
}

var calAlarmMonitorClassID = Components.ID("{4b7ae030-ed79-11d9-8cd6-0800200c9a66}");
var calAlarmMonitorInterfaces = [Ci.nsIObserver, Ci.calIAlarmServiceObserver];
CalAlarmMonitor.prototype = {
  /** @returns {{item: calIItemBase, alarm: calIAlarm}[]} A snapshot of the pending reminders. */
  get pendingAlarms() {
    return [...this._pending.values()];
  },

  // This is a work-around for the fact that there is a delay between when
  // we call openWindow and when it appears via getMostRecentWindow.  If an
  // alarm is fired in that time-frame, it will actually end up in another window.
  mWindowOpening: null,

  classID: calAlarmMonitorClassID,
  QueryInterface: cal.generateQI(["nsIObserver", "calIAlarmServiceObserver"]),
  classInfo: cal.generateCI({
    contractID: "@mozilla.org/calendar/alarm-monitor;1",
    classDescription: "Calendar Alarm Monitor",
    classID: calAlarmMonitorClassID,
    interfaces: calAlarmMonitorInterfaces,
    flags: Ci.nsIClassInfo.SINGLETON,
  }),

  /**
   * nsIObserver
   */
  observe(aSubject, aTopic, aData) {
    if (aTopic == "nsPref:changed") {
      if (
        !Services.prefs.getBoolPref("calendar.alarms.show", true) ||
        (aData == "calendar.alarms.showDialog" && Services.prefs.getBoolPref(aData, false))
      ) {
        this._closeReminderAlert();
      }
      return;
    }
    const alarmService = Cc["@mozilla.org/calendar/alarm-service;1"].getService(
      Ci.calIAlarmService
    );
    switch (aTopic) {
      case "alarm-service-startup":
        alarmService.addObserver(this);
        break;
      case "alarm-service-shutdown":
        alarmService.removeObserver(this);
        this._removeAlarms(() => true);
        break;
    }
  },

  /**
   * calIAlarmServiceObserver
   * Gets called when an alarm has fired. Depending on type of alarm, an
   * observer could bring up a dialog or play a sound.
   *
   * @param {calIItemBase} aItem
   * @param {calIAlarm} aAlarm
   */
  onAlarm(aItem, aAlarm) {
    if (aAlarm.action != "DISPLAY") {
      // This monitor only looks for DISPLAY alarms.
      return;
    }

    // hashId includes the calendar and recurrence ID. An occurrence can have
    // several distinct DISPLAY alarms, including multiple relative offsets.
    const key = aItem.hashId + "\n" + aAlarm.icalString;
    if (this._pending.has(key)) {
      return;
    }
    this._pending.set(key, { item: aItem, alarm: aAlarm });
    if (!this.mWindowOpening) {
      peekAlarmWindow()?.addWidgetFor(aItem, aAlarm);
    }
    this._scheduleUpdate();
  },

  /** Coalesce changes while a provider removes and re-adds its alarms. */
  _scheduleUpdate() {
    if (this._updateScheduled || Services.startup.shuttingDown) {
      return;
    }
    this._updateScheduled = true;
    Services.tm.dispatchToMainThread(() => {
      this._updateScheduled = false;
      this._deliverChanges();
    });
  },

  _deliverChanges() {
    Services.obs.notifyObservers(null, "calendar-pending-reminders-changed");
    // A provider reload can straddle multiple turns. Retain its delivery
    // history until it finishes, even when its pending list briefly empties.
    const service = Cc["@mozilla.org/calendar/alarm-service;1"].getService(
      Ci.calIAlarmService
    ).wrappedJSObject;
    for (const [key, calendarId] of this._announced) {
      if (!this._pending.has(key) && !service.isCalendarLoading(calendarId)) {
        this._announced.delete(key);
      }
    }
    if (!this._pending.size && !this._announced.size) {
      this._closeReminderAlert();
      return;
    }
    let newReminders = false;
    for (const [key, { item }] of this._pending) {
      if (!this._announced.has(key)) {
        this._announced.set(key, item.calendar.id);
        newReminders = true;
      }
    }
    if (!newReminders) {
      return;
    }
    this._playSound();
    if (!Services.prefs.getBoolPref("calendar.alarms.show", true)) {
      return;
    }
    if (Services.prefs.getBoolPref("calendar.alarms.showDialog", false)) {
      this.openAlarmWindow();
    } else if (!this._isAppActive()) {
      this._showReminderAlert();
    }
  },

  _isAppActive() {
    return !!Services.focus.activeWindow;
  },

  _playSound() {
    if (!Services.prefs.getBoolPref("calendar.alarms.playsound", true)) {
      return;
    }
    const now = Date.now();
    if (!this.mLastAlarmSoundDate || now - this.mLastAlarmSoundDate >= 60000) {
      this.mAlarmSoundCount = 0;
      this.mLastAlarmSoundDate = now;
    }
    if (
      this.mAlarmSoundCount >= Services.prefs.getIntPref("calendar.alarms.maxsoundsperminute", 5)
    ) {
      return;
    }
    this.mAlarmSoundCount++;
    const soundURL =
      Services.prefs.getIntPref("calendar.alarms.soundType", 0) == 0
        ? "chrome://calendar/content/sound.wav"
        : Services.prefs.getStringPref("calendar.alarms.soundURL", null);
    lazy.NotificationSounds.playCustomSound(soundURL);
  },

  _showReminderAlert() {
    // When native alerts are unavailable or disabled, the reminder remains
    // in Thunderbird. A XUL notification fallback would open another window.
    const alerts = Cc["@mozilla.org/system-alerts-service;1"];
    if (
      this._reminderAlert ||
      !alerts ||
      !Services.prefs.getBoolPref("alerts.useSystemBackend", true)
    ) {
      return;
    }
    const [title, text] = lazy.l10n.formatValuesSync([
      "calendar-reminder-notification-title",
      "calendar-reminder-notification-body",
    ]);
    const alert = new AlertNotification({
      name: REMINDER_ALERT_NAME,
      imageURL: AppConstants.platform == "macosx" ? "" : "chrome://branding/content/icon48.png",
      title,
      text,
      silent: true,
      textClickable: true,
    });
    this._reminderAlert = alert;
    try {
      alerts.getService(Ci.nsIAlertsService).showAlertWithCallbacks(alert, {
        QueryInterface: ChromeUtils.generateQI(["nsIAlertCallbacks"]),
        onAlertClick: () => {
          if (!this._pending.size || this._reminderAlert != alert) {
            return;
          }
          const win = Services.wm.getMostRecentWindow("mail:3pane");
          if (win) {
            win.focus();
            win.CalendarReminderPanel.open();
          } else {
            cal.window.goToCalendar(mainWindow => mainWindow.CalendarReminderPanel.open());
          }
        },
        onAlertFinished: () => {
          if (this._reminderAlert == alert) {
            this._reminderAlert = null;
          }
        },
      });
    } catch (error) {
      this._reminderAlert = null;
      console.warn("Unable to display calendar reminder notification", error);
    }
  },

  _closeReminderAlert() {
    if (this._reminderAlert) {
      this._reminderAlert = null;
      Cc["@mozilla.org/system-alerts-service;1"]
        .getService(Ci.nsIAlertsService)
        .closeAlert(REMINDER_ALERT_NAME);
    }
  },

  /** Opens the full reminder manager on request or in opt-in dialog mode. */
  openAlarmWindow() {
    if (!this._pending.size || (this.mWindowOpening && !this.mWindowOpening.closed)) {
      return;
    }
    const win = peekAlarmWindow();
    if (win) {
      win.focus();
      return;
    }
    this.mWindowOpening = Services.ww.openWindow(
      null,
      "chrome://calendar/content/calendar-alarm-dialog.xhtml",
      "_blank",
      "chrome,dialog=yes,all,resizable",
      this
    );
  },

  /**
   * @see {calIAlarmServiceObserver}
   * @param {calIItemBase} item - The item to notify about.
   */
  onNotification(item) {
    // Don't notify about canceled events.
    if (item.status == "CANCELLED") {
      return;
    }
    // Don't notify if you declined this event invitation.
    if (
      (item instanceof lazy.CalEvent || item instanceof Ci.calIEvent) &&
      item.calendar instanceof Ci.calISchedulingSupport &&
      item.calendar.isInvitation(item) &&
      item.calendar.getInvitedAttendee(item)?.participationStatus == "DECLINED"
    ) {
      return;
    }

    const alert = new AlertNotification({
      name: item.id,
      // Don't add an icon on macOS, the app icon is already shown.
      imageURL: AppConstants.platform == "macosx" ? "" : "chrome://branding/content/icon48.png",
      title: item.title,
      text: item.getProperty("description"),
      textClickable: true,
    });
    const alertsService = Cc["@mozilla.org/alerts-service;1"].getService(Ci.nsIAlertsService);
    alertsService.showAlertWithCallbacks(alert, {
      QueryInterface: ChromeUtils.generateQI(["nsIAlertCallbacks"]),
      onAlertClick(_action) {
        cal.window.getCalendarWindow()?.openEventDialogForViewing(item);
      },
      onAlertFinished() {},
    });
  },

  window_onLoad() {
    const calAlarmWindow = this.mWindowOpening;
    this.mWindowOpening = null;
    if (this._pending.size) {
      for (const { item, alarm } of this._pending.values()) {
        calAlarmWindow.addWidgetFor(item, alarm);
      }
    } else {
      // Uh oh, it seems the alarms were removed even before the window
      // finished loading. Looks like we can close it again
      calAlarmWindow.closeIfEmpty();
    }
  },

  onRemoveAlarmsByItem(aItem) {
    this._removeAlarms(
      item =>
        item.hashId == aItem.hashId ||
        (aItem.parentItem === aItem && item.parentItem.hashId == aItem.hashId)
    );
  },

  onRemoveAlarmsByCalendar(calendar) {
    this._removeAlarms(item => item.calendar.id == calendar.id);
  },

  _removeAlarms(matches) {
    const calAlarmWindow = peekAlarmWindow();
    for (const [key, { item, alarm }] of this._pending) {
      if (matches(item)) {
        this._pending.delete(key);
        calAlarmWindow?.removeWidgetFor?.(item, alarm);
        this._scheduleUpdate();
      }
    }
  },

  onAlarmsLoaded() {
    // the alarm dialog won't close while alarms are loading, check again now
    const calAlarmWindow = peekAlarmWindow();
    if (calAlarmWindow && !this._pending.size) {
      calAlarmWindow.closeIfEmpty();
    }
    if (this._announced.size) {
      this._scheduleUpdate();
    }
  },
};
