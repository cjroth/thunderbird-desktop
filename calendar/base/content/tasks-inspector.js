/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* exported showTaskInspector */
/* import-globals-from item-editing/calendar-item-editing.js */

/**
 * Opens an anchored task summary with a title editor for writable solo tasks.
 *
 * @param {calITodo} item - The task selected in the list.
 * @param {HTMLElement} anchor - The task button that opened the panel.
 * @param {object} ui - Task access and localized presentation helpers.
 */
function showTaskInspector(item, anchor, ui) {
  const doc = anchor.ownerDocument;
  const taskList = anchor.closest(".task-presentation");
  let returnToTask = false;
  doc.querySelector(".tasks-inspector-panel")?.hidePopup();
  const panel = doc.createXULElement("panel");
  panel.classList.add("tasks-inspector-panel");
  panel.setAttribute("type", "arrow");
  panel.setAttribute("role", "dialog");
  ui.label(panel, "tasks-inspector-dialog");

  const content = ui.el("div", "tasks-inspector-content");
  const header = ui.el("div", "tasks-inspector-header");
  const calendar = ui.el("span", "tasks-inspector-calendar", item.calendar.name);
  calendar.style.setProperty("--task-calendar-color", item.calendar.getProperty("color"));
  const close = ui.el("button", "tasks-inspector-close");
  ui.label(close, "tasks-inspector-close");
  close.addEventListener("click", () => {
    returnToTask = true;
    panel.hidePopup();
  });
  header.append(calendar, close);

  const titleLine = ui.el("div", "tasks-inspector-title-line");
  const title = ui.el("h2", "tasks-inspector-title", item.title);
  if (!item.title) {
    ui.label(title, "tasks-inspector-untitled");
  }
  title.tabIndex = -1;
  const rename = ui.el("button", "tasks-inspector-rename");
  ui.label(rename, "tasks-inspector-rename");
  const input = ui.el("input", "tasks-inspector-input");
  ui.label(input, "tasks-inspector-input");
  let originalTitle = item.title || "";
  input.value = originalTitle;
  input.hidden = true;
  rename.hidden = !canRename(item);
  titleLine.append(title, input, rename);

  const body = ui.el("div", "tasks-inspector-body");
  const dates = ui.el("dl", "tasks-inspector-dates");
  for (const [field, label] of [
    [item.entryDate, "tasks-inspector-starts"],
    [item.dueDate, "tasks-inspector-due"],
    [item.completedDate, "tasks-inspector-completed"],
  ]) {
    if (field) {
      const dt = ui.el("dt");
      ui.label(dt, label);
      const local = field.getInTimezone(cal.dtz.defaultTimezone);
      const value = local.isDate
        ? cal.dtz.formatter.formatDate(local)
        : cal.dtz.formatter.formatDateTime(local);
      dates.append(dt, ui.el("dd", null, value));
    }
  }
  if (dates.childElementCount) {
    body.append(dates);
  }
  if (item.descriptionText) {
    body.append(ui.el("p", "tasks-inspector-notes", item.descriptionText));
  }

  const status = ui.el("p", "tasks-inspector-status");
  status.setAttribute("role", "alert");
  status.hidden = true;
  const footer = ui.el("div", "tasks-inspector-actions");
  const openEditor = ui.el("button", "tasks-inspector-open");
  const save = ui.el("button", "tasks-inspector-save");
  ui.label(save, "tasks-inspector-save");
  footer.append(openEditor, save);
  content.append(header, titleLine, body, status, footer);
  panel.append(content);
  doc.getElementById("mainPopupSet").append(panel);

  function canRename(task) {
    // Use the native editor when an edit requires a scope or scheduling choice.
    return (
      ui.canEdit(task) &&
      !task.recurrenceInfo &&
      !task.recurrenceId &&
      !task.organizer &&
      !task.getAttendees().length &&
      !cal.item.findWindow(task)
    );
  }

  function updateActions() {
    const dirty = !input.hidden && input.value.trim() != originalTitle;
    save.hidden = input.hidden;
    save.disabled = !dirty || !input.value.trim();
    openEditor.disabled = dirty && !input.value.trim();
    ui.label(openEditor, dirty ? "tasks-inspector-save-and-open" : "tasks-inspector-full");
  }

  function report(message, args) {
    status.hidden = false;
    ui.label(status, message, args);
  }

  async function finish(advanced) {
    let current = ui.resolve(item);
    if (!current) {
      report("tasks-inspector-missing");
      return;
    }
    const value = input.value.trim();
    if (!input.hidden && value != originalTitle) {
      if (!value || !canRename(current)) {
        report("tasks-inspector-unavailable");
        return;
      }
      if ((current.title || "") != originalTitle) {
        originalTitle = current.title || "";
        report("tasks-inspector-conflict", { title: originalTitle });
        updateActions();
        return;
      }
      const replacement = current.clone();
      replacement.title = value;
      input.disabled = true;
      openEditor.disabled = true;
      save.disabled = true;
      try {
        await doTransaction("modify", replacement, current.calendar, current, {
          onTransactionComplete(savedItem) {
            current = savedItem;
          },
        });
      } catch (error) {
        console.error("Could not save the task title", error);
        report("tasks-inspector-save-error");
        input.disabled = false;
        updateActions();
        input.focus();
        return;
      }
    }
    returnToTask = !advanced;
    panel.hidePopup();
    if (advanced) {
      modifyEventWithDialog(current, true, null, undefined, anchor);
    }
  }

  rename.addEventListener("click", () => {
    title.hidden = true;
    rename.hidden = true;
    input.hidden = false;
    updateActions();
    input.focus();
    input.select();
  });
  input.addEventListener("input", updateActions);
  input.addEventListener("keydown", event => {
    if (event.key == "Enter" && !event.isComposing && !save.disabled) {
      event.preventDefault();
      finish(false);
    }
  });
  openEditor.addEventListener("click", () => finish(true));
  save.addEventListener("click", () => finish(false));
  panel.addEventListener("popupshown", () => title.focus(), { once: true });
  panel.addEventListener("keydown", event => {
    if (event.key == "Escape") {
      returnToTask = true;
    }
  });
  panel.addEventListener(
    "popuphidden",
    () => {
      panel.remove();
      if (returnToTask && !anchor.isConnected) {
        const row = taskList.querySelector(
          '.task-entry[data-key="' + doc.defaultView.CSS.escape(item.hashId) + '"] .task-open'
        );
        const layout = ui.sidebar
          ? ".task-layout-select"
          : '.task-layout-choice[aria-pressed="true"]';
        (row || doc.querySelector(layout)).focus({ preventScroll: true });
      }
    },
    { once: true }
  );
  updateActions();
  // Task rows are replaced when a calendar provider updates the list. Anchor
  // to the row's bounds so a refresh does not dismiss an unsaved title edit.
  const rect = anchor.getBoundingClientRect();
  const win = doc.defaultView;
  panel.openPopupAtScreenRect(
    "after_start",
    win.mozInnerScreenX + rect.x,
    win.mozInnerScreenY + rect.y,
    rect.width,
    rect.height
  );
}
