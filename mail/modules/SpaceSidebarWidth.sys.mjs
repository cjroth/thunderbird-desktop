/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { XULStoreUtils } from "resource:///modules/XULStoreUtils.sys.mjs";

const preference = "mail.spaces.sidebar.width";
const minWidth = 160;
const maxWidth = 640;

function bounded(width) {
  return Math.max(minWidth, Math.min(maxWidth, Math.round(width)));
}

/** The navigation column width in CSS pixels, independent of space visibility. */
export const SpaceSidebarWidth = {
  minWidth,
  maxWidth,

  get width() {
    if (
      !Services.prefs.prefHasUserValue(preference) &&
      !Services.prefs.prefIsLocked(preference)
    ) {
      // Prefer the user's existing Mail layout when several spaces were resized.
      for (const [document, element] of [
        ["messenger", "folderPaneBox"],
        ["addressBook", "booksSplitter"],
        ["messenger", "calSidebar"],
        ["messenger", "listPaneBox"],
      ]) {
        const previous = Number(
          XULStoreUtils.getValue(document, element, "width")
        );
        if (Number.isFinite(previous) && previous > 0) {
          this.setWidth(previous);
          break;
        }
      }
    }
    return bounded(Services.prefs.getIntPref(preference, 220));
  },

  /** Save a user resize and notify other open windows and spaces. */
  setWidth(width) {
    if (!Number.isFinite(width)) {
      throw new TypeError("Sidebar width must be a finite number");
    }
    if (Services.prefs.prefIsLocked(preference)) {
      return this.width;
    }
    const value = bounded(width);
    Services.prefs.setIntPref(preference, value);
    return value;
  },

  /** Subscribe to subsequent changes. Call the returned function to unsubscribe. */
  observe(callback) {
    const observer = () => callback(this.width);
    Services.prefs.addObserver(preference, observer);
    return () => Services.prefs.removeObserver(preference, observer);
  },

  /** Connect an HTML pane-splitter, keeping its own collapse and focus behavior. */
  bindSplitter(splitter) {
    const apply = width => {
      splitter.width = width;
    };
    apply(this.width);
    const unsubscribe = this.observe(apply);
    splitter.addEventListener("splitter-resized", () => {
      if (!splitter.isCollapsed && splitter.width > 0) {
        apply(this.setWidth(splitter.width));
      }
    });
    splitter.ownerDocument.defaultView.addEventListener("unload", unsubscribe, {
      once: true,
    });
  },

  /** Native XUL splitters dispatch command when a pointer or keyboard resize commits. */
  bindXULSplitter(splitter, pane) {
    splitter.setAttribute("tabindex", "0");
    splitter.setAttribute("role", "separator");
    splitter.setAttribute("aria-orientation", "vertical");
    splitter.setAttribute("aria-controls", pane.id);
    splitter.setAttribute("aria-valuemin", minWidth);
    splitter.setAttribute("aria-valuemax", maxWidth);
    const apply = width => {
      pane.style.width = width + "px";
      splitter.setAttribute("aria-valuenow", width);
    };
    apply(this.width);
    const unsubscribe = this.observe(apply);
    splitter.addEventListener("command", () => {
      const width = pane.getBoundingClientRect().width;
      if (!pane.collapsed && width > 0) {
        apply(this.setWidth(width));
      }
    });
    pane.ownerDocument.defaultView.addEventListener("unload", unsubscribe, {
      once: true,
    });
  },
};
