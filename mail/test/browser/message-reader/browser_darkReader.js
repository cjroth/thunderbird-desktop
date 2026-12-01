/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Test that messages behave correctly when in dark mode.
 */

"use strict";

const { openMessageHeaderMenu } = ChromeUtils.importESModule(
  "resource://testing-common/MailViewHelpers.sys.mjs"
);
const { open_message_from_file, get_about_message } =
  ChromeUtils.importESModule(
    "resource://testing-common/mail/FolderDisplayHelpers.sys.mjs"
  );

let aboutMessage, msgc, lightTheme, darkTheme;

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["mail.dark-reader.show-toggle", true],
      ["ui.useAccessibilityTheme", 0],
    ],
  });

  const file = new FileUtils.File(getTestFilePath("data/dark_mode_test.eml"));
  msgc = await open_message_from_file(file);
  aboutMessage = get_about_message(msgc);

  lightTheme = await AddonManager.getAddonByID(
    "thunderbird-compact-light@mozilla.org"
  );
  darkTheme = await AddonManager.getAddonByID(
    "thunderbird-compact-dark@mozilla.org"
  );

  registerCleanupFunction(async () => {
    await BrowserTestUtils.closeWindow(msgc);
    lightTheme.disable();
    darkTheme.disable();
  });
});

async function toggle_theme(theme, enable) {
  await Promise.all([
    BrowserTestUtils.waitForEvent(window, "windowlwthemeupdate"),
    enable ? theme.enable() : theme.disable(),
  ]);
  await new Promise(resolve => requestAnimationFrame(resolve));
}

async function toggle_dark_reader(enable) {
  const msgLoaded = BrowserTestUtils.waitForEvent(aboutMessage, "MsgLoaded");
  await SpecialPowers.pushPrefEnv({
    set: [["mail.dark-reader.enabled", enable]],
  });
  await msgLoaded;
  const toggle = aboutMessage.document.getElementById("darkReaderEnabled");
  Assert.equal(
    toggle.hasAttribute("checked"),
    enable,
    "The menu item should follow the setting"
  );
  Assert.equal(
    aboutMessage.document.l10n.getAttributes(toggle).id,
    "message-darken-menuitem",
    "The menu item should explain what darkening does"
  );
}

add_task(async function test_senderColorsAndDarkReader() {
  info("Enable light theme.");
  await toggle_theme(lightTheme, true);
  // Check that the default style is correct.
  await assert_light_style();

  info("Switch to dark theme with the default message appearance.");
  const msgLoaded = BrowserTestUtils.waitForEvent(aboutMessage, "MsgLoaded");
  await toggle_theme(darkTheme, true);
  await msgLoaded;
  await assert_light_style();

  info("Opt in to dark message mode.");
  await toggle_dark_reader(true);
  await assert_light_style();
  Assert.notEqual(
    getComputedStyle(aboutMessage.getMessagePaneBrowser()).filter,
    "none",
    "The light-colored message should be dimmed on screen"
  );

  info("Switch to light theme with dark message mode enabled.");
  const lightLoaded = BrowserTestUtils.waitForEvent(aboutMessage, "MsgLoaded");
  await toggle_theme(lightTheme, true);
  await lightLoaded;
  await assert_light_style();

  const darkLoaded = BrowserTestUtils.waitForEvent(aboutMessage, "MsgLoaded");
  await toggle_theme(darkTheme, true);
  await darkLoaded;

  info("Disable dark message mode.");
  await toggle_dark_reader(false);
  // Check that we don't keep any alteration after dark message mode is
  // disabled.
  await assert_light_style();
});

async function checkAppearanceMenu(expectedVisible) {
  const popup = await openMessageHeaderMenu(aboutMessage, EventUtils);
  const item = popup.querySelector("#darkReaderEnabled");
  Assert.equal(
    BrowserTestUtils.isVisible(item),
    expectedVisible,
    "Darken messages should follow the display and customization settings"
  );
  if (expectedVisible) {
    Assert.ok(
      item.getAttribute("tooltiptext"),
      "A warning should be available"
    );
    Assert.equal(
      item.getAttribute("aria-description"),
      item.getAttribute("tooltiptext"),
      "Assistive technology should announce the same warning"
    );
  }
  const hidden = BrowserTestUtils.waitForPopupEvent(popup, "hidden");
  popup.hidePopup();
  await hidden;
}

async function activateDarkReader() {
  const popup = await openMessageHeaderMenu(aboutMessage, EventUtils);
  const loaded = BrowserTestUtils.waitForEvent(aboutMessage, "MsgLoaded");
  popup.activateItem(popup.querySelector("#darkReaderEnabled"));
  await loaded;
}

async function customizeAppearanceMenu(show) {
  const popup = await openMessageHeaderMenu(aboutMessage, EventUtils);
  const panel = aboutMessage.document.getElementById(
    "messageHeaderCustomizationPanel"
  );
  const shown = BrowserTestUtils.waitForPopupEvent(panel, "shown");
  popup.activateItem(popup.querySelector("#messageHeaderMoreMenuCustomize"));
  await shown;
  const checkbox = panel.querySelector("#headerShowDarkToggle");
  Assert.equal(checkbox.checked, !show);
  EventUtils.synthesizeMouseAtCenter(checkbox, {}, aboutMessage);
  Assert.equal(
    Services.prefs.getBoolPref("mail.dark-reader.show-toggle"),
    show
  );
  const hidden = BrowserTestUtils.waitForPopupEvent(panel, "hidden");
  EventUtils.synthesizeKey("KEY_Escape", {}, aboutMessage);
  await hidden;
  await checkAppearanceMenu(show);
}

add_task(async function test_message_header_toggle() {
  await toggle_dark_reader(true);
  let loaded = BrowserTestUtils.waitForEvent(aboutMessage, "MsgLoaded");
  await toggle_theme(lightTheme, true);
  await loaded;
  await checkAppearanceMenu(false);

  loaded = BrowserTestUtils.waitForEvent(aboutMessage, "MsgLoaded");
  await toggle_theme(darkTheme, true);
  await loaded;
  await checkAppearanceMenu(true);

  await SpecialPowers.pushPrefEnv({
    set: [["mail.dark-reader.show-toggle", false]],
  });
  await checkAppearanceMenu(false);
  await SpecialPowers.popPrefEnv();
  await checkAppearanceMenu(true);

  await customizeAppearanceMenu(false);
  await customizeAppearanceMenu(true);
  await activateDarkReader();
  Assert.ok(!Services.prefs.getBoolPref("mail.dark-reader.enabled"));
  await assert_light_style();
});

add_task(async function test_message_scroll_position() {
  await toggle_dark_reader(true);
  info("Scroll the message body.");
  aboutMessage
    .getMessagePaneBrowser()
    .contentDocument.documentElement.scrollTo({
      top: 143,
      behavior: "instant",
    });
  await TestUtils.waitForCondition(
    () =>
      aboutMessage.getMessagePaneBrowser().contentDocument.documentElement
        .scrollTop === 143,
    "The message should have been scrolled to the wanted position"
  );

  await activateDarkReader();

  await TestUtils.waitForCondition(
    () =>
      aboutMessage.getMessagePaneBrowser().contentDocument.documentElement
        .scrollTop === 143,
    "The message should have been scrolled to its original position"
  );
  Assert.equal(
    aboutMessage.document.activeElement,
    aboutMessage.getMessagePaneBrowser(),
    "The focus should be on the message browser"
  );

  await assert_light_style();
});

add_task(async function test_darkReaderToggleVisibility() {
  // In high contrast mode the theme can change without reloading the message.
  await SpecialPowers.pushPrefEnv({
    set: [["ui.useAccessibilityTheme", 0]],
  });
  await toggle_theme(lightTheme, true);
  await checkAppearanceMenu(false);

  await SpecialPowers.pushPrefEnv({
    set: [["ui.useAccessibilityTheme", 1]],
  });
  await TestUtils.waitForCondition(
    () => aboutMessage.matchMedia("(prefers-contrast)").matches,
    "High contrast mode should take effect"
  );
  await checkAppearanceMenu(false);
  await toggle_theme(darkTheme, true);
  await checkAppearanceMenu(false);

  await SpecialPowers.popPrefEnv();
  await TestUtils.waitForCondition(
    () => !aboutMessage.matchMedia("(prefers-contrast)").matches,
    "High contrast mode should be disabled"
  );
  await checkAppearanceMenu(true);
  await SpecialPowers.popPrefEnv();
});

/**
 * Read the same message at the same viewport width on both sides of the switch.
 *
 * @param {string} filename - An email in the data directory.
 * @param {Function} readState - Read the rendered state from the message browser.
 * @returns {Promise<object>} The sender and darkened states.
 */
async function compareMessageAppearance(filename, readState) {
  if (!darkTheme.isActive) {
    await toggle_theme(darkTheme, true);
  }
  if (Services.prefs.getBoolPref("mail.dark-reader.enabled")) {
    await toggle_dark_reader(false);
  }
  const file = new FileUtils.File(getTestFilePath(`data/${filename}`));
  const messageWindow = await open_message_from_file(file);
  const previous = aboutMessage;
  aboutMessage = get_about_message(messageWindow);
  try {
    const pane = aboutMessage.getMessagePaneBrowser();
    const original = readState(pane);
    await toggle_dark_reader(true);
    return { original, darkened: readState(pane) };
  } finally {
    aboutMessage = previous;
    await BrowserTestUtils.closeWindow(messageWindow);
  }
}

add_task(async function test_decoratedMessageLayout() {
  const { original, darkened } = await compareMessageAppearance(
    "dark_mode_backgrounds.eml",
    pane => {
      const doc = pane.contentDocument;
      const win = pane.contentWindow;
      const card = doc.getElementById("notification");
      const cell = card.querySelector("td");
      const button = card.querySelector("a");
      const rects = [card, cell, card.querySelector("p"), button].map(node =>
        node.getBoundingClientRect().toJSON()
      );
      return {
        content: {
          rects,
          padding: win.getComputedStyle(cell).padding,
          leading: win.getComputedStyle(doc.body).lineHeight,
          button: win.getComputedStyle(button).backgroundColor,
          image: win.getComputedStyle(doc.querySelector("#backgroundImage"))
            .backgroundImage,
          gradient: win.getComputedStyle(doc.querySelector("#gradient"))
            .backgroundImage,
        },
        filter: aboutMessage.getComputedStyle(pane).filter,
      };
    }
  );
  Assert.equal(
    original.content.padding,
    "24px",
    "The table attribute selects the sender's gutter"
  );
  Assert.equal(
    original.content.leading,
    "24px",
    "Body text uses the sender's line height"
  );
  Assert.equal(
    original.content.button,
    "rgb(96, 100, 204)",
    "The action has its branded fill"
  );
  Assert.notEqual(
    original.content.image,
    "none",
    "The sender supplied a background image"
  );
  Assert.ok(
    original.content.gradient.includes("linear-gradient"),
    "The sender supplied a gradient"
  );
  Assert.equal(
    original.filter,
    "none",
    "Original message colors are the default"
  );
  Assert.notEqual(
    darkened.filter,
    "none",
    "The reader dims this light message"
  );
  Assert.deepEqual(
    darkened.content,
    original.content,
    "Dimming preserves layout and sender styles"
  );
});

add_task(async function test_blendedArtwork() {
  const { original, darkened } = await compareMessageAppearance(
    "dark_mode_blend_mode.eml",
    pane =>
      ["#blended", "#inlineBlended"].map(
        selector =>
          pane.contentWindow.getComputedStyle(
            pane.contentDocument.querySelector(selector)
          ).mixBlendMode
      )
  );
  Assert.deepEqual(
    original,
    ["multiply", "multiply"],
    "The fixture uses embedded and inline blend modes"
  );
  Assert.deepEqual(
    darkened,
    original,
    "Artwork keeps its blending and compositing"
  );
});

add_task(async function test_variableColors() {
  const { original, darkened } = await compareMessageAppearance(
    "dark_mode_css_variables.eml",
    pane => {
      const doc = pane.contentDocument;
      const win = pane.contentWindow;
      return [
        win.getComputedStyle(doc.body).backgroundColor,
        win.getComputedStyle(doc.querySelector("#messageText")).color,
      ];
    }
  );
  Assert.deepEqual(
    original,
    ["rgb(255, 255, 255)", "rgb(17, 17, 17)"],
    "The original palette uses CSS variables"
  );
  Assert.deepEqual(
    darkened,
    original,
    "The designed message retains its contrasting pair"
  );
});

add_task(async function test_simpleMailAndZeroLineHeight() {
  const { original, darkened } = await compareMessageAppearance(
    "dark_mode_unstyled.eml",
    pane => {
      const doc = pane.contentDocument;
      return {
        dark: InspectorUtils.isUsedColorSchemeDark(doc.documentElement),
        paper: pane.contentWindow.windowUtils.canvasBackgroundColor,
        ink: pane.contentWindow.getComputedStyle(doc.body).color,
        lines: doc.querySelector("p").getBoundingClientRect().height,
        filter: aboutMessage.getComputedStyle(pane).filter,
      };
    }
  );
  Assert.ok(
    !original.dark && darkened.dark,
    "Unstyled HTML uses native dark colors when opted in"
  );
  Assert.notEqual(darkened.paper, original.paper, "The reading canvas changes");
  Assert.notEqual(
    darkened.ink,
    original.ink,
    "The text changes with its canvas"
  );
  Assert.ok(
    original.lines > 0,
    "A zero body line-height does not collapse the text"
  );
  Assert.equal(
    darkened.lines,
    original.lines,
    "Darkening keeps the readable line height"
  );
  Assert.equal(
    darkened.filter,
    "none",
    "The native dark canvas needs no dimming"
  );
});

add_task(async function test_senderDarkDesign() {
  const { darkened } = await compareMessageAppearance(
    "dark_mode_native_palette.eml",
    pane => ({
      paper: pane.contentWindow.getComputedStyle(pane.contentDocument.body)
        .backgroundColor,
      filter: aboutMessage.getComputedStyle(pane).filter,
    })
  );
  Assert.equal(
    darkened.paper,
    "rgb(32, 36, 44)",
    "Gecko selects the sender's dark palette"
  );
  Assert.equal(
    darkened.filter,
    "none",
    "The sender's dark design needs no additional dimming"
  );
});

async function assert_light_style() {
  await new Promise(resolve => aboutMessage.requestAnimationFrame(resolve));
  if (AppConstants.DEBUG || AppConstants.ASAN || AppConstants.TSAN) {
    await new Promise(resolve => aboutMessage.requestIdleCallback(resolve));
    await new Promise(resolve => aboutMessage.requestAnimationFrame(resolve));
  }
  await SpecialPowers.spawn(
    aboutMessage.getMessagePaneBrowser(),
    [],
    function () {
      const msgDoc = content.document;
      Assert.equal(
        msgDoc.body.getAttribute("bgcolor"),
        "#FFFFFF",
        "The body should have a white background"
      );
      Assert.equal(
        msgDoc.body.getAttribute("color"),
        "#000",
        "The body should have a black text color"
      );
      Assert.equal(
        msgDoc.querySelector("#div").style.getPropertyValue("background-color"),
        "red",
        "The first div should have a red background color"
      );
      Assert.equal(
        msgDoc
          .querySelector("#paragraph")
          .style.getPropertyValue("background-color"),
        "white",
        "The paragraph should have a white background color"
      );

      // Check embedded styles.
      const headStyle = content.getComputedStyle(
        msgDoc.querySelector("#headStyle")
      );
      Assert.equal(
        headStyle.color,
        "rgb(0, 0, 0)",
        "The #headStyle should have a black color"
      );

      const headStyle2 = content.getComputedStyle(
        msgDoc.querySelector("#headStyle2")
      );
      Assert.equal(
        headStyle2.color,
        "rgb(255, 255, 255)",
        "The #headStyle2 should have a white color"
      );
      Assert.equal(
        headStyle2.background,
        "rgb(74, 74, 0)",
        "The #headStyle2 should have a brown background"
      );

      const headStyle3 = content.getComputedStyle(
        msgDoc.querySelector("#headStyle3")
      );
      Assert.equal(
        headStyle3.color,
        "rgb(0, 0, 0)",
        "The #headStyle3 should have a black color"
      );
      Assert.equal(
        headStyle3.backgroundColor,
        "rgb(173, 173, 173)",
        "The #headStyle3 should have a dark grey background-color"
      );

      Assert.equal(
        msgDoc.querySelector("#span").style.getPropertyValue("color"),
        "black",
        "The span should have a black text color"
      );

      const table = msgDoc.querySelector("#table");
      Assert.equal(
        table.getAttribute("bgcolor"),
        "yellow",
        "The table should have a yellow background color"
      );
      Assert.equal(
        table.getAttribute("color"),
        "#678367",
        "The table should have a #678367 text color"
      );

      const tableBlock = content.getComputedStyle(
        msgDoc.querySelector(".table-block")
      );
      Assert.equal(
        tableBlock.color,
        "rgb(221, 222, 223)",
        "The .table-block should have a light grey color"
      );
      Assert.equal(
        tableBlock.backgroundColor,
        "rgb(255, 255, 255)",
        "The .table-block should have a white background-color"
      );

      const link = content.getComputedStyle(msgDoc.getElementById("link"));
      Assert.equal(
        link.backgroundColor,
        "rgb(0, 0, 255)",
        "The link should have the sender's button background"
      );
      Assert.equal(
        link.color,
        "rgb(255, 255, 255)",
        "The link should have the sender's button text color"
      );

      Assert.equal(
        msgDoc.getElementsByTagName("text")[0].getAttribute("fill"),
        "black",
        "The text SVG should have a black fill"
      );
    }
  );
}
