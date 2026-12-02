/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

var { cal } = ChromeUtils.importESModule("resource:///modules/calendar/calUtils.sys.mjs");

/* exported gCalendarStatusFeedback */

/**
 * This code might change soon if we support Thunderbird's activity manager.
 * NOTE: The naming "Meteors" is historical.
 */
var gCalendarStatusFeedback = {
  mCalendarStep: 0,
  mCalendarCount: 0,
  mWindow: null,
  mStatusText: null,
  mStatusBar: null,
  mStatusProgressPanel: null,
  mThrobber: null,
  mProgressMode: Ci.calIStatusObserver.NO_PROGRESS,
  mCurIndex: 0,
  mInitialized: false,
  mCalendars: {},

  QueryInterface: ChromeUtils.generateQI(["calIStatusObserver"]),

  initialize(aWindow) {
    if (!this.mInitialized) {
      this.mWindow = aWindow;
      this.mStatusText = this.mWindow.document.getElementById("statusText");
      this.mStatusBar = this.mWindow.document.getElementById("statusbar-icon");
      this.mStatusProgressPanel = this.mWindow.document.getElementById("statusbar-progresspanel");
      this.mThrobber = this.mWindow.document.getElementById("navigator-throbber");
      this.mInitialized = true;
    }
  },

  /**
   * @param {string} status - Fluent string ID to show in the status bar. An
   *  empty string clears the status bar.
   * @param {?object} args - Arguments to pass to the fluent string.
   */
  _showStatusString(status, args) {
    if (status) {
      document.l10n.setAttributes(this.mStatusText, status, args);
    } else {
      delete this.mStatusText.dataset.l10nId;
      this.mStatusText.setAttribute("label", "");
    }
  },

  get spinning() {
    return this.mProgressMode;
  },

  startMeteors(aProgressMode, aCalendarCount) {
    if (aProgressMode != Ci.calIStatusObserver.NO_PROGRESS) {
      if (!this.mInitialized) {
        console.error("StatusObserver has not been initialized!");
        return;
      }
      this.mCalendars = {};
      this.mCurIndex = 0;
      if (aCalendarCount) {
        this.mCalendarCount = this.mCalendarCount + aCalendarCount;
        this.mCalendarStep = Math.trunc(100 / this.mCalendarCount);
      }
      this.mProgressMode = aProgressMode;
      this.mStatusProgressPanel.hidden = false;
      if (this.mProgressMode == Ci.calIStatusObserver.DETERMINED_PROGRESS) {
        this.mStatusBar.value = 0;
        this._showStatusString("getting-calendar-info-common");
      }
      if (this.mThrobber) {
        this.mThrobber.setAttribute("busy", true);
      }
    }
  },

  stopMeteors() {
    if (!this.mInitialized) {
      return;
    }
    if (this.spinning != Ci.calIStatusObserver.NO_PROGRESS) {
      this.mProgressMode = Ci.calIStatusObserver.NO_PROGRESS;
      this.mStatusProgressPanel.hidden = true;
      this.mStatusBar.value = 0;
      this.mCalendarCount = 0;
      this._showStatusString("");
      if (this.mThrobber) {
        this.mThrobber.setAttribute("busy", false);
      }
    }
  },

  calendarCompleted(aCalendar) {
    if (!this.mInitialized) {
      return;
    }
    if (this.spinning != Ci.calIStatusObserver.NO_PROGRESS) {
      if (this.spinning == Ci.calIStatusObserver.DETERMINED_PROGRESS) {
        if (!this.mCalendars[aCalendar.id] || this.mCalendars[aCalendar.id] === undefined) {
          this.mCalendars[aCalendar.id] = true;
          this.mStatusBar.value = parseInt(this.mStatusBar.value, 10) + this.mCalendarStep;
          this.mCurIndex++;
          this._showStatusString("getting-calendar-info-detail", {
            index: this.mCurIndex,
            total: this.mCalendarCount,
          });
        }
      }
      if (this.mThrobber) {
        this.mThrobber.setAttribute("busy", true);
      }
    }
  },
};

/* exported CalendarReminderPanel */
/* import-globals-from item-editing/calendar-item-editing.js */

/** The user-initiated view of pending DISPLAY reminders in a mail window. */
var CalendarReminderPanel = {
  init() {
    this.button = document.getElementById("calendar-reminders-button");
    if (!this.button) {
      // The status feedback script is also loaded by standalone calendar editors.
      return;
    }
    this.panel = document.getElementById("calendar-reminders-panel");
    this.list = document.getElementById("calendar-reminders-list");
    this.monitor = Cc["@mozilla.org/calendar/alarm-monitor;1"].getService(
      Ci.calIAlarmServiceObserver
    ).wrappedJSObject;
    this.button.addEventListener("click", () => this.open());
    this.panel.addEventListener("popupshown", () => {
      this.button.setAttribute("aria-expanded", "true");
      document.getElementById("calendar-reminders-heading").focus();
    });
    this.panel.addEventListener("popuphidden", () => {
      this.button.setAttribute("aria-expanded", "false");
      this.list.replaceChildren();
    });
    document
      .getElementById("calendar-reminders-manage")
      .addEventListener("click", () => {
        this.panel.hidePopup();
        this.monitor.openAlarmWindow();
      });
    Services.obs.addObserver(this, "calendar-pending-reminders-changed");
    Services.prefs.addObserver("calendar.alarms.show", this);
    this.observe();
    window.addEventListener(
      "unload",
      () => {
        Services.obs.removeObserver(this, "calendar-pending-reminders-changed");
        Services.prefs.removeObserver("calendar.alarms.show", this);
      },
      { once: true }
    );
  },

  observe() {
    const reminders = this.monitor.pendingAlarms;
    this.button.hidden =
      !reminders.length ||
      !Services.prefs.getBoolPref("calendar.alarms.show", true);
    document.getElementById("calendar-pending-reminders-menuitem").disabled =
      !reminders.length;
    document.l10n.setAttributes(
      document.getElementById("calendar-reminders-label"),
      "alarm-window-title-label",
      { count: reminders.length }
    );
    if (this.panel.state == "open" || this.panel.state == "showing") {
      if (reminders.length) {
        this.render(reminders);
      } else {
        const restoreFocus = this.panel.contains(document.activeElement);
        this.panel.hidePopup();
        if (restoreFocus) {
          const today = document.getElementById(
            "calendar-status-todaypane-button"
          );
          (today.getBoundingClientRect().width
            ? today
            : this.getAnchor()
          ).focus();
        }
      }
    }
  },

  getAnchor() {
    if (this.button.getBoundingClientRect().width) {
      return this.button;
    }
    const menu = document.getElementById("button-appmenu");
    return menu?.getBoundingClientRect().width
      ? menu
      : document.documentElement;
  },

  open() {
    if (this.panel.state != "closed") {
      return;
    }
    const reminders = this.monitor.pendingAlarms;
    if (!reminders.length) {
      return;
    }
    this.render(reminders);
    const anchor = this.getAnchor();
    this.panel.openPopup(
      anchor,
      anchor == this.button ? "before_end" : "after_end"
    );
  },

  render(reminders) {
    const focused = document.activeElement;
    const oldRow = focused?.closest(".calendar-reminder-row");
    const oldRows = Array.from(this.list.children);
    const oldIndex = oldRows.indexOf(oldRow);
    // Pending entries arrive in display order and retain their identity until
    // the alarm is removed. Only change those rows so focus and scroll survive.
    const newEntries = new Set(reminders);
    for (const row of oldRows) {
      if (!newEntries.delete(row.reminder)) {
        row.remove();
      }
    }
    const pref = Services.prefs.getIntPref(
      "calendar.alarms.defaultsnoozelength",
      5
    );
    const minutes = pref > 0 ? pref : 5;
    for (const reminder of newEntries) {
      const row = this.createRow(reminder.item, reminder.alarm, minutes);
      row.reminder = reminder;
      this.list.append(row);
    }
    if (oldIndex >= 0 && !oldRow.isConnected) {
      const next =
        this.list.children[Math.min(oldIndex, this.list.children.length - 1)];
      const matchingControl = next.querySelector("." + focused.classList[0]);
      (matchingControl?.disabled
        ? next.querySelector(".calendar-reminder-title")
        : matchingControl
      )?.focus();
    }
  },

  get alarmService() {
    return Cc["@mozilla.org/calendar/alarm-service;1"].getService(
      Ci.calIAlarmService
    ).wrappedJSObject;
  },

  createRow(item, alarm, minutes) {
    const row = document.createElement("li");
    row.className = "calendar-reminder-row";
    const title = document.createElement("button");
    title.type = "button";
    title.className = "calendar-reminder-title";
    title.dir = "auto";
    if (item.title) {
      title.textContent = item.title;
    } else {
      document.l10n.setAttributes(title, "event-untitled");
    }
    title.addEventListener("click", () => {
      this.panel.hidePopup();
      openEventDialogForViewing(item, this.getAnchor());
    });

    const time = document.createElement("span");
    time.className = "calendar-reminder-time";
    const start =
      item[cal.dtz.startDateProp(item)] ||
      item[cal.dtz.endDateProp(item)] ||
      alarm.alarmDate;
    if (start) {
      const local = start.getInTimezone(cal.dtz.defaultTimezone);
      time.textContent = start.isDate
        ? cal.dtz.formatter.formatDate(local)
        : cal.dtz.formatter.formatDateTime(local);
    }

    const snooze = document.createElement("button");
    snooze.type = "button";
    snooze.className = "calendar-reminder-snooze";
    snooze.disabled =
      !cal.acl.isCalendarWritable(item.calendar) ||
      !cal.acl.userCanModifyItem(item);
    document.l10n.setAttributes(
      snooze,
      snooze.disabled
        ? "calendar-reminders-readonly-snooze"
        : "calendar-reminders-snooze",
      { minutes }
    );
    row.append(title, time, snooze);
    snooze.addEventListener("click", () => {
      const now = cal.dtz.now().getInTimezone(cal.dtz.UTC);
      const limit = now.clone();
      limit.month += Ci.calIAlarmService.MAX_SNOOZE_MONTHS;
      if (minutes * 60 > limit.subtractDate(now).inSeconds) {
        this.panel.hidePopup();
        this.monitor.openAlarmWindow();
        return;
      }
      const duration = cal.createDuration();
      duration.inSeconds = minutes * 60;
      this.alarmService.snoozeAlarm(item, alarm, duration);
    });
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.className = "calendar-reminder-dismiss";
    document.l10n.setAttributes(dismiss, "calendar-reminders-dismiss");
    dismiss.addEventListener("click", () =>
      this.alarmService.dismissAlarm(item, alarm)
    );
    row.append(dismiss);
    return row;
  },
};

window.addEventListener(
  "DOMContentLoaded",
  () => CalendarReminderPanel.init(),
  { once: true }
);
