/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// mailCommon.js
/* globals gViewWrapper, MailServices */

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  DisplayNameUtils: "resource:///modules/DisplayNameUtils.sys.mjs",
  Gloda: "resource:///modules/gloda/GlodaPublic.sys.mjs",
});

/**
 * Resolve a snapshot of a Gloda query. The folder thread is already available
 * while the optional cross-folder lookup runs.
 *
 * @param {Function} startQuery - Starts a query with the supplied listener.
 * @returns {Promise<object[]>}
 */
function collectItems(startQuery) {
  return new Promise(resolve => {
    startQuery({
      onItemsAdded() {},
      onItemsModified() {},
      onItemsRemoved() {},
      onQueryCompleted(collection) {
        resolve(collection.items);
      },
    });
  });
}

/**
 * A chronological thread with one expanded native message reader.
 *
 * @tagname conversation-view
 * @fires conversation-message-changed - The expanded nsIMsgDBHdr, or null
 *   when the user collapses the last open message.
 */
class ConversationView extends HTMLElement {
  #main;
  #total;
  #title;
  #details;
  #openRow;
  #sizeObserver;
  #folderHeaders = new Set();
  #rows = new Map();
  #followNewest = false;
  #formatDate = new Intl.DateTimeFormat(Services.locale.appLocalesAsBCP47, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  /** @type {nsIMsgDBHdr[]} */
  messages = [];

  /** @type {?nsIMsgDBHdr} */
  currentMessage = null;

  /** @type {?XULBrowser} */
  messageBrowser = null;

  connectedCallback() {
    if (this.shadowRoot) {
      this.l10n.connectRoot(this.shadowRoot);
      return;
    }

    this.hidden = true;
    const root = this.attachShadow({ mode: "open" });
    const stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = "chrome://messenger/skin/conversation-view.css";
    root.append(
      stylesheet,
      document
        .getElementById("conversationViewTemplate")
        .content.cloneNode(true)
    );

    this.l10n = new DOMLocalization([
      "messenger/conversationview/conversationView.ftl",
    ]);
    this.l10n.connectRoot(root);
    this.#main = root.getElementById("mainConversation");
    this.#total = root.querySelector(".total");
    this.#title = root.querySelector(".title");
    this.#details = root.querySelector(".details");
    root.addEventListener("focusin", () => this.keepCurrentMessage());
  }

  disconnectedCallback() {
    this.clear();
    this.l10n.disconnectRoot(this.shadowRoot);
  }

  /**
   * @param {nsIMsgDBHdr[]} headers - Members of the thread in the active DB view.
   * @param {?nsIMsgDBHdr} [selectedHeader] - Explicitly chosen message, if any.
   */
  show(headers, selectedHeader = null) {
    this.clear();
    if (!headers.length) {
      return;
    }

    // Unified folders can contain multiple physical copies of a sent message.
    // Keep the exact selected copy for commands such as Reply or Archive.
    const unique = new Map();
    const selectedURI = selectedHeader?.folder.getUriForMsg(selectedHeader);
    let active;
    for (const header of headers) {
      const uri = header.folder.getUriForMsg(header);
      const key = header.messageId ? `id:${header.messageId}` : uri;
      if (uri == selectedURI) {
        active = header;
        unique.set(key, header);
      } else if (!unique.has(key)) {
        unique.set(key, header);
      }
    }
    this.messages = [...unique.values()].sort((a, b) => a.date - b.date);
    this.#folderHeaders = new Set(headers);
    this.#followNewest = !selectedHeader;
    const subject = this.messages[0].mime2DecodedSubject;
    this.#title.textContent = subject;
    this.#title.title = subject;

    const rows = document.createDocumentFragment();
    for (const message of this.messages) {
      rows.append(this.#createRow(message));
    }
    this.#main.append(rows);
    this.#updateCounts();
    this.hidden = false;
    this.scrollTop = 0;
    active ??= this.messages.at(-1);
    this.#openMessage(this.#rows.get(active), active);
    if (
      Services.prefs.getBoolPref(
        "mailnews.database.global.indexer.enabled",
        false
      )
    ) {
      this.#includeIndexedMessages(this.#folderHeaders).catch(console.error);
    }
  }

  /**
   * @param {nsIMsgDBHdr} message
   * @param {string} [bodyId] - Reuse the disclosure's ID when a saved draft replaces it.
   * @returns {HTMLElement} A collapsed disclosure with sender and timestamp.
   */
  #createRow(message, bodyId = `thread-message-${this.#rows.size}`) {
    const template = document.getElementById("conversationViewMessageTemplate");
    const row = template.content.firstElementChild.cloneNode(true);
    row.dataset.messageId = message.messageId;
    const decoded = message.mime2DecodedAuthor;
    const addresses = MailServices.headerParser.parseDecodedHeader(decoded);
    const sender = addresses[0];
    const name =
      addresses.length == 1
        ? lazy.DisplayNameUtils.formatDisplayName(
            sender.email,
            sender.name,
            "from"
          ) ||
          sender.name ||
          sender.email
        : lazy.DisplayNameUtils.formatDisplayNameList(decoded, "from");
    row.querySelector(".sender").textContent = name;
    const avatar = row.querySelector(".sender-monogram");
    const { initials, tone } = lazy.DisplayNameUtils.getMonogram(name);
    avatar.textContent = initials;
    avatar.dataset.tone = tone;

    const date = new Date(message.date / 1000);
    const time = row.querySelector("time");
    time.textContent = this.#formatDate.format(date);
    time.dateTime = date.toISOString();
    time.title = date.toLocaleString();

    const body = row.querySelector(".message-body");
    body.id = bodyId;
    const button = row.querySelector("button");
    button.title = decoded;
    button.setAttribute("aria-controls", body.id);
    button.addEventListener("click", () => {
      this.keepCurrentMessage();
      if (row == this.#openRow) {
        this.#closeMessage();
        this.#notifySelection();
      } else {
        this.#openMessage(row, message);
      }
    });
    this.#rows.set(message, row);
    return row;
  }

  /**
   * Insert indexed copies from other folders without detaching the open reader
   * or its focused control. The folder snapshot also identifies stale queries.
   *
   * @param {Set<nsIMsgDBHdr>} folderHeaders
   */
  async #includeIndexedMessages(folderHeaders) {
    const anchors = await collectItems(listener =>
      lazy.Gloda.getMessageCollectionForHeaders([...folderHeaders], listener)
    );
    if (folderHeaders != this.#folderHeaders) {
      return;
    }
    const indexed = anchors.find(item => item.folderMessage);
    if (!indexed) {
      return;
    }
    const members = await collectItems(listener =>
      indexed.conversation.getMessagesCollection(listener)
    );
    if (folderHeaders != this.#folderHeaders) {
      return;
    }
    const ids = new Set(
      this.messages.map(header => header.messageId).filter(Boolean)
    );
    const uris = new Set(
      this.messages.map(header => header.folder.getUriForMsg(header))
    );
    const additional = [];
    for (const member of members) {
      if (ids.has(member.headerMessageID)) {
        continue;
      }
      const header = member.folderMessage;
      if (!header) {
        continue;
      }
      const uri = header.folder.getUriForMsg(header);
      if (uris.has(uri)) {
        continue;
      }
      uris.add(uri);
      if (header.messageId) {
        ids.add(header.messageId);
      }
      additional.push(header);
    }
    if (!additional.length) {
      return;
    }

    this.messages = [...this.messages, ...additional].sort(
      (a, b) => a.date - b.date
    );
    let nextRow = null;
    for (let index = this.messages.length - 1; index >= 0; index--) {
      const message = this.messages[index];
      let row = this.#rows.get(message);
      if (!row) {
        row = this.#createRow(message);
        this.#main.insertBefore(row, nextRow);
      }
      nextRow = row;
    }
    this.#updateCounts();
    const newest = this.messages.at(-1);
    // Gecko can focus the document inside a XUL browser without sending a
    // focusin event to its containing shadow root.
    if (
      this.#followNewest &&
      !this.shadowRoot.activeElement &&
      newest != this.currentMessage
    ) {
      this.#openMessage(this.#rows.get(newest), newest);
    }
  }

  #updateCounts() {
    this.l10n.setAttributes(this.#total, "total-message-count", {
      count: this.messages.length,
    });
    this.updateUnreadCount();
  }

  /**
   * @param {nsIMsgDBHdr} [changedMessage] - For folder notifications, only
   *   update the count if the affected message belongs to this conversation.
   */
  updateUnreadCount(changedMessage) {
    if (changedMessage && !this.#rows.has(changedMessage)) {
      return;
    }
    const count = this.messages.filter(message => !message.isRead).length;
    this.#details.hidden = !count;
    if (count) {
      this.l10n.setAttributes(this.#details, "unread-message-count", { count });
    }
  }

  /** Keep focus and a draft attached to the reader as indexed messages arrive. */
  keepCurrentMessage() {
    this.#followNewest = false;
  }

  /**
   * Saving a draft replaces its message key. Keep the corresponding disclosure
   * attached to the saved copy, including when the user edits another row.
   *
   * @param {string} oldURI
   * @param {string} newURI
   */
  replaceSavedDraft(oldURI, newURI) {
    const oldHeader = this.messages.find(
      hdr => hdr.folder.getUriForMsg(hdr) === oldURI
    );
    if (!oldHeader) {
      return;
    }
    const header =
      MailServices.messageServiceFromURI(newURI).messageURIToMsgHdr(newURI);
    const wasOpen = this.currentMessage === oldHeader;
    if (wasOpen) {
      this.#closeMessage();
    }
    const oldRow = this.#rows.get(oldHeader);
    const row = this.#createRow(header, oldRow.querySelector(".message-body").id);
    oldRow.remove();
    this.#rows.delete(oldHeader);
    if (this.#folderHeaders.delete(oldHeader)) {
      this.#folderHeaders.add(header);
    }
    this.messages[this.messages.indexOf(oldHeader)] = header;
    this.messages.sort((a, b) => a.date - b.date);
    const next = this.messages[this.messages.indexOf(header) + 1];
    this.#main.insertBefore(row, this.#rows.get(next) ?? null);
    if (wasOpen) {
      this.#openMessage(row, header);
    }
  }

  /** Remove the thread and release the native message viewer. */
  clear() {
    this.#closeMessage();
    this.#main.replaceChildren();
    this.messages = [];
    this.#folderHeaders = new Set();
    this.#rows.clear();
    this.hidden = true;
  }

  #closeMessage() {
    if (!this.#openRow) {
      return;
    }
    this.#sizeObserver?.disconnect();
    this.#sizeObserver = null;
    this.messageBrowser.remove();
    this.#openRow
      .querySelector("button")
      .setAttribute("aria-expanded", "false");
    this.#openRow.querySelector(".message-body").hidden = true;
    this.#openRow = null;
    this.currentMessage = null;
    this.messageBrowser = null;
  }

  /**
   * @param {HTMLElement} row
   * @param {nsIMsgDBHdr} message
   */
  #openMessage(row, message) {
    this.#closeMessage();
    this.#openRow = row;
    this.currentMessage = message;
    const button = row.querySelector("button");
    button.setAttribute("aria-expanded", "true");
    const body = row.querySelector(".message-body");
    body.hidden = false;

    const browser = document.createXULElement("browser");
    this.messageBrowser = browser;
    browser.setAttribute("src", "about:message");
    browser.addEventListener(
      "aboutMessageLoaded",
      () => {
        if (browser != this.messageBrowser) {
          return;
        }
        this.#watchReaderInteraction(browser.contentWindow);
        browser.contentDocument
          .getElementById("singleMessage")
          .classList.add("in-conversation");
        browser.contentWindow.displayMessage(
          message.folder.getUriForMsg(message),
          this.#folderHeaders.has(message) ? gViewWrapper : null
        );
      },
      { once: true }
    );
    browser.addEventListener("MsgLoaded", () => {
      if (browser != this.messageBrowser) {
        return;
      }
      this.#fitMessage(browser);
      this.updateUnreadCount();
    });
    body.append(browser);
    browser.docShell.allowDNSPrefetch = false;
    this.#notifySelection();
    requestAnimationFrame(() => {
      if (row != this.#openRow) {
        return;
      }
      const view = this.getBoundingClientRect();
      const summary = button.getBoundingClientRect();
      // Keep a couple of preceding messages in view when opening a long thread.
      if (
        summary.top < view.top ||
        summary.bottom > view.bottom - view.height / 3
      ) {
        this.scrollTop +=
          summary.top - view.top - Math.min(90, view.height / 5);
      }
    });
  }

  /** @param {Window} reader - The native header or message body window. */
  #watchReaderInteraction(reader) {
    for (const type of ["focus", "pointerdown"]) {
      reader.addEventListener(type, this, { capture: true, once: true });
    }
  }

  handleEvent() {
    this.keepCurrentMessage();
  }

  #notifySelection() {
    this.dispatchEvent(
      new CustomEvent("conversation-message-changed", {
        bubbles: true,
        detail: this.currentMessage,
      })
    );
  }

  /**
   * Fit ordinary mail to its contents. The CSS height limit leaves long HTML
   * mail, zooming and large attachments scrollable inside the native reader.
   *
   * @param {XULBrowser} browser
   */
  #fitMessage(browser) {
    this.#sizeObserver?.disconnect();
    const pane = browser.contentWindow.getMessagePaneBrowser();
    const messageBody = pane.contentDocument?.body;
    if (!messageBody) {
      return;
    }

    this.#watchReaderInteraction(pane.contentWindow);
    this.#sizeObserver = new ResizeObserver(() => {
      if (browser != this.messageBrowser) {
        return;
      }
      const chromeHeight = browser.clientHeight - pane.clientHeight;
      const { marginTop, marginBottom } =
        pane.contentWindow.getComputedStyle(messageBody);
      const bodyHeight =
        messageBody.getBoundingClientRect().height +
        (parseFloat(marginTop) || 0) +
        (parseFloat(marginBottom) || 0);
      browser.style.blockSize = `${Math.ceil(bodyHeight + chromeHeight)}px`;
    });
    for (const element of [
      messageBody,
      browser.contentDocument.getElementById("singleMessage"),
      browser.contentDocument.getElementById("attachmentView"),
    ]) {
      this.#sizeObserver.observe(element);
    }
  }
}
customElements.define("conversation-view", ConversationView);
