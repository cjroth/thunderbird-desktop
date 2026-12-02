// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.

/* globals cal, doTransaction, modifyEventWithDialog */

var taskWorkspace = {
  preference: "calendar.tasks.layout",
  views: new Map([
    ["daybook", "renderTaskDaybook"],
    ["board", "renderTaskBoard"],
    ["collections", "renderTaskCollections"],
    ["table", null],
  ]),
  surfaces: [],
  scripts: { cal, doTransaction, modifyEventWithDialog, console },

  /** Connect both presentations to the existing filtered calendar task models. */
  init() {
    for (const control of document.querySelectorAll(".task-date-disclosure, .task-more-filters")) {
      control.addEventListener("click", () => {
        control.ariaExpanded = control.ariaExpanded != "true";
      });
    }
    const picker = document.querySelector(".task-layout-picker");
    const select = document.querySelector(".task-layout-select");
    for (const layout of this.views.keys()) {
      const button = this.el("button", "task-layout-choice");
      button.type = "button";
      button.dataset.layout = layout;
      this.label(button, "tasks-layout-" + layout);
      picker.append(button);
      const option = this.el("option");
      option.value = layout;
      this.label(option, "tasks-layout-" + layout);
      select.append(option);
    }
    picker.addEventListener("click", event => {
      const choice = event.target.closest(".task-layout-choice");
      if (choice) {
        Services.prefs.setStringPref(this.preference, choice.dataset.layout);
      }
    });
    select.addEventListener("change", () => {
      Services.prefs.setStringPref(this.preference, select.value);
    });
    for (const host of document.querySelectorAll(".task-presentation")) {
      const tree = host.nextElementSibling;
      const surface = { host, tree, sidebar: host.classList.contains("task-presentation-sidebar") };
      this.surfaces.push(surface);
      tree.addEventListener("task-items-changed", () => this.schedule(surface));
      host.addEventListener("contextmenu", event => {
        const row = event.target.closest(".task-entry");
        const selection = tree.view?.selection;
        if (!selection) {
          return;
        }
        if (row) {
          row.querySelector(".task-open").focus({ preventScroll: true });
          selection.select(tree.mHash2Index[row.dataset.key]);
        } else {
          selection.clearSelection();
        }
        event.preventDefault();
        document
          .getElementById("taskitem-context-menu")
          .openPopupAtScreen(event.screenX, event.screenY, true, event);
      });
      // A space can be loaded in the background before its first layout.
      const observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          this.schedule(surface);
        }
      });
      observer.observe(host);
      window.addEventListener("unload", () => observer.disconnect(), { once: true });
    }
    const updateLayout = () => this.updateLayout();
    Services.prefs.addObserver(this.preference, updateLayout);
    window.addEventListener(
      "unload",
      () => Services.prefs.removeObserver(this.preference, updateLayout),
      { once: true }
    );
    this.updateLayout();
  },

  el(tag, className, text) {
    const element = document.createElementNS("http://www.w3.org/1999/xhtml", tag);
    if (className) {
      element.classList.add(className);
    }
    if (text != null) {
      element.textContent = text;
    }
    return element;
  },

  label(element, id, args) {
    document.l10n.setAttributes(element, id, args);
  },

  updateLayout() {
    const value = Services.prefs.getStringPref(this.preference, "daybook");
    this.layout = this.views.has(value) ? value : "daybook";
    for (const button of document.querySelectorAll(".task-layout-choice")) {
      button.setAttribute("aria-pressed", button.dataset.layout == this.layout);
    }
    document.querySelector(".task-layout-select").value = this.layout;
    for (const surface of this.surfaces) {
      const table = this.layout == "table";
      surface.host.parentElement.classList.toggle("task-visual-layout", !table);
      surface.host.hidden = table;
      surface.tree.inert = !table;
      if (table) {
        surface.host.replaceChildren();
      }
      this.schedule(surface);
    }
  },

  refresh() {
    this.surfaces.forEach(surface => this.schedule(surface));
  },

  schedule(surface) {
    if (surface.pending) {
      return;
    }
    surface.pending = requestAnimationFrame(() => {
      surface.pending = null;
      this.render(surface);
    });
  },

  render({ host, tree, sidebar }) {
    const items = tree.mTaskArray || [];
    if (!sidebar) {
      this.label(document.querySelector(".task-workspace-count"), "tasks-workspace-count", {
        count: items.length,
      });
    }
    if (host.hidden || !host.clientWidth) {
      return;
    }

    const functionName = this.views.get(this.layout);
    if (!this.scripts[functionName]) {
      Services.scriptloader.loadSubScript(
        "chrome://calendar/content/tasks-" + this.layout + ".js",
        this.scripts
      );
    }
    const today = cal.dtz.now();
    today.isDate = true;
    const tomorrow = today.clone();
    tomorrow.day++;
    const localDate = item => item.dueDate?.getInTimezone(cal.dtz.defaultTimezone);
    const ui = {
      items,
      sidebar,
      el: this.el,
      label: this.label,
      date: item => {
        const due = localDate(item);
        if (!due) {
          return "";
        }
        return due.year == today.year
          ? cal.dtz.formatter.formatDateWithoutYear(due)
          : cal.dtz.formatter.formatDateShort(due);
      },
      period: item => {
        if (item.isCompleted) {
          return "done";
        }
        const date = localDate(item);
        if (!date) {
          return "unscheduled";
        }
        const day = date.clone();
        day.isDate = true;
        const comparison = day.compare(today);
        if (comparison < 0) {
          return "overdue";
        }
        if (comparison == 0) {
          return "today";
        }
        return day.compare(tomorrow) == 0 ? "tomorrow" : "later";
      },
      resolve: item => tree.mTaskArray[tree.mHash2Index[item.hashId]],
      canEdit: item =>
        !item.recurrenceInfo &&
        cal.acl.isCalendarWritable(item.calendar) &&
        cal.acl.userCanModifyItem(item) &&
        !cal.itip.isInvitation(item),
      setProgress: (item, percentage, status) => {
        const latest = ui.resolve(item);
        if (!latest || !ui.canEdit(latest)) {
          return;
        }
        const next = latest.clone();
        next.isCompleted = percentage == 100;
        if (!next.isCompleted) {
          next.percentComplete = percentage;
          next.status = status || "NEEDS-ACTION";
        }
        doTransaction("modify", next, next.calendar, latest, null);
      },
      row: item => this.row(item, ui),
      empty: () => {
        const empty = this.el("div", "task-empty");
        const symbol = this.el("span", "task-empty-symbol");
        symbol.setAttribute("aria-hidden", "true");
        const message = this.el("p");
        this.label(message, sidebar ? "tasks-sidebar-empty" : "tasks-workspace-empty");
        empty.append(symbol, message);
        return empty;
      },
    };
    const active = document.activeElement;
    const previousRow = active.closest(".task-entry");
    const activeControl = previousRow && host.contains(previousRow) && active.classList[0];
    const previousIndex =
      activeControl && [...host.querySelectorAll(".task-entry")].indexOf(previousRow);
    host.replaceChildren(this.scripts[functionName](ui));
    if (activeControl) {
      const rows = host.querySelectorAll(".task-entry");
      const row =
        host.querySelector('.task-entry[data-key="' + CSS.escape(previousRow.dataset.key) + '"]') ||
        rows[Math.min(previousIndex, rows.length - 1)];
      (
        row?.querySelector("." + CSS.escape(activeControl)) ||
        row?.querySelector(".task-open") ||
        (sidebar
          ? document.querySelector(".today-task-scope")
          : document.querySelector('.task-layout-choice[aria-pressed="true"]'))
      ).focus({ preventScroll: true });
    }
  },

  row(item, ui) {
    const row = this.el("div", "task-entry");
    row.dataset.key = item.hashId;
    row.classList.toggle("task-done", item.isCompleted);
    const check = this.el("button", "task-check");
    check.type = "button";
    check.setAttribute("role", "checkbox");
    check.setAttribute("aria-checked", item.isCompleted);
    check.disabled = !ui.canEdit(item);
    this.label(check, "tasks-toggle-completed", { title: item.title || "" });
    check.addEventListener("click", () => {
      const latest = ui.resolve(item);
      if (latest) {
        ui.setProgress(latest, latest.isCompleted ? 0 : 100);
      }
    });
    const open = this.el("button", "task-open");
    open.type = "button";
    const name = this.el("span", "task-name", item.title);
    if (!item.title) {
      this.label(name, "event-untitled");
    }
    open.append(name);
    open.addEventListener("click", () => {
      const latest = ui.resolve(item);
      if (latest) {
        if (!this.scripts.showTaskInspector) {
          Services.scriptloader.loadSubScript(
            "chrome://calendar/content/tasks-inspector.js",
            this.scripts
          );
        }
        this.scripts.showTaskInspector(latest, open, ui);
      }
    });
    row.append(check, open);
    return row;
  },
};
