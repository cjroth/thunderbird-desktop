/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Hosts the same calendar-item editor used in tabs. Keep its parent messages
 * local to the popover: the tab host also listens for them and can close a tab.
 */
export const EventPopoverEditor = {
  sessions: new WeakMap(),

  open(container, args, { onClose, onReady }) {
    this.destroy(container);
    const doc = container.ownerDocument;
    const create = name => doc.createElementNS("http://www.w3.org/1999/xhtml", name);
    const makeButton = (id, label, classes, action) => {
      const button = create("button");
      button.id = id;
      button.type = "button";
      button.classList.add(...classes);
      doc.l10n.setAttributes(button, label);
      button.addEventListener("click", action);
      return button;
    };

    const surface = create("div");
    surface.classList.add("event-popover-surface");
    surface.dataset.mode = args.mode == "new" ? "new" : "edit";
    const header = create("header");
    const heading = create("h2");
    heading.id = "event-popover-heading";
    const isTask = args.calendarEvent.isTodo();
    const itemType = isTask ? "task" : "event";
    doc.l10n.setAttributes(heading, `${args.mode == "new" ? "new" : "edit"}-${itemType}-dialog`);
    const close = makeButton(
      "event-popover-close",
      isTask ? "task-popover-close" : "event-popover-close",
      ["button", "icon-button", "icon-only", "button-flat"],
      () => this.cancel(container)
    );
    header.append(heading, close);

    const frame = doc.createXULElement("iframe");
    frame.id = "calendar-event-popover-editor";
    frame.setAttribute("aria-labelledby", heading.id);
    const footer = create("footer");
    const confirm = create("span");
    confirm.setAttribute("role", "alert");
    doc.l10n.setAttributes(confirm, "event-popover-discard-question");
    const keep = makeButton(
      "event-popover-keep",
      "event-popover-keep",
      ["button", "button-flat"],
      () => {
        surface.classList.remove("confirm-discard");
        close.focus();
      }
    );
    const discard = makeButton(
      "event-popover-discard",
      "event-popover-discard",
      ["button"],
      onClose
    );
    const save = makeButton(
      "event-popover-save",
      "event-popover-save",
      ["button", "button-primary"],
      () => {
        if (!save.disabled) {
          frame.contentWindow.onAccept();
        }
      }
    );
    save.disabled = true;
    footer.append(confirm, keep, discard, save);
    surface.append(header, frame, footer);

    // The tab/dialog invokes job.dispose() on native acceptance. Here a clean
    // outside click may also end the session, so disposal belongs to destroy().
    const { job, ...itemArgs } = args;
    const session = { frame, onClose, keep, surface, job, resize: null, ready: false };
    this.sessions.set(container, session);
    const editorURL = "chrome://calendar/content/calendar-item-iframe.xhtml";
    const editorArgs = {
      ...itemArgs,
      inTab: true,
      inPopover: true,
      onPopoverReady() {
        session.ready = true;
        const body = frame.contentDocument.body;
        const resize = () => {
          frame.style.blockSize = Math.ceil(body.getBoundingClientRect().height) + "px";
        };
        session.resize = new doc.defaultView.ResizeObserver(resize);
        session.resize.observe(body);
        resize();
        frame.contentWindow.updateAccept();
        frame.contentDocument.getElementById("item-title").focus();
        onReady?.();
      },
      onPopoverMessage(message) {
        if (message.command == "closeWindowOrTab" || message.command == "cancelDialog") {
          onClose();
        } else if (message.command == "enableAcceptCommand" || message.command == "updateTitle") {
          // The normal editor validates dates and title separately.
          if (message.command == "enableAcceptCommand") {
            session.datesInvalid = !message.argument;
          }
          save.disabled =
            !session.ready ||
            session.datesInvalid ||
            !frame.contentDocument.getElementById("item-title").value.trim();
        } else if (message.command == "updateSaveControls") {
          doc.l10n.setAttributes(
            save,
            message.argument.sendNotSave ? "event-popover-send" : "event-popover-save"
          );
        }
      },
    };
    frame.addEventListener(
      "DOMContentLoaded",
      function initialize(event) {
        if (event.target.documentURI != editorURL) {
          return;
        }
        frame.removeEventListener("DOMContentLoaded", initialize, true);
        frame.contentWindow.arguments = [editorArgs];
        frame.contentWindow.gTimezonesEnabled = false;
        frame.contentDocument.documentElement.classList.add("event-popover-form");
        frame.contentDocument.addEventListener("keydown", event => {
          if (
            event.defaultPrevented ||
            frame.contentDocument.querySelector('menupopup[state="open"], panel[state="open"]')
          ) {
            return;
          }
          if (event.key == "Escape") {
            event.preventDefault();
            EventPopoverEditor.cancel(container);
          } else if (event.key == "Enter" && event.getModifierState("Accel")) {
            event.preventDefault();
            save.click();
          }
        });
      },
      true
    );
    container.replaceChildren(surface);
    frame.setAttribute("src", editorURL);
  },

  isDirty(container) {
    const session = this.sessions.get(container);
    return Boolean(session?.ready && session.frame.contentWindow.isItemChanged());
  },

  cancel(container) {
    const session = this.sessions.get(container);
    if (!session) {
      return true;
    }
    if (session.ready) {
      // Commit a typed date or time before the native dirty check.
      session.frame.contentDocument.documentElement.focus();
      if (session.frame.contentWindow.isItemChanged()) {
        session.surface.classList.add("confirm-discard");
        session.keep.focus();
        return false;
      }
    }
    session.onClose();
    return true;
  },

  destroy(container) {
    const session = this.sessions.get(container);
    session?.resize?.disconnect();
    session?.job?.dispose?.();
    this.sessions.delete(container);
    container.replaceChildren();
  },
};
