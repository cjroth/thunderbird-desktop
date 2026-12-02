/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const tabmail = document.getElementById("tabmail");
let win, doc;

add_setup(async function () {
  const tab = tabmail.openTab("contentTab", {
    url: "chrome://mochitests/content/browser/comm/mail/base/test/browser/widgets/files/glodaFacetResultMessage.xhtml",
  });

  info("Loading tab...");
  await BrowserTestUtils.browserLoaded(tab.browser);
  tab.browser.focus();

  win = tab.browser.contentWindow;
  doc = win.document;
  await win.customElements.whenDefined("facet-result-message");

  registerCleanupFunction(() => {
    tabmail.closeOtherTabs(tabmail.tabInfo[0]);
  });
});

/**
 * Append a result row in the same document as its custom element definition.
 *
 * @param {object} overrides - Gloda message fields for this case.
 * @returns {HTMLElement} The rendered result.
 */
function renderMessage(overrides) {
  const row = doc.createElement("facet-result-message");
  row.message = {
    subject: "Test subject",
    from: { value: "author@example.com", contact: { name: "Author" } },
    date: new Date(),
    read: true,
    recipients: [],
    ...overrides,
  };
  doc.body.appendChild(row);
  return row;
}

add_task(function testScanMessage() {
  const row = renderMessage({ subject: "Field notes", starred: true });

  const subject = row.querySelector("button.message-subject");
  Assert.equal(
    subject.textContent,
    "Field notes",
    "The subject should name the open action"
  );
  Assert.equal(
    row.querySelector(".message-author").textContent,
    "Author",
    "The sender should be visible"
  );
  Assert.equal(
    row.querySelector("time").dateTime,
    row.message.date.toISOString(),
    "The date should be available in machine-readable form"
  );
  Assert.equal(
    row.querySelector(".message-star").dataset.l10nId,
    "search-message-starred",
    "A star should expose a localized name"
  );
  Assert.ok(
    !row.querySelector("details").open,
    "Sender details should initially be collapsed"
  );
  Assert.ok(
    row
      .querySelector(".message-sender-details")
      .textContent.includes("author@example.com"),
    "The expanded details should contain the full sender address"
  );
  row.remove();
});

add_task(function testDetailsKeepEveryRecipientAndAttachment() {
  const addresses = ["alice", "bob", "carol", "dave", "erin"].map(name => ({
    contact: { name },
    value: name + "@example.com",
  }));
  const attachment = "Receipt for the winter ridge inspection, revision 3.pdf";
  const row = renderMessage({
    recipients: addresses,
    attachmentNames: [attachment],
    tags: [{ tag: "Fieldwork" }],
  });
  const details = row.querySelector("details");
  Assert.ok(!details.open, "Message details should initially be collapsed");
  details.querySelector("summary").click();
  Assert.ok(details.open, "The detail disclosure should expand");
  const recipients = details.querySelector(".message-recipients").textContent;
  for (const { contact, value } of addresses) {
    Assert.ok(
      recipients.includes(contact.name + " <" + value + ">"),
      "Each recipient name and address should be available in details"
    );
  }
  Assert.ok(
    details
      .querySelector(".message-attachments")
      .textContent.includes(attachment),
    "The complete filename should be available"
  );
  Assert.ok(
    details.querySelector(".message-tags").textContent.includes("Fieldwork"),
    "The message tag should be available"
  );
  row.remove();
});

add_task(function testResultSpacingAndDetails() {
  const list = doc.createElement("facet-results-message");
  list.classList.add("results");
  doc.body.appendChild(list);
  registerCleanupFunction(() => list.remove());
  const message = {
    subject: "Field notes and decisions from the winter inspection",
    from: { value: "engineering-and-inspection@example.invalid" },
    attachmentNames: ["WinterInspection".repeat(8) + ".pdf"],
    date: new Date(),
    read: true,
  };
  list.setMessages([message, { ...message, subject: "Next steps", read: false }]);
  const [first, next] = list.messagesNode.children;
  const details = first.querySelector("details");
  const rect = element => element.getBoundingClientRect();
  const weight = row =>
    Number(getComputedStyle(row.querySelector(".message-subject")).fontWeight);
  Assert.greater(weight(next), weight(first), "The unread subject should be bolder");

  for (const width of [320, 800]) {
    list.style.inlineSize = width + "px";
    details.open = false;
    Assert.less(
      rect(first).bottom,
      rect(next).top,
      "Adjacent search results should have breathing room"
    );
    const date = rect(first.querySelector("time"));
    const subject = rect(first.querySelector(".message-subject"));
    Assert.ok(
      date.left >= subject.right ||
        subject.left >= date.right ||
        date.bottom <= subject.top ||
        subject.bottom <= date.top,
      "The subject and date should have separate space"
    );
    details.querySelector("summary").click();
    Assert.ok(details.open, "The full attachment details should open");
    Assert.lessOrEqual(
      list.scrollWidth,
      list.clientWidth,
      "Long filenames and addresses should fit inside the result"
    );
    Assert.less(
      rect(details.querySelector(".message-details-content")).bottom,
      rect(next).top,
      "Expanded details should push subsequent results down"
    );
  }
  list.remove();
});

add_task(function testRankingPreservesTheVisiblePage() {
  const list = doc.createElement("facet-results-message");
  const more = doc.createElement("button");
  more.id = "showMore";
  doc.body.append(list, more);
  const messages = ["North", "East", "South"].map(subject => ({
    subject,
    from: { value: "author@example.com" },
    date: new Date(),
    read: true,
  }));
  list.setMessages(messages.slice(0, 2));

  const details = list.messagesNode.firstElementChild.querySelector("details");
  details.open = true;
  const disclosure = details.querySelector("summary");
  disclosure.focus();
  list.reorderMessages([messages[1], messages[0], messages[2]]);
  Assert.equal(doc.activeElement, disclosure);
  Assert.ok(details.open, "The reader's open details stay with their message");
  Assert.equal(list.messagesNode.lastElementChild.message, messages[0]);

  list.reorderMessages([messages[1], messages[2], messages[0]]);
  Assert.equal(list.messagesNode.childElementCount, 2);
  Assert.equal(list.messagesNode.lastElementChild.message, messages[2]);
  Assert.equal(doc.activeElement, more, "The focused message moved to the next page");
  list.setMessages([messages[1], messages[2], messages[0]], 2);
  const ids = Array.from(list.messagesNode.children, row => row.id);
  Assert.equal(new Set(ids).size, 3, "Every displayed row has a unique accessible ID");

  list.remove();
  more.remove();
});

add_task(function testIncompleteRecipientIdentities() {
  const row = renderMessage({
    recipients: [
      { contact: { name: "Chat room" } },
      { value: "unlisted@example.com" },
      { contact: {} },
    ],
  });
  const recipients = row.querySelector(".message-recipients").textContent;
  Assert.ok(
    recipients.includes("Chat room"),
    "A chat recipient can have a name only"
  );
  Assert.ok(
    recipients.includes("unlisted@example.com"),
    "An unknown contact should display its address"
  );
  Assert.ok(
    !recipients.includes("undefined"),
    "Missing identity fields should be omitted"
  );
  row.remove();
});

add_task(function testIndexedMatchesAcrossVisibleFields() {
  const subject = "  Résumé 東京旅行 plan <b>  ";
  const author = '"Zoë Kim" <project@example.invalid>';
  const body = "風".repeat(100) + "🦊 café plan " + "秋".repeat(150);
  const encoder = new TextEncoder();
  // SQLite's offsets() counts UTF-8 bytes, including the original whitespace.
  function hit(column, term, source, matched) {
    const start = source.indexOf(matched);
    return [
      column,
      term,
      encoder.encode(source.slice(0, start)).length,
      encoder.encode(matched).length,
    ].join(" ");
  }
  const offsets = [
    hit(0, 3, body, "plan"),
    hit(0, 4, body, "café"),
    hit(1, 0, subject, "東京旅"),
    hit(1, 1, subject, "京旅行"),
    hit(1, 3, subject, "plan"),
    hit(3, 5, author, "Zoë"),
    hit(3, 6, author, "project"),
  ].join(" ");
  let opened;
  const context = win.FacetContext;
  win.FacetContext = {
    collection: { stashedColumns: { 42: [offsets] } },
    showConversationInTab(row) {
      opened = row;
    },
  };
  const row = renderMessage({
    id: 42,
    subject,
    indexedBodyText: body,
    from: { contact: { name: "Zoë Kim" }, value: "project@example.invalid" },
    folderMessage: { mime2DecodedAuthor: author },
  });
  try {
    const marks = field =>
      Array.from(
        row.querySelectorAll(field + " mark"),
        mark => mark.textContent
      );
    Assert.deepEqual(marks(".message-subject"), ["東京旅行", "plan"]);
    Assert.deepEqual(marks(".message-author"), ["Zoë"]);
    Assert.deepEqual(marks(".message-body"), ["café", "plan"]);
    Assert.equal(row.subject.textContent, subject.trim());
    Assert.ok(
      !row.subject.querySelector("b"),
      "The subject stays literal text"
    );
    Assert.ok(
      row.snippet.textContent.startsWith("…") &&
        row.snippet.textContent.endsWith("…") &&
        !row.snippet.textContent.includes("\uFFFD"),
      "A long matched excerpt preserves Unicode at each cut"
    );
    Assert.equal(row.firstMatchText, "café", "Opening uses the first body hit");
    doc.getSelection().selectAllChildren(row.snippet);
    row.subject.querySelector("mark").click();
    Assert.equal(opened, row, "The highlighted subject still opens the result");
  } finally {
    doc.getSelection().removeAllRanges();
    row.remove();
    win.FacetContext = context;
  }
});

add_task(function testMatchesAreSpecificToTheIndexedField() {
  const context = win.FacetContext;
  win.FacetContext = {
    collection: { stashedColumns: { 1: ["1 0 0 4"], 2: [""] } },
  };
  const subjectHit = renderMessage({
    id: 1,
    subject: "Plan review",
    indexedBodyText: "Another plan",
  });
  const semanticOnly = renderMessage({
    id: 2,
    subject: "Plan review",
    indexedBodyText: "a".repeat(239) + "🦊tail",
  });
  try {
    Assert.equal(subjectHit.subject.querySelector("mark").textContent, "Plan");
    Assert.ok(!subjectHit.snippet.querySelector("mark"));
    Assert.equal(subjectHit.firstMatchText, undefined);
    Assert.ok(
      !semanticOnly.querySelector("mark"),
      "No literal hit was reported"
    );
    Assert.ok(semanticOnly.snippet.textContent.endsWith("🦊…"));
  } finally {
    subjectHit.remove();
    semanticOnly.remove();
    win.FacetContext = context;
  }
});
