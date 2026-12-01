/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

const { XPCOMUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/XPCOMUtils.sys.mjs"
);

const lazy = {};
XPCOMUtils.defineLazyPreferenceGetter(
  lazy,
  "isDarkReaderEnabled",
  "mail.dark-reader.enabled",
  false
);

// These sheets belong to the displayed document. Neither is serialized with
// the message, and neither contains CSS supplied by the sender.
const DARK_DEFAULTS =
  "data:text/css,@media screen and (forced-colors: none) and (prefers-contrast: no-preference) { :root { color-scheme: dark; } }";
const ZERO_LINE_HEIGHT =
  "data:text/css,@media screen { body { line-height: normal !important; } }";

function setsPalette(style) {
  return (
    style.color ||
    style.colorScheme ||
    style.backgroundColor ||
    style.backgroundImage ||
    style.fill ||
    style.filter ||
    style.mixBlendMode
  );
}

/**
 * Determine whether changing the default canvas could obscure sender artwork
 * or split an authored foreground/background pair.
 *
 * @param {Document} doc
 * @returns {boolean}
 */
function hasAuthoredPalette(doc) {
  if (
    doc.querySelector(
      'img, svg, picture, [bgcolor], [background], [color], body:is([text], [link], [vlink], [alink]), meta[name="color-scheme" i]'
    )
  ) {
    return true;
  }
  for (const node of doc.querySelectorAll("[style]")) {
    if (node.style && setsPalette(node.style)) {
      return true;
    }
  }
  for (const sheet of doc.styleSheets) {
    if (sheet.href === "chrome://messagebody/skin/messageBody.css") {
      continue;
    }
    // Linked sheets and conditional/nested rules can define a palette for
    // only some viewports. Leave them to Gecko, including remote-load policy.
    if (sheet.href || !HTMLStyleElement.isInstance(sheet.ownerNode)) {
      return true;
    }
    let rules;
    try {
      rules = sheet.cssRules;
    } catch (error) {
      if (error.name === "InvalidAccessError") {
        // The MIME stream can finish before an embedded @import has settled.
        return true;
      }
      throw error;
    }
    for (const rule of rules) {
      if (
        !CSSStyleRule.isInstance(rule) ||
        rule.cssRules.length ||
        setsPalette(rule.style)
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Decide whether the painted canvas is bright enough to dim.
 *
 * @param {string} color - Canvas color serialized by Gecko.
 * @returns {boolean}
 */
export function isLightColor(color) {
  const rgba = InspectorUtils.colorToRGBA(color);
  if (!rgba || rgba.a !== 1) {
    return false;
  }
  return (
    InspectorUtils.relativeLuminance(rgba.r / 255, rgba.g / 255, rgba.b / 255) >
    0.5
  );
}

/**
 * Apply reading preferences without modifying sender markup or style rules.
 *
 * @param {XULBrowser} browser - Browser displaying the MIME document.
 * @param {boolean} isDarkTheme - Whether the reader is using a dark theme.
 */
export function updateMessageAppearance(browser, isDarkTheme) {
  browser.classList.remove("dimmed-message");
  const doc = browser.contentDocument;
  if (!doc?.body) {
    return;
  }
  const win = browser.contentWindow;
  const utils = win.windowUtils;
  // MsgLoaded can revisit a document. Measure its authored state each time.
  utils.removeSheetUsingURIString(DARK_DEFAULTS, utils.AGENT_SHEET);
  utils.removeSheetUsingURIString(ZERO_LINE_HEIGHT, utils.USER_SHEET);
  // Some Outlook messages set zero leading on the body. Other line heights
  // carry the sender's typography and must remain available for inheritance.
  if (win.getComputedStyle(doc.body).lineHeight === "0px") {
    utils.loadSheetUsingURIString(ZERO_LINE_HEIGHT, utils.USER_SHEET);
  }
  if (
    !isDarkTheme ||
    !lazy.isDarkReaderEnabled ||
    win.matchMedia("(forced-colors: active), (prefers-contrast)").matches ||
    InspectorUtils.isUsedColorSchemeDark(doc.documentElement)
  ) {
    return;
  }

  const plainText =
    doc.querySelector("body > :is(.moz-text-plain, .moz-text-flowed)") &&
    !doc.querySelector(".moz-text-html");
  if (plainText || !hasAuthoredPalette(doc)) {
    utils.loadSheetUsingURIString(DARK_DEFAULTS, utils.AGENT_SHEET);
  } else if (isLightColor(utils.canvasBackgroundColor)) {
    browser.classList.add("dimmed-message");
  }
}
