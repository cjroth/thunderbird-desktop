/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Test that messages behave correctly when in dark mode.
 */

"use strict";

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
  Assert.equal(toggle.checked, enable, "The switch should follow the setting");
  Assert.equal(
    aboutMessage.document.l10n.getAttributes(toggle).id,
    "message-darken-switch-help",
    "The switch should explain what darkening does"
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

add_task(async function test_message_header_toggle() {
  info("Enable dark message mode.");
  let msgLoaded = BrowserTestUtils.waitForEvent(aboutMessage, "MsgLoaded");
  await toggle_dark_reader(true);
  await msgLoaded;

  info("Enable light theme.");
  msgLoaded = BrowserTestUtils.waitForEvent(aboutMessage, "MsgLoaded");
  await toggle_theme(lightTheme, true);
  await msgLoaded;

  const toggle = aboutMessage.document.getElementById("darkReaderToggle");

  Assert.ok(
    BrowserTestUtils.isHidden(toggle),
    "toggle button should be hidden"
  );

  info("Enable dark theme.");
  msgLoaded = BrowserTestUtils.waitForEvent(aboutMessage, "MsgLoaded");
  await toggle_theme(darkTheme, true);
  await msgLoaded;

  Assert.ok(
    BrowserTestUtils.isVisible(toggle),
    "toggle button should be visible"
  );

  info("Disable the toggle visibility");
  await SpecialPowers.pushPrefEnv({
    set: [["mail.dark-reader.show-toggle", false]],
  });
  await TestUtils.waitForCondition(
    () => BrowserTestUtils.isHidden(toggle),
    "toggle button should be hidden"
  );

  info("Enable the toggle visibility");
  await SpecialPowers.popPrefEnv();

  await TestUtils.waitForCondition(
    () => BrowserTestUtils.isVisible(toggle),
    "toggle button should be visible"
  );

  info("Disable the toggle visibility from the header customizer");
  const moreBtn = aboutMessage.document.getElementById("otherActionsButton");
  const popup = aboutMessage.document.getElementById("otherActionsPopup");
  Assert.equal(
    "closed",
    popup.state,
    "Popup state should be correct before synthesizing a mouse click"
  );
  EventUtils.synthesizeMouseAtCenter(moreBtn, {}, aboutMessage);
  await BrowserTestUtils.waitForPopupEvent(popup, "shown");

  const panel = aboutMessage.document.getElementById(
    "messageHeaderCustomizationPanel"
  );
  Assert.equal(
    "closed",
    panel.state,
    "Panel state should be correct before synthesizing a mouse click"
  );
  EventUtils.synthesizeMouseAtCenter(
    aboutMessage.document.getElementById("messageHeaderMoreMenuCustomize"),
    {},
    aboutMessage
  );
  await BrowserTestUtils.waitForPopupEvent(popup, "hidden");
  await BrowserTestUtils.waitForPopupEvent(panel, "shown");

  const darkToggleCustomizer = aboutMessage.document.getElementById(
    "headerShowDarkToggle"
  );

  Assert.ok(
    BrowserTestUtils.isVisible(toggle),
    "Dark reader toggle should be visible before synthesizing mouse click"
  );
  EventUtils.synthesizeMouseAtCenter(darkToggleCustomizer, {}, aboutMessage);
  await TestUtils.waitForCondition(
    () => BrowserTestUtils.isHidden(toggle),
    "toggle button should be hidden"
  );

  Assert.ok(
    BrowserTestUtils.isHidden(toggle),
    "Dark reader toggle should be hidden before synthesizing mouse click"
  );
  EventUtils.synthesizeMouseAtCenter(darkToggleCustomizer, {}, aboutMessage);
  await TestUtils.waitForCondition(
    () => BrowserTestUtils.isVisible(toggle),
    "toggle button should be visible"
  );

  Assert.equal(
    "open",
    panel.state,
    "Panel should be open before synthesizing the ESC key"
  );
  EventUtils.synthesizeKey("KEY_Escape", {}, aboutMessage);
  await BrowserTestUtils.waitForPopupEvent(panel, "hidden");

  info("Synthesizing mouse click on dark reader toggle");
  msgLoaded = BrowserTestUtils.waitForEvent(aboutMessage, "MsgLoaded");
  EventUtils.synthesizeMouseAtCenter(toggle, {}, aboutMessage);
  await msgLoaded;
  info("Message loaded after switching reader mode");

  await assert_light_style();
});

add_task(async function test_message_scroll_position() {
  info("Enable dark message mode.");
  let msgLoaded = BrowserTestUtils.waitForEvent(aboutMessage, "MsgLoaded");
  await toggle_dark_reader(true);
  await msgLoaded;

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

  info("Synthesizing mouse click on dark reader toggle");
  msgLoaded = BrowserTestUtils.waitForEvent(aboutMessage, "MsgLoaded");
  EventUtils.synthesizeMouseAtCenter(
    aboutMessage.document.getElementById("darkReaderToggle"),
    {},
    aboutMessage
  );
  await msgLoaded;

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
  // The toggle's visibility is driven purely by CSS media queries, so don't
  // wait for MsgLoaded here. On Windows, enabling high contrast mode makes
  // `(forced-colors)` match in chrome documents, which makes
  // LightweightThemeConsumer substitute the default theme for the active one.
  // The color scheme then doesn't change when switching themes, so the message
  // is never reloaded and no MsgLoaded is fired.
  const toggle = aboutMessage.document.querySelector("#darkReaderToggle");

  info("Wait for light mode");
  await SpecialPowers.pushPrefEnv({
    set: [["ui.useAccessibilityTheme", 0]],
  });
  await toggle_theme(lightTheme, true);
  await TestUtils.waitForCondition(
    () => BrowserTestUtils.isHidden(toggle),
    "Dark reader toggle should be hidden in light theme"
  );

  info("wait for high contrast mode");
  await SpecialPowers.pushPrefEnv({
    set: [["ui.useAccessibilityTheme", 1]],
  });
  await TestUtils.waitForCondition(
    () => aboutMessage.matchMedia("(prefers-contrast)").matches,
    "High contrast mode should take effect"
  );

  Assert.ok(
    BrowserTestUtils.isHidden(toggle),
    "Dark reader toggle should be hidden in light theme with high contrast enabled"
  );

  info("wait for dark mode");
  await toggle_theme(darkTheme, true);

  Assert.ok(
    BrowserTestUtils.isHidden(toggle),
    "Dark reader toggle should be hidden in dark theme with high contrast enabled"
  );

  await SpecialPowers.popPrefEnv();
  await TestUtils.waitForCondition(
    () => BrowserTestUtils.isVisible(toggle),
    "Dark reader toggle should be visible in dark theme with high contrast disabled"
  );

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
