/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { sinon } = ChromeUtils.importESModule("resource://testing-common/Sinon.sys.mjs");
const { cal } = ChromeUtils.importESModule("resource:///modules/calendar/calUtils.sys.mjs");
const { CalTodo } = ChromeUtils.importESModule("resource:///modules/CalTodo.sys.mjs");

async function addTask(calendar, title, properties = {}) {
  const task = new CalTodo();
  task.title = title;
  Object.assign(task, properties);
  return calendar.addItem(task);
}

function waitForTasks(presentation, check, msg) {
  return BrowserTestUtils.waitForMutationCondition(
    presentation,
    { childList: true, subtree: true, attributes: true },
    check,
    { msg }
  );
}

const layoutSelectors = {
  board: ".tasks-board",
  daybook: ".task-daybook",
  collections: ".task-collections",
};

function taskNames(container) {
  return [...container.querySelectorAll(".task-name")].map(name => name.textContent).sort();
}

add_task(async function test_layoutTabsMatchInbox() {
  await SpecialPowers.pushPrefEnv({ set: [["calendar.tasks.layout", "daybook"]] });
  const mail = document.getElementById("tabmail").currentAbout3Pane.document;
  function appearance(button) {
    const win = button.ownerDocument.defaultView;
    const style = win.getComputedStyle(button);
    const underline = win.getComputedStyle(button, "::after");
    return {
      color: style.color,
      font: style.font,
      height: style.minBlockSize,
      padding: style.padding,
      margin: style.margin,
      underline: underline.borderBlockEnd,
      inset: underline.insetBlockEnd,
    };
  }
  const mailTabs = mail.querySelector(".mail-scopes");
  const pressed = appearance(mailTabs.querySelector('[aria-pressed="true"]'));
  const idle = appearance(mailTabs.querySelector('[aria-pressed="false"]'));
  await CalendarTestUtils.openTasksTab(window);
  const picker = document.querySelector(".task-layout-picker");
  const agenda = picker.querySelector('[data-layout="daybook"]');
  const board = picker.querySelector('[data-layout="board"]');
  Assert.deepEqual(appearance(agenda), pressed, "The selected layout should match the Inbox tab");
  Assert.deepEqual(appearance(board), idle, "Inactive layouts should match inactive Inbox tabs");
  board.focus();
  EventUtils.synthesizeKey(" ", {}, window);
  await TestUtils.waitForCondition(() => board.ariaPressed == "true", "Select Board using Space");
  Assert.equal(agenda.ariaPressed, "false");
  Assert.equal(document.activeElement, board, "Switching layouts should preserve keyboard focus");
  await CalendarTestUtils.closeTasksTab(window);
});

add_task(async function test_layoutsAndStatus() {
  await SpecialPowers.pushPrefEnv({ set: [["calendar.tasks.layout", "daybook"]] });
  const calendar = CalendarTestUtils.createCalendar("Editorial", "memory");
  registerCleanupFunction(() => CalendarTestUtils.removeCalendar(calendar));
  await CalendarTestUtils.openTasksTab(window);

  const space = document.getElementById("calendar-task-box");
  const presentation = space.querySelector(".task-presentation");
  const all = document.getElementById("opt_all_filter");
  const oldFilter = document.getElementById("task-tree-filtergroup").value || "all";
  registerCleanupFunction(() => window.taskViewUpdate(oldFilter));
  EventUtils.synthesizeMouseAtCenter(all, {}, window);

  const tree = document.getElementById("calendar-task-tree");
  await TestUtils.waitForCondition(
    () => tree.isInitialized && !Object.keys(tree.mPendingRefreshJobs).length,
    "The calendar's initial task snapshot should finish before new tasks are added"
  );
  const proofreading = await addTask(calendar, "Proof the printed guide");
  await addTask(calendar, "Review the new illustration", { percentComplete: 40 });
  const bothTitles = ["Proof the printed guide", "Review the new illustration"];
  await waitForTasks(presentation, () => taskNames(presentation).length == 2, "Show both tasks");
  Assert.deepEqual(taskNames(presentation), bothTitles, "Daybook should show the calendar's tasks");

  for (const layout of ["collections", "board"]) {
    const button = space.querySelector(`.task-layout-picker [data-layout="${layout}"]`);
    EventUtils.synthesizeMouseAtCenter(button, {}, window);
    await waitForTasks(
      presentation,
      () => presentation.querySelector(layoutSelectors[layout]),
      layout
    );
    Assert.deepEqual(
      taskNames(presentation),
      bothTitles,
      "Switching layouts should preserve tasks"
    );
  }

  const lane = status => presentation.querySelector(`.tasks-board-lane[data-status="${status}"]`);
  Assert.deepEqual(
    taskNames(lane("active")),
    ["Review the new illustration"],
    "Partial completion without an explicit status should appear in progress"
  );
  const move = lane("todo").querySelector(".tasks-board-status-select");
  move.value = "active";
  move.dispatchEvent(new Event("change", { bubbles: true }));
  await waitForTasks(presentation, () => taskNames(lane("active")).length == 2, "Start the task");
  const started = await calendar.getItem(proofreading.id);
  Assert.equal(started.status, "IN-PROCESS", "Starting work should be saved in the calendar");
  Assert.equal(started.percentComplete, 0, "Starting work should preserve zero percent progress");

  const row = [...lane("active").querySelectorAll(".task-entry")].find(
    entry => entry.querySelector(".task-name").textContent == proofreading.title
  );
  EventUtils.synthesizeMouseAtCenter(row.querySelector(".task-check"), {}, window);
  await waitForTasks(
    presentation,
    () => taskNames(lane("done")).includes(proofreading.title),
    "Checking the task should move it to Done"
  );
  const completed = await calendar.getItem(proofreading.id);
  Assert.ok(completed.isCompleted, "Completion should be saved in the calendar");

  EventUtils.synthesizeMouseAtCenter(document.getElementById("opt_completed_filter"), {}, window);
  await waitForTasks(
    presentation,
    () => taskNames(presentation).length == 1,
    "Filter completed tasks"
  );
  Assert.deepEqual(
    taskNames(presentation),
    [proofreading.title],
    "The selected filter should apply to the board"
  );

  EventUtils.synthesizeMouseAtCenter(lane("done").querySelector(".task-check"), {}, window);
  await waitForTasks(presentation, () => !taskNames(presentation).length, "Reopen the task");
  const reopened = await calendar.getItem(proofreading.id);
  Assert.ok(!reopened.isCompleted, "Reopening the task should clear its completion");

  EventUtils.synthesizeMouseAtCenter(all, {}, window);
  await waitForTasks(presentation, () => taskNames(presentation).length == 2, "Restore all tasks");
  Assert.deepEqual(
    taskNames(lane("todo")),
    [proofreading.title],
    "A reopened task should appear in To do"
  );
  for (const task of [...tree.mTaskArray]) {
    await calendar.deleteItem(task);
  }
  await waitForTasks(presentation, () => !taskNames(presentation).length, "Remove the test tasks");
  await CalendarTestUtils.closeTasksTab(window);
});

add_task(async function test_todayPaneLayout() {
  await SpecialPowers.pushPrefEnv({ set: [["calendar.tasks.layout", "daybook"]] });
  const calendar = CalendarTestUtils.createCalendar("Daily", "memory");
  registerCleanupFunction(() => CalendarTestUtils.removeCalendar(calendar));

  const pane = document.getElementById("today-pane-panel");
  const wasVisible = pane.isVisible();
  const oldView = document.getElementById("today-pane-header").value;
  registerCleanupFunction(() => {
    window.TodayPane.setPaneView(oldView);
    if (!wasVisible && pane.isVisible()) {
      document.getElementById("calendar-status-todaypane-button").click();
    }
  });
  if (!wasVisible) {
    EventUtils.synthesizeMouseAtCenter(
      document.getElementById("calendar-status-todaypane-button"),
      {},
      window
    );
  }
  await CalendarTestUtils.selectTodayPaneView(window, "tasks");
  const shell = document.getElementById("todo-tab-panel");
  const presentation = shell.querySelector(".task-presentation");
  const choice = shell.querySelector(".task-layout-select");
  const scope = shell.querySelector(".today-task-scope");
  const options = shell.querySelector(".today-task-options");
  const tree = document.getElementById("unifinder-todo-tree");
  const scopeMenu = document.getElementById("task-context-menu-filter-todaypane-popup");
  const dueOption = scope.querySelector('option[value="duebytoday"]');
  await document.l10n.translateElements([dueOption]);
  Assert.ok(dueOption.label, "The scope selector should display a localized label");
  Assert.equal(scope.value, "duebytoday", "The initial sidebar should show tasks due by today");
  Assert.deepEqual(
    [...scope.options].map(option => option.value),
    [...scopeMenu.children].map(item => item.getAttribute("value")),
    "The sidebar selector should offer every native context-menu scope"
  );
  Assert.ok(!options.open, "Layout and completion preferences should initially be tucked away");
  registerCleanupFunction(() => {
    options.open = false;
    window.TodayPane.updateCalendarToDoUnifinder("duebytoday");
  });
  const today = cal.dtz.now();
  today.isDate = true;
  const yesterday = today.clone();
  yesterday.day--;
  const tomorrow = today.clone();
  tomorrow.day++;
  const dueTask = await addTask(calendar, "Prepare today's proofs", { dueDate: today });
  await addTask(calendar, "Overdue review", { dueDate: yesterday });
  await addTask(calendar, "Started today but due tomorrow", { entryDate: today, dueDate: tomorrow });
  await addTask(calendar, "Unscheduled follow-up");
  const dueTitles = ["Overdue review", dueTask.title];
  await waitForTasks(
    presentation,
    () => taskNames(presentation).length == 2,
    "Show overdue and due-today tasks"
  );
  Assert.deepEqual(taskNames(presentation), dueTitles);

  scope.value = "all";
  scope.dispatchEvent(new Event("change", { bubbles: true }));
  await waitForTasks(presentation, () => taskNames(presentation).length == 4, "Show all tasks");
  Assert.equal(tree.getAttribute("filterValue"), "all", "Store the selected sidebar filter");
  Assert.ok(scopeMenu.querySelector('[value="all"]').hasAttribute("checked"));
  window.TodayPane.updateCalendarToDoUnifinder();
  Assert.equal(scope.value, "all", "Refreshing should restore the saved filter");
  scopeMenu.querySelector('[value="duebytoday"]').doCommand();
  await waitForTasks(presentation, () => taskNames(presentation).length == 2, "Change from menu");
  Assert.equal(scope.value, "duebytoday", "Context menu changes should update the sidebar");

  options.querySelector("summary").focus();
  EventUtils.synthesizeKey("KEY_Enter", {}, window);
  await TestUtils.waitForCondition(() => options.open, "Open view options with the keyboard");
  for (const layout of ["board", "collections", "daybook"]) {
    choice.value = layout;
    choice.dispatchEvent(new Event("change", { bubbles: true }));
    await waitForTasks(
      presentation,
      () => presentation.querySelector(layoutSelectors[layout]),
      layout
    );
    Assert.equal(
      Services.prefs.getStringPref("calendar.tasks.layout"),
      layout,
      "The sidebar should save the chosen layout"
    );
    Assert.deepEqual(
      taskNames(presentation),
      dueTitles,
      "Changing the sidebar layout should preserve the due scope"
    );
  }

  const check = [...presentation.querySelectorAll(".task-entry")]
    .find(row => row.querySelector(".task-name").textContent == dueTask.title)
    .querySelector(".task-check");
  EventUtils.synthesizeMouseAtCenter(check, {}, window);
  await waitForTasks(
    presentation,
    () => taskNames(presentation).length == 1,
    "Completed tasks should disappear from the default Today Pane filter"
  );
  scopeMenu.querySelector('[value="completed"]').doCommand();
  await waitForTasks(
    presentation,
    () => taskNames(presentation).includes(dueTask.title),
    "The completed scope should show completed tasks even with Show completed off"
  );
  Assert.deepEqual(taskNames(presentation), [dueTask.title]);
});

add_task(async function test_pendingSnapshotPreservesChanges() {
  const calendar = CalendarTestUtils.createCalendar("Refresh", "memory");
  registerCleanupFunction(() => CalendarTestUtils.removeCalendar(calendar));
  await CalendarTestUtils.openTasksTab(window);
  const tree = document.getElementById("calendar-task-tree");
  window.taskViewUpdate("all");
  await TestUtils.waitForCondition(() => !Object.keys(tree.mPendingRefreshJobs).length);
  const original = await addTask(calendar, "Original title");
  const deleted = await addTask(calendar, "Will be deleted");
  const titles = () =>
    tree.mTaskArray
      .filter(task => task.calendar.id == calendar.id)
      .map(task => task.title)
      .sort();
  await TestUtils.waitForCondition(() => titles().length == 2, "Load both original tasks");

  let finishSnapshot;
  const snapshot = new ReadableStream({
    start(controller) {
      controller.enqueue([original, deleted]);
      finishSnapshot = () => controller.close();
    },
    cancel() {
      finishSnapshot = () => {};
    },
  });
  const refresh = BrowserTestUtils.waitForEvent(tree, "refresh");
  const getItems = sinon.stub(tree.mFilter, "getItems").returns(snapshot);
  try {
    tree.refreshFromCalendar(calendar);
  } finally {
    getItems.restore();
  }

  const changed = original.clone();
  changed.title = "Updated title";
  await calendar.modifyItem(changed, original);
  await calendar.deleteItem(deleted);
  await addTask(calendar, "New task");
  finishSnapshot();
  await refresh;
  await TestUtils.waitForCondition(() => !Object.keys(tree.mPendingRefreshJobs).length);
  Assert.deepEqual(
    titles(),
    ["New task", "Updated title"],
    "An older provider snapshot should preserve concurrent additions, modifications and deletions"
  );
  await CalendarTestUtils.closeTasksTab(window);
});
