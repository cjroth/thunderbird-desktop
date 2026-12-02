/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* exported renderTaskDaybook */

/**
 * Groups the visible tasks by due date for the Tasks space or Today Pane.
 *
 * @param {object} ui - Task data, native row actions, and presentation helpers.
 * @returns {HTMLElement} The agenda for the active filter.
 */
function renderTaskDaybook(ui) {
  const root = ui.el("div", "task-daybook");
  root.classList.toggle("daybook-sidebar", ui.sidebar);
  if (!ui.items.length) {
    root.append(ui.empty());
    return root;
  }

  const periods = ["today", "overdue", "tomorrow", "later", "unscheduled", "done", "cancelled"];
  const groups = Map.groupBy(ui.items, item =>
    item.status == "CANCELLED" ? "cancelled" : ui.period(item)
  );
  const hasMultipleCalendars = new Set(ui.items.map(item => item.calendar.id)).size > 1;
  const formatter = cal.dtz.formatter;

  for (const period of periods) {
    const group = groups.get(period);
    if (!group) {
      continue;
    }
    const isSingleDay = period == "today" || period == "tomorrow";
    const isDated = isSingleDay || period == "overdue" || period == "later";
    const section = ui.el("section", "daybook-section");
    section.dataset.period = period;
    section.classList.toggle("daybook-dated", isDated);

    const heading = ui.el("div", "daybook-heading");
    const title = ui.el("h2", "daybook-period");
    ui.label(title, "tasks-daybook-" + period);
    heading.append(title);
    if (isSingleDay) {
      const due = group[0].dueDate.getInTimezone(cal.dtz.defaultTimezone);
      const dateText = ui.sidebar
        ? formatter.formatDateWithoutYear(due)
        : formatter.formatDateLongWithoutYear(due);
      heading.append(ui.el("span", "daybook-heading-date", dateText));
    }

    const list = ui.el("ul", "daybook-entries");
    group.sort(
      (a, b) =>
        (a.dueDate?.nativeTime ?? Number.MAX_SAFE_INTEGER) -
        (b.dueDate?.nativeTime ?? Number.MAX_SAFE_INTEGER)
    );
    for (const item of group) {
      const entry = ui.el("li", "daybook-item");
      const row = ui.row(item);
      if (isDated) {
        const date = item.dueDate.getInTimezone(cal.dtz.defaultTimezone);
        const deadline = ui.el("span", "daybook-due", isSingleDay ? formatter.formatTime(date) : ui.date(item));
        deadline.title = formatter.formatDateTime(date);
        row.append(deadline);
      }
      if (hasMultipleCalendars && !ui.sidebar) {
        const calendarName = ui.el("span", "daybook-calendar", item.calendar.name);
        calendarName.style.setProperty("--daybook-calendar-color", item.calendar.getProperty("color"));
        row.append(calendarName);
      }
      entry.append(row);
      list.append(entry);
    }
    section.append(heading, list);
    root.append(section);
  }
  return root;
}
