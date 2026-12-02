/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* exported renderTaskCollections */

const foldedTaskCalendars = new Set();

/**
 * Group visible tasks by their calendar, in calendar list order.
 *
 * @param {object} ui - The task workspace render context.
 * @returns {HTMLElement} The collection index for the current surface.
 */
function renderTaskCollections(ui) {
  const root = ui.el("div", "task-collections");
  root.classList.toggle("task-collections-sidebar", ui.sidebar);
  if (!ui.items.length) {
    root.append(ui.empty());
    return root;
  }

  const groups = Map.groupBy(ui.items, item => item.calendar.id);
  const order = new Map(cal.view.calendarSortOrder.map((id, index) => [id, index]));
  const calendarIds = [...groups.keys()].sort((a, b) => {
    return (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity);
  });

  for (const id of calendarIds) {
    const items = groups.get(id);
    const calendar = items[0].calendar;
    const collection = ui.el(ui.sidebar ? "details" : "section", "task-collection");
    const cssId = cal.view.formatStringForCSSRule(id);
    collection.style.setProperty(
      "--collection-color",
      `var(--calendar-${cssId}-backcolor, var(--desk-accent))`
    );
    const header = ui.el(ui.sidebar ? "summary" : "header", "task-collection-header");
    const mark = ui.el("span", "task-collection-mark");
    mark.setAttribute("aria-hidden", "true");
    const name = ui.el(ui.sidebar ? "span" : "h2", "task-collection-name", calendar.name);
    const count = ui.el("span", "task-collection-count");
    ui.label(count, "tasks-collections-count", { count: items.length });
    header.append(mark, name, count);

    if (ui.sidebar) {
      collection.open = !foldedTaskCalendars.has(id);
      collection.addEventListener("toggle", () => {
        // Opening a newly rendered group also schedules a toggle event.
        if (collection.isConnected) {
          if (collection.open) {
            foldedTaskCalendars.delete(id);
          } else {
            foldedTaskCalendars.add(id);
          }
        }
      });
    }

    const list = ui.el("ul", "task-collection-list");
    for (const task of items) {
      const listItem = ui.el("li", "task-collection-item");
      const row = ui.row(task);
      const period = ui.period(task);
      if (task.dueDate && period !== "done") {
        const date = ui.el("span", "task-collection-due");
        date.dataset.period = period;
        if (period === "overdue") {
          ui.label(date, "tasks-collections-overdue", { date: ui.date(task) });
        } else if (period === "today" || period === "tomorrow") {
          ui.label(date, `tasks-collections-${period}`);
        } else {
          date.textContent = ui.date(task);
        }
        row.append(date);
      }
      listItem.append(row);
      list.append(listItem);
    }
    collection.append(header, list);
    root.append(collection);
  }
  return root;
}
