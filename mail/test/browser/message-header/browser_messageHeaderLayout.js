/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const { be_in_folder, get_about_message, select_click_row } =
  ChromeUtils.importESModule(
    "resource://testing-common/mail/FolderDisplayHelpers.sys.mjs"
  );

let view;
let messages;

add_setup(async function () {
  const account = createAccount();
  registerCleanupFunction(() => {
    MailServices.accounts.removeAccount(account, true);
  });
  const folder = await createSubfolder(
    account.incomingServer.rootFolder,
    "layout"
  );
  const date = new Date();
  date.setHours(13, 9, 0, 0);
  for (const from of [
    ["A", "a@example.com"],
    ["A much longer sender name that needs more space", "long@example.com"],
  ]) {
    createMessages(folder, {
      count: 1,
      from,
      subject:
        "Planning the next release and coordinating schedules with the team",
      to: [["Recipient", "sender@nul.invalid"]],
      clobberHeaders: {
        Date: date.toUTCString(),
        "Reply-To": "Operations <people-ops@example.invalid>",
      },
    });
  }
  messages = [...folder.messages];
  await be_in_folder(folder);
  await select_click_row(0, AccessibilityUtils);
  view = get_about_message();

  const browser = view.browsingContext.embedderElement;
  const browserStyle = browser.style.cssText;
  const root = view.document.documentElement;
  const fontSize = root.style.fontSize;
  const header = view.document.getElementById("messageHeader");
  const iconsOnly = header.classList.contains(
    "message-header-buttons-only-icons"
  );
  registerCleanupFunction(() => {
    browser.style.cssText = browserStyle;
    root.style.fontSize = fontSize;
    header.classList.toggle("message-header-buttons-only-icons", iconsOnly);
  });
});

async function setMessageWidth(width) {
  const browser = view.browsingContext.embedderElement;
  browser.style.inlineSize = `${width}px`;
  browser.style.minInlineSize = `${width}px`;
  browser.style.maxInlineSize = `${width}px`;
  await TestUtils.waitForCondition(
    () => view.innerWidth == width,
    `The message viewport should reach ${width}px`
  );
}

add_task(async function test_headerSpansReadingPane() {
  const header = view.document.getElementById("messageHeader");
  for (const width of [420, 1440]) {
    await setMessageWidth(width);
    const bounds = header.getBoundingClientRect();
    Assert.greater(
      parseFloat(view.getComputedStyle(header).borderBlockEndWidth),
      0,
      "The message header should have a visible bottom divider"
    );
    Assert.equal(bounds.left, 0, "The divider should reach the left edge");
    Assert.equal(
      bounds.right,
      width,
      "The divider should reach the right edge"
    );

    const subject = view.document.getElementById("expandedsubjectRow");
    const actions = view.document.getElementById("header-view-toolbox");
    const body = view.getMessagePaneBrowser();
    const bodyBounds = body.getBoundingClientRect();
    const bodyStyle = view.getComputedStyle(body);
    Assert.equal(
      Math.round(subject.getBoundingClientRect().left),
      Math.round(bodyBounds.left + parseFloat(bodyStyle.paddingLeft)),
      "The subject aligns with the leading edge of the message document"
    );
    Assert.equal(
      Math.round(actions.getBoundingClientRect().right),
      Math.round(bodyBounds.right - parseFloat(bodyStyle.paddingRight)),
      "The actions align with the trailing edge of the message document"
    );
    const sender = view.document.getElementById("expandedfromRow");
    Assert.equal(
      actions.getBoundingClientRect().top >=
        sender.getBoundingClientRect().bottom,
      width == 420,
      "The toolbar has its own line only in the narrower reader"
    );
  }
});

add_task(async function test_morePositionWhenSenderWraps() {
  await setMessageWidth(2000);
  const initialLoad = BrowserTestUtils.waitForEvent(view, "MsgLoaded");
  view.displayMessage(messages[0].folder.getUriForMsg(messages[0]));
  await initialLoad;
  const toolbar = view.document.getElementById("header-view-toolbox");
  const sender = view.document.getElementById("expandedfromRow");
  await setMessageWidth(720);
  Assert.lessOrEqual(
    sender.getBoundingClientRect().right,
    toolbar.getBoundingClientRect().left,
    "The short sender should fit beside the toolbar"
  );
  const button = view.document.getElementById("otherActionsButton");
  const initialBounds = button.getBoundingClientRect();
  const clickPoint = {
    x: initialBounds.left + initialBounds.width / 2,
    y: initialBounds.top + initialBounds.height / 2,
  };

  // Switch from the displayed short sender to the long sender and back,
  // checking More’s position and hit target in both directions.
  for (const message of [messages[1], messages[0]]) {
    const loaded = BrowserTestUtils.waitForEvent(view, "MsgLoaded");
    view.displayMessage(message.folder.getUriForMsg(message));
    await loaded;
    Assert.lessOrEqual(
      sender.getBoundingClientRect().right,
      toolbar.getBoundingClientRect().left,
      "Sender details and message actions should occupy separate columns"
    );
    const bounds = button.getBoundingClientRect();
    for (const edge of ["left", "top", "width", "height"]) {
      Assert.lessOrEqual(
        Math.abs(bounds[edge] - initialBounds[edge]),
        1,
        `More’s ${edge} should stay unchanged when switching senders`
      );
    }
    Assert.ok(
      button.contains(
        view.document.elementFromPoint(clickPoint.x, clickPoint.y)
      ),
      "The original More click point should still hit More after switching senders"
    );
  }
  for (const width of [420, 320]) {
    await setMessageWidth(width);
    const senderRect = sender.getBoundingClientRect();
    const toolbarRect = toolbar.getBoundingClientRect();
    Assert.ok(
      senderRect.right <= toolbarRect.left ||
        senderRect.bottom <= toolbarRect.top ||
        toolbarRect.bottom <= senderRect.top,
      "The sender and actions should not overlap in a narrow pane"
    );
    Assert.lessOrEqual(
      toolbarRect.right,
      view.innerWidth,
      "The actions should fit inside the reading pane"
    );
  }
});

add_task(async function test_addressDetailsDisclosure() {
  await setMessageWidth(420);
  const avatar = view.document.querySelector(
    "#expandedfromBox .recipient-avatar"
  );
  const collapsedAvatar = avatar.getBoundingClientRect();
  Assert.greater(collapsedAvatar.width, 0, "The sender avatar is visible");
  const date = view.document.getElementById("dateLabel");
  const range = view.document.createRange();
  range.selectNodeContents(date);
  Assert.equal(
    range.getClientRects().length,
    1,
    "The time occupies one line beside the subject"
  );

  const details = view.document.getElementById("messageAddressDetails");
  const toggle = view.document.getElementById("messageHeaderDetailsButton");
  Assert.equal(toggle.getAttribute("aria-controls"), details.id);
  Assert.equal(toggle.getAttribute("aria-expanded"), "false");
  Assert.ok(
    BrowserTestUtils.isHidden(details),
    "Address details start collapsed"
  );

  toggle.focus();
  EventUtils.synthesizeKey("KEY_Enter", {}, view);
  Assert.equal(toggle.getAttribute("aria-expanded"), "true");
  Assert.ok(
    BrowserTestUtils.isVisible(details),
    "The keyboard opens the details"
  );
  const expandedAvatar = avatar.getBoundingClientRect();
  Assert.equal(
    expandedAvatar.x,
    collapsedAvatar.x,
    "The avatar keeps its inline position"
  );
  Assert.equal(
    expandedAvatar.y,
    collapsedAvatar.y,
    "The avatar keeps its block position"
  );
  for (const [id, address] of [
    ["expandedtoBox", "sender@nul.invalid"],
    ["expandedreply-toBox", "people-ops@example.invalid"],
  ]) {
    const recipient = view.document.querySelector(`#${id} .header-recipient`);
    Assert.ok(
      BrowserTestUtils.isVisible(recipient),
      `${id} is visible in the details`
    );
    Assert.equal(
      recipient.emailAddress,
      address,
      "The native address is preserved"
    );
  }

  EventUtils.synthesizeKey("KEY_Enter", {}, view);
  Assert.equal(toggle.getAttribute("aria-expanded"), "false");
  Assert.ok(BrowserTestUtils.isHidden(details));
  Assert.equal(
    view.document.activeElement,
    toggle,
    "Focus stays on the disclosure"
  );
});

add_task(async function test_touchButtonSizing() {
  await setMessageWidth(720);
  const button = view.document.getElementById("hdrReplyButton");
  await SpecialPowers.pushPrefEnv({ set: [["mail.uidensity", 2]] });
  const header = view.document.getElementById("messageHeader");
  header.classList.add("message-header-buttons-only-icons");
  const iconHeight = button.getBoundingClientRect().height;
  Assert.greaterOrEqual(
    iconHeight,
    30,
    "The touch-mode Reply button should be at least 30px tall"
  );

  header.classList.remove("message-header-buttons-only-icons");
  // Exercise enlarged text with the icon-and-label toolbar setting.
  const adaptive = header.classList.contains("message-header-buttons-adaptive");
  registerCleanupFunction(() => {
    header.classList.toggle("message-header-buttons-adaptive", adaptive);
  });
  header.classList.remove("message-header-buttons-adaptive");
  view.document.documentElement.style.fontSize = "30px";
  const bounds = button.getBoundingClientRect();
  const label = button.querySelector(".toolbarbutton-text");
  Assert.ok(label, "Reply should have a label");
  const labelBounds = label.getBoundingClientRect();
  Assert.greater(
    bounds.height,
    iconHeight,
    "Reply should grow to accommodate a larger label"
  );
  Assert.greaterOrEqual(
    labelBounds.top,
    bounds.top,
    "The label should fit below the top of the button"
  );
  Assert.lessOrEqual(
    labelBounds.bottom,
    bounds.bottom,
    "The label should fit above the bottom of the button"
  );
});
