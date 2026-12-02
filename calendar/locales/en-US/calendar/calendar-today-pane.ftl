# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, you can obtain one at http://mozilla.org/MPL/2.0/.

calendar-today-pane-view =
    .aria-label = Today Pane view

calendar-today-pane-view-events =
    .label = { events-only }

calendar-today-pane-view-day =
    .label = Today’s schedule

calendar-today-pane-view-tasks =
    .label = { tasks-only }

calendar-today-pane-view-both =
    .label = { events-and-tasks }

calendar-today-pane-close-button =
    .tooltiptext = Hide Today Pane

calendar-today-pane-choose-date =
    .aria-label = Choose a date
    .tooltiptext = Choose a date

tasks-workspace-heading = My tasks
tasks-workspace-count =
    { $count ->
        [one] One task
       *[other] { $count } tasks
    }
tasks-layout-picker =
    .aria-label = Task layout
tasks-layout-daybook = Agenda
tasks-layout-board = Board
tasks-layout-collections = By calendar
tasks-layout-table = Table
tasks-workspace-list =
    .aria-label = Task list
tasks-sidebar-list =
    .aria-label = Today Pane task list
tasks-workspace-empty = No tasks in this view
tasks-sidebar-empty = No tasks to show
tasks-toggle-completed =
    .aria-label = Mark “{ $title }” complete or incomplete
tasks-daybook-overdue = Overdue
tasks-daybook-today = Today
tasks-daybook-tomorrow = Tomorrow
tasks-daybook-later = Upcoming
tasks-daybook-unscheduled = No due date
tasks-daybook-done = Completed
tasks-board-todo = To do
tasks-board-active = In progress
tasks-board-done = Done
tasks-board-cancelled = Cancelled
tasks-board-count = { NUMBER($count) }
tasks-board-lane-empty = No tasks
tasks-board-due = { $date }
    .title = Due { $date }
tasks-board-overdue = Overdue · { $date }
tasks-board-today = Today
    .title = Due today
tasks-board-tomorrow = Tomorrow
    .title = Due tomorrow
tasks-board-progress = { NUMBER($fraction, style: "percent") }
tasks-board-change-status =
    .aria-label = Change status for { $task }
    .title = Change status
tasks-collections-count =
    { $count ->
        [one] One task
       *[other] { $count } tasks
    }
tasks-collections-today = Today
tasks-collections-tomorrow = Tomorrow
tasks-collections-overdue = Overdue · { $date }
tasks-inspector-dialog =
    .aria-label = Task details
tasks-inspector-untitled = Untitled task
tasks-inspector-close =
    .aria-label = Close task details
    .title = Close
tasks-inspector-rename =
    .aria-label = Rename task
    .title = Rename task
tasks-inspector-input =
    .aria-label = Task title
tasks-inspector-starts = Starts
tasks-inspector-due = Due
tasks-inspector-completed = Completed
tasks-inspector-full = Open full details
tasks-inspector-save = Save
tasks-inspector-save-and-open = Save and open full details
tasks-inspector-conflict = The title changed to “{ $title }”. Save again to use your edit.
tasks-inspector-unavailable = This task can no longer be renamed here.
tasks-inspector-missing = This task is no longer in this list.
tasks-inspector-save-error = Couldn’t save your edit. Try again.
tasks-daybook-cancelled = Cancelled
tasks-quick-add =
    .aria-label = Add a task
tasks-search-field =
    .aria-label = Search tasks
    .placeholder = Search tasks
tasks-select-date = Date picker
tasks-filter-heading = Filters
tasks-more-filters = More filters

tasks-today-scope =
    .aria-label = Which tasks to show
tasks-today-scope-due =
    .label = Due by today
tasks-today-scope-all =
    .label = All tasks
tasks-today-view-options =
    .aria-label = Task view options
    .title = Task view options
