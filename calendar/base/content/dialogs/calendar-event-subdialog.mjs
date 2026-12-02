/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { SubDialogManager } from "resource://gre/modules/SubDialog.sys.mjs";

/**
 * Show a native calendar settings dialog over its owning event popover.
 *
 * @param {HTMLElement} owner - Element in the main Thunderbird window.
 * @param {string} url - Chrome URL of the calendar dialog.
 * @param {object} args - Dialog parameters and result callbacks.
 * @returns {Promise<void>} Resolves after the dialog has closed.
 */
export function openCalendarSubdialog(owner, url, args) {
  const doc = owner.ownerDocument;
  const sheet = doc.createElementNS("http://www.w3.org/1999/xhtml", "dialog");
  sheet.classList.add("calendar-event-subdialog");
  const stack = doc.getElementById("dialogStackTemplate").content.firstElementChild.cloneNode(true);
  sheet.appendChild(stack);
  owner.appendChild(sheet);
  sheet.showModal();

  const manager = new SubDialogManager({
    dialogStack: stack,
    dialogTemplate: stack.firstElementChild,
    dialogOptions: {
      consumeOutsideClicks: false,
      resizeCallback({ frame }) {
        sheet.setAttribute("aria-label", frame.contentDocument.title);
      },
    },
  });
  return new Promise(resolve => {
    const dialog = manager.open(
      url,
      {
        features: "resizable=no",
        closedCallback() {
          sheet.close();
          sheet.remove();
          resolve();
        },
      },
      args
    );
    sheet.addEventListener("cancel", event => {
      event.preventDefault();
      dialog.frameContentWindow?.document.querySelector("dialog")?.cancelDialog();
    });
  });
}
