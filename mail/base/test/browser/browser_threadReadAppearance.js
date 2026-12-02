/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

const { MessageGenerator } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MessageGenerator.sys.mjs"
);

add_task(async function testUnreadThreadAppearance() {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["ui.prefersReducedMotion", 1],
      ["mail.threadpane.listview", 0],
    ],
  });
  const pane = document.getElementById("tabmail").currentAbout3Pane;
  const { threadTree } = pane;
  const account = MailServices.accounts.createLocalMailAccount();
  registerCleanupFunction(() => {
    MailServices.accounts.removeAccount(account, false);
  });
  const rootFolder = account.incomingServer.rootFolder.QueryInterface(
    Ci.nsIMsgLocalMailFolder
  );
  const folder = rootFolder
    .createLocalSubfolder("Unread appearance")
    .QueryInterface(Ci.nsIMsgLocalMailFolder);
  const generator = new MessageGenerator();
  folder.addMessageBatch(
    generator
      .makeMessages({ count: 3, msgsPerThread: 2 })
      .map(message => message.toMessageString())
  );
  const [parent, reply, standalone] = [...folder.messages];
  folder.markMessagesRead([parent, standalone], true);
  pane.displayFolder(folder.URI);
  pane.sortController.sortThreaded();
  goDoCommand("cmd_collapseAllThreads");

  function rowFor(message) {
    const index = pane.gDBView.findIndexOfMsgHdr(message, false);
    return threadTree.getRowAtIndex(index);
  }

  for (const [view, button] of [
    ["cards", "threadPaneCardsView"],
    ["table", "threadPaneTableView"],
    ["compact", "threadPaneCompactView"],
  ]) {
    pane.document.getElementById(button).doCommand();
    const isCard = view != "table";
    const subject = isCard ? ".subject" : ".subject-line";
    const sender = isCard ? ".sender" : ".correspondentcol-column";
    await TestUtils.waitForCondition(
      () =>
        threadTree.dataset.listView == view &&
        rowFor(parent)?.matches(".collapsed") &&
        rowFor(standalone)?.querySelector(subject),
      `The read and partially unread threads should appear in ${view} view`
    );
    const unread = rowFor(parent);
    const read = rowFor(standalone);
    for (const label of [sender, subject]) {
      Assert.greater(
        Number(getComputedStyle(unread.querySelector(label)).fontWeight),
        Number(getComputedStyle(read.querySelector(label)).fontWeight),
        `A collapsed thread with an unread reply should have a bolder ${label} in ${view} view`
      );
    }
    const surface = row =>
      isCard ? row.querySelector(".card-container") : row;
    Assert.notEqual(
      getComputedStyle(surface(unread)).backgroundColor,
      getComputedStyle(surface(read)).backgroundColor,
      `Unread and read rows should have distinct surfaces in ${view} view`
    );
  }

  goDoCommand("cmd_expandAllThreads");
  await TestUtils.waitForCondition(
    () =>
      !rowFor(parent).matches(".collapsed") &&
      rowFor(reply)?.querySelector(".subject"),
    "The thread should reveal the individual messages"
  );
  const weight = message =>
    getComputedStyle(rowFor(message).querySelector(".subject")).fontWeight;
  Assert.equal(
    weight(parent),
    weight(standalone),
    "The open thread's read parent should use regular text"
  );
  Assert.greater(
    Number(weight(reply)),
    Number(weight(parent)),
    "Its unread reply should use bold text"
  );
  folder.markMessagesRead([reply], true);
  await TestUtils.waitForCondition(
    () => weight(reply) == weight(standalone),
    "Marking the reply read should immediately remove emphasis"
  );
});
