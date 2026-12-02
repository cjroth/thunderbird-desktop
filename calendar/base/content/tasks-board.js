// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.

/**
 * Present the filtered tasks as status lanes. The Today Pane puts ongoing
 * work first and uses a stacked checklist suited to its narrow viewport.
 *
 * @param {object} ui - Shared native task layout and editing services.
 * @returns {HTMLElement}
 */
function renderTaskBoard(ui) {
  const board = ui.el("div", "tasks-board");
  board.classList.toggle("tasks-board-sidebar", ui.sidebar);
  if (!ui.items.length) {
    board.append(ui.empty());
    return board;
  }

  const lanes = ui.el("div", "tasks-board-lanes");
  const groups = Object.groupBy(ui.items, taskBoardStatus);
  const showCalendar = !ui.sidebar && new Set(ui.items.map(item => item.calendar.id)).size > 1;
  const order = ui.sidebar ? ["active", "todo", "done"] : ["todo", "active", "done"];
  if (groups.cancelled) {
    order.push("cancelled");
  }
  const itemsByCard = new WeakMap();
  for (const status of order) {
    const items = groups[status] || [];
    if (ui.sidebar && !items.length) {
      continue;
    }
    const lane = ui.el("section", "tasks-board-lane");
    lane.dataset.status = status;
    const header = ui.el("div", "tasks-board-heading");
    const glyph = ui.el("span", "tasks-board-status-glyph");
    glyph.setAttribute("aria-hidden", "true");
    const title = ui.el("h2", "tasks-board-heading-title");
    ui.label(title, "tasks-board-" + status);
    const count = ui.el("span", "tasks-board-count");
    ui.label(count, "tasks-board-count", { count: items.length });
    header.append(glyph, title, count);
    lane.append(header);

    const list = ui.el("ul", "tasks-board-cards");
    for (const item of items) {
      const card = taskBoardCard(ui, item, status, showCalendar);
      itemsByCard.set(card, item);
      list.append(card);
    }
    if (!items.length) {
      const empty = ui.el("p", "tasks-board-lane-empty");
      ui.label(empty, "tasks-board-lane-empty");
      lane.append(empty);
    }
    lane.append(list);
    lanes.append(lane);
  }
  board.append(lanes);
  if (!ui.sidebar) {
    taskBoardEnableDrag(ui, lanes, itemsByCard);
  }
  return board;
}

/**
 * Some providers record partial progress without setting an explicit status.
 *
 * @param {calITodo} item
 * @returns {string}
 */
function taskBoardStatus(item) {
  if (item.status == "CANCELLED") {
    return "cancelled";
  }
  if (item.isCompleted) {
    return "done";
  }
  return item.status == "IN-PROCESS" || item.percentComplete > 0 ? "active" : "todo";
}

/**
 * @param {object} ui
 * @param {calITodo} item
 * @param {string} status
 * @param {boolean} showCalendar - Distinguish tasks from multiple calendars.
 * @returns {HTMLElement}
 */
function taskBoardCard(ui, item, status, showCalendar) {
  const card = ui.el("li", "tasks-board-card");
  const row = ui.row(item);
  card.append(row);
  const meta = ui.el("div", "tasks-board-meta");
  if (item.dueDate && status != "done" && status != "cancelled") {
    const period = ui.period(item);
    const due = ui.el("span", "tasks-board-date");
    due.dataset.period = period;
    const dateId = ["overdue", "today", "tomorrow"].includes(period) ? period : "due";
    ui.label(due, "tasks-board-" + dateId, { date: ui.date(item) });
    meta.append(due);
  }
  if (showCalendar && item.calendar.name) {
    meta.append(ui.el("span", "tasks-board-calendar", item.calendar.name));
  }
  if (meta.childElementCount) {
    row.append(meta);
  }
  const canEdit = ui.canEdit(item);
  const control = canEdit ? taskBoardStatusMenu(ui, item, status) : null;
  if (control) {
    card.draggable = !ui.sidebar;
    row.append(control);
  }
  if (status == "active" && item.percentComplete > 0) {
    const amount = ui.el("span", "tasks-board-progress");
    ui.label(amount, "tasks-board-progress", { fraction: item.percentComplete / 100 });
    // The current progress is also the visible label for the status menu.
    (control || row).append(amount);
  }
  return card;
}

/**
 * @param {object} ui
 * @param {calITodo} item
 * @param {string} status
 * @returns {HTMLElement}
 */
function taskBoardStatusMenu(ui, item, status) {
  const control = ui.el("span", "tasks-board-status-menu");
  const select = ui.el("select", "tasks-board-status-select");
  ui.label(select, "tasks-board-change-status", { task: item.title || "" });
  const statuses = ["todo", "active", "done"];
  if (status == "cancelled") {
    statuses.push("cancelled");
  }
  for (const value of statuses) {
    const option = ui.el("option");
    option.value = value;
    option.disabled = value == "cancelled";
    ui.label(option, "tasks-board-" + value);
    select.append(option);
  }
  select.value = status;
  select.addEventListener("change", () => {
    taskBoardMove(ui, item, select.value);
  });
  control.append(select);
  return control;
}

/**
 * @param {object} ui
 * @param {calITodo} item
 * @param {string} status
 */
function taskBoardMove(ui, item, status) {
  if (status == "active") {
    ui.setProgress(item, 0, "IN-PROCESS");
  } else {
    ui.setProgress(item, status == "done" ? 100 : 0);
  }
}

/**
 * A drop only accepts a writable card from this board in this window. No
 * external drag payload is interpreted as a task or command.
 *
 * @param {object} ui
 * @param {HTMLElement} lanes
 * @param {WeakMap<HTMLElement, calITodo>} itemsByCard
 */
function taskBoardEnableDrag(ui, lanes, itemsByCard) {
  let draggedItem;
  let targetLane;
  function setTarget(lane) {
    if (targetLane != lane) {
      targetLane?.classList.remove("tasks-board-drop-target");
      targetLane = lane;
      lane?.classList.add("tasks-board-drop-target");
    }
  }
  function eligibleLane(event) {
    const lane = event.target.closest(".tasks-board-lane");
    return draggedItem &&
      lane &&
      lane.dataset.status != "cancelled" &&
      lane.dataset.status != taskBoardStatus(draggedItem)
      ? lane
      : null;
  }
  lanes.addEventListener("dragstart", event => {
    const card = event.target.closest(".tasks-board-card");
    if (!card?.draggable) {
      return;
    }
    draggedItem = itemsByCard.get(card);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-thunderbird-task-board", "");
  });
  lanes.addEventListener("dragover", event => {
    const lane = eligibleLane(event);
    setTarget(lane);
    if (lane) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    }
  });
  lanes.addEventListener("dragleave", event => {
    if (!lanes.contains(event.relatedTarget)) {
      setTarget(null);
    }
  });
  lanes.addEventListener("drop", event => {
    const lane = eligibleLane(event);
    if (lane) {
      event.preventDefault();
      taskBoardMove(ui, draggedItem, lane.dataset.status);
    }
    draggedItem = null;
    setTarget(null);
  });
  lanes.addEventListener("dragend", () => {
    draggedItem = null;
    setTarget(null);
  });
}
