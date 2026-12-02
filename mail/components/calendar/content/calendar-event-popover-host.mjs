/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { EventPopoverEditor } from "chrome://calendar/content/calendar-event-popover.mjs";
import "./calendar-dialog.mjs"; // eslint-disable-line import-x/no-unassigned-import

// Each messenger window imports its own instance of this chrome module.
let active = null;

const triggerSelector = [
  "[data-event-id]",
  ".agenda-listitem-details",
  ".calendar-agenda-event",
  ".multiday-hour-box",
  "calendar-header-container",
  "calendar-month-day-box",
  "button",
  "toolbarbutton",
].join(",");

/**
 * Resolve the clicked event or time slot before the source event is loaded.
 * Keyboard commands may only have a selected item or a focused toolbar control.
 */
function findAnchor(args, trigger) {
  const target = trigger?.target ?? trigger;
  const explicit = target?.closest?.(triggerSelector);
  if (explicit?.getClientRects().length) {
    return explicit;
  }
  const item = args.calendarEvent;
  if (item.id) {
    let selector = `[data-event-id="${CSS.escape(item.id)}"]`;
    if (item.recurrenceId) {
      selector += `[data-recurrence-id="${item.recurrenceId.nativeTime}"]`;
    }
    const boxes = document.querySelectorAll(selector);
    for (const box of boxes) {
      if (
        box.occurrence?.calendar.id == item.calendar.id &&
        box.getClientRects().length
      ) {
        return box;
      }
    }
  }
  // macOS leaves buttons unfocused after a mouse click.
  if (args.mode == "new") {
    const selector = item.isTodo()
      ? "#sidePanelNewTask, #calendar-add-task-button, #todaypane-new-task-button"
      : "#sidePanelNewEvent, #calendarHeaderNewEvent";
    for (const button of document.querySelectorAll(selector)) {
      if (button.getClientRects().length) {
        return button;
      }
    }
  }
  const focused = document.activeElement?.closest(triggerSelector);
  return focused?.getClientRects().length ? focused : null;
}

/**
 * Chrome event listeners can receive the original target inside a child frame.
 * A DOM containment check stops at the child document's boundary.
 */
function isInsideDialog(dialog, target) {
  for (let element = target; element; element = element.ownerDocument?.defaultView?.frameElement) {
    if (dialog.contains(element)) {
      return true;
    }
  }
  return false;
}

/** Choose which calendar item will be passed into the native editor. */
function showOccurrenceChoice(dialog, content, event, openEditor) {
  window.MozXULElement.insertFTLIfNeeded("messenger/calendarDialog.ftl");
  const scope = document.createElement("section");
  scope.classList.add("event-popover-scope");
  scope.dataset.mode = "scope";
  const heading = document.createElement("h2");
  heading.id = "event-popover-scope-heading";
  document.l10n.setAttributes(heading, "calendar-event-prompt-edit-header");
  dialog.setAttribute("aria-labelledby", heading.id);
  const actions = document.createElement("div");
  actions.classList.add("event-popover-scope-actions");
  for (const [id, label, item] of [
    ["occurrence", "event-popover-this-event", event],
    ["series", "event-popover-all-events", event.parentItem],
  ]) {
    const button = document.createElement("button");
    button.id = "event-popover-" + id;
    button.classList.add("button");
    button.type = "button";
    document.l10n.setAttributes(button, label);
    button.addEventListener("click", () => openEditor(item), { once: true });
    actions.append(button);
  }
  scope.append(heading, actions);
  content.append(scope);
  return actions.firstElementChild;
}

/**
 * Mount one event surface and bind its lifetime to the current interaction.
 * Closing the reader while its source is loading also cancels that source route.
 *
 * @param {object} args - Native editor arguments from openEventDialog.
 * @param {Element|Event} [trigger] - The event, slot, or control being activated.
 */
export async function showEventPopover(args, trigger) {
  if (active) {
    if (
      active.args.mode == args.mode &&
      args.calendarEvent.id &&
      active.args.calendarEvent.hashId == args.calendarEvent.hashId
    ) {
      return;
    }
    if (!active.dismiss()) {
      return;
    }
  }

  const slot =
    args.calendarEvent.isEvent() &&
    args.mode == "new" &&
    trigger?.matches?.(".fgdragbox, .multiday-hour-box")
      ? trigger.closest("calendar-event-column")
      : null;
  const anchor = slot
    ? slot.hourBoxes[args.calendarEvent.startDate.getInTimezone(slot.date.timezone).hour]
    : findAnchor(args, trigger);
  const root = document.querySelector(".calendar-dialog-root");
  const view = args.popoverView;
  const dialog = document.createElement("dialog", {
    is: view ? "calendar-dialog" : "positioned-dialog",
  });
  dialog.id = view ? "calendarDialog" : "calendar-event-popover";
  dialog.dataset.eventPopover = "true";
  dialog.margin = 8;
  dialog.container =
    document.getElementById("tabmail-container") ?? document.documentElement;
  const content = document.createElement("div");
  let editing = false;
  const listeners = new AbortController();
  const { signal } = listeners;
  const previousFocus = document.activeElement;
  let draftSegments = [];
  function clearDraftRange() {
    for (const segment of draftSegments) {
      segment.remove();
    }
    draftSegments = [];
  }
  function updateDraftRange(start, end) {
    clearDraftRange();
    dialog.trigger = anchor;
    if (!start.isDate && !end.isDate) {
      for (const column of slot.calendarView.getEventColumns()) {
        const segment = column.showDraftRange(start, end);
        if (segment) {
          draftSegments.push(segment);
          if (column == slot || draftSegments.length == 1) {
            dialog.trigger = segment;
          }
        }
      }
    }
    dialog.requestPositionUpdate();
  }
  function finish(restoreFocus) {
    if (signal.aborted) {
      return;
    }
    listeners.abort();
    active = null;
    clearDraftRange();
    if (editing) {
      EventPopoverEditor.destroy(content);
    }
    dialog.close();
    dialog.remove();
    if (restoreFocus) {
      const focusTarget = anchor?.isConnected ? anchor : previousFocus;
      focusTarget?.focus({ preventScroll: true });
    }
  }
  function dismiss() {
    if (dialog.querySelector(".calendar-event-subdialog[open]")) {
      return false;
    }
    if (editing) {
      return EventPopoverEditor.cancel(content);
    }
    finish(true);
    return true;
  }
  active = { args, dismiss };
  dialog.addEventListener("close", () => finish(true), { once: true, signal });
  dialog.addEventListener(
    "cancel",
    (event) => {
      event.preventDefault();
      dismiss();
    },
    { signal }
  );
  document.addEventListener(
    "keydown",
    (event) => {
      if (
        event.key == "Escape" &&
        !event.defaultPrevented &&
        (event.target.ownerDocument == document || !isInsideDialog(dialog, event.target)) &&
        !dialog.querySelector(".calendar-event-subdialog[open]") &&
        !dialog.querySelector('menupopup[state="open"],panel[state="open"]')
      ) {
        event.preventDefault();
        dismiss();
      }
    },
    { signal }
  );
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (
        dialog.querySelector(".calendar-event-subdialog[open]") ||
        isInsideDialog(dialog, event.target) ||
        event.target.closest?.("menupopup,panel,.dialogOverlay")
      ) {
        return;
      }
      if (!editing || !EventPopoverEditor.isDirty(content)) {
        finish(false);
      }
    },
    { capture: true, signal }
  );
  document.getElementById("tabmail-tabs").addEventListener("TabSelect", dismiss, { signal });
  window.addEventListener(
    "beforeunload",
    (event) => {
      if (editing && EventPopoverEditor.isDirty(content)) {
        event.preventDefault();
      }
    },
    { signal }
  );
  root.append(dialog);

  if (view) {
    dialog.setCalendarEvent(args.calendarEvent, args.onOk);
    dialog.trigger = anchor;
    if (!(await dialog.show()) && !signal.aborted) {
      finish(true);
    }
    return;
  }

  content.id = "calendar-event-popover-content";
  dialog.append(content);
  dialog.trigger = anchor;
  const openEditor = (item) => {
    editing = true;
    dialog.setAttribute("aria-labelledby", "event-popover-heading");
    if (slot) {
      updateDraftRange(item.startDate, item.endDate);
    }
    EventPopoverEditor.open(
      content,
      { ...args, calendarEvent: item, onDraftRangeChange: slot ? updateDraftRange : undefined },
      {
        onClose: () => finish(true),
      }
    );
  };
  if (args.popoverChooseOccurrence) {
    const firstAction = showOccurrenceChoice(
      dialog,
      content,
      args.calendarEvent,
      openEditor
    );
    dialog.show();
    firstAction.focus();
  } else {
    openEditor(args.calendarEvent);
    dialog.show();
  }
}
