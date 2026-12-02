/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// mailCommon.js
/* globals nsMsgViewIndex_None, gDBView: true, gViewWrapper: true */

const { XPCOMUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/XPCOMUtils.sys.mjs"
);
const { MailE10SUtils } = ChromeUtils.importESModule(
  "resource:///modules/MailE10SUtils.sys.mjs"
);
const { MailUtils } = ChromeUtils.importESModule(
  "resource:///modules/MailUtils.sys.mjs"
);
const { MailServices } = ChromeUtils.importESModule(
  "resource:///modules/MailServices.sys.mjs"
);
const { ShortcutUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/ShortcutUtils.sys.mjs"
);
const { ComposeUtils } = ChromeUtils.importESModule(
  "resource:///modules/ComposeUtils.sys.mjs"
);
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://messenger/content/lazy-findbar.mjs";

/**
 * Message pane.
 * Template ID: #messagePaneTemplate
 */
class MessagePane extends HTMLElement {
  constructor() {
    super();
    XPCOMUtils.defineLazyPreferenceGetter(
      this,
      "isConversationView",
      "mail.thread.conversation.enabled",
      false
    );
  }

  /**
   * The xul:browser responsible for rendering web pages.
   *
   * @type {?XULBrowser}
   */
  #webBrowser = null;
  get webBrowser() {
    return this.#webBrowser;
  }
  set webBrowser(val) {
    this.#webBrowser = val;
  }

  /**
   * If the web browser is not null and not hidden.
   *
   * @returns {boolean}
   */
  isWebBrowserVisible() {
    return this.webBrowser && !this.webBrowser.hidden;
  }

  /**
   * The findbar element for the web browser.
   *
   * @type {?MozFindbar}
   */
  get webFindbar() {
    return this.querySelector("#webBrowserFindToolbar");
  }

  /**
   * The xul:browser responsible for rendering single messages. This browser
   * always has about:message loaded.
   *
   * @type {?XULBrowser}
   */
  #messageBrowser = null;
  get messageBrowser() {
    return this.#messageBrowser;
  }
  set messageBrowser(val) {
    this.#messageBrowser = val;
    this.#messageBrowser.docShell.allowDNSPrefetch = false;
  }

  /**
   * If the message browser is not null and not hidden.
   *
   * @returns {boolean}
   */
  isMessageBrowserVisible() {
    return this.messageBrowser && !this.messageBrowser.hidden;
  }

  /** The native reader for the single message or expanded conversation card. */
  get activeMessageBrowser() {
    if (this.conversationView && !this.conversationView.hidden) {
      return this.conversationView.messageBrowser;
    }
    return this.isMessageBrowserVisible() ? this.messageBrowser : null;
  }

  /**
   * The findbar element for the message browser.
   *
   * @type {?MozFindbar}
   */
  get messageFindbar() {
    return this.activeMessageBrowser?.contentDocument?.querySelector(
      "#findToolbar"
    );
  }

  /**
   * The xul:browser responsible for rendering multiple messages.
   *
   * @type {?XULBrowser}
   */
  #multiMessageBrowser = null;
  get multiMessageBrowser() {
    return this.#multiMessageBrowser;
  }
  set multiMessageBrowser(val) {
    this.#multiMessageBrowser = val;
    this.#multiMessageBrowser.docShell.allowDNSPrefetch = false;
  }

  /**
   * If the multimessage browser is not null and not hidden.
   *
   * @returns {boolean}
   */
  isMultiMessageBrowserVisible() {
    return this.multiMessageBrowser && !this.multiMessageBrowser.hidden;
  }

  /**
   * The findbar element for the multi message browser.
   *
   * @type {?MozFindbar}
   */
  get multiMessageFindbar() {
    return this.querySelector("#multiMessageViewFindToolbar");
  }

  /**
   * Simple helper boolean to allow clearing the message pane without hiding the
   * start page if not needed.
   *
   * @type {boolean}
   */
  #keepStartPageOpen = false;

  #selectedMessageURI = null;

  #draftId(card) {
    return (
      card.querySelector("browser").contentWindow?.gMsgCompose?.compFields
        .draftId || card.dataset.initialDraftUri
    );
  }

  #findDraftCard(uri) {
    return Array.from(this.querySelectorAll(".reader-compose")).find(
      card => this.#draftId(card) === uri
    );
  }

  #releaseUneditedDraft(card) {
    if (!card.inert || card.dataset.composeKind !== "draft") {
      return;
    }
    const editor = card.querySelector("browser").contentWindow;
    if (
      editor?.composeEditorReady &&
      !editor.gSaveOperationInProgress &&
      !editor.gSendOperationInProgress &&
      !editor.hasPendingComposeChanges()
    ) {
      card.remove();
    }
  }

  /** Update the editor when the selected message or conversation card changes. */
  showSelectedMessageComposer(header) {
    this.#selectedMessageURI = header?.folder?.getUriForMsg(header) ?? null;
    this.#showComposer(this.#selectedMessageURI);
    if (header) {
      this.editSelectedDraft(header);
    }
    for (const card of this.querySelectorAll(".reader-compose[inert]")) {
      this.#releaseUneditedDraft(card);
    }
  }

  /** Use the native draft decoder to restore the saved MIME body and fields. */
  editSelectedDraft(header) {
    if (
      !Services.prefs.getBoolPref("mail.compose.inReader", true) ||
      !header.folder?.isSpecialFolder(Ci.nsMsgFolderFlags.Drafts, true)
    ) {
      return false;
    }
    const uri = header.folder.getUriForMsg(header);
    if (uri !== this.#selectedMessageURI) {
      return false;
    }
    if (this.#findDraftCard(uri) || this.#pendingDrafts.has(uri)) {
      return true;
    }
    // A draft already being edited elsewhere must have only one writable copy.
    if (ComposeUtils.findDraftEditor(uri)) {
      return false;
    }
    const type = Ci.nsIMsgCompType.Draft;
    const [identity] = MailUtils.getIdentityForHeader(header, type);
    if (!identity) {
      return false;
    }
    this.#requestDraft(header, {
      type,
      format: Ci.nsIMsgCompFormat.Default,
      identity,
      originalMsgURI: uri,
    });
    return true;
  }

  hasDraftEditor(uri) {
    return this.#pendingDrafts.has(uri) || !!this.#findDraftCard(uri);
  }

  /** Show the draft selected in the folder, or the last reply opened for this message. */
  #showComposer(uri, target) {
    const cards = this.querySelectorAll(".reader-compose");
    if (target === undefined) {
      target = Array.from(cards).find(
        card =>
          (uri && this.#draftId(card) === uri) ||
          (card.dataset.uri === uri && card.hasAttribute("data-current"))
      );
    }
    if (target) {
      this.conversationView?.keepCurrentMessage();
    }
    for (const card of cards) {
      card.inert = card !== target;
      const editingSelectedDraft =
        card === target && !!uri && this.#draftId(card) === uri;
      card.toggleAttribute("data-editing-selected-draft", editingSelectedDraft);
      if (card === target) {
        card.classList.toggle(
          "compose-solo",
          editingSelectedDraft
            ? !this.conversationView || this.conversationView.hidden
            : !card.dataset.uri || card.dataset.uri !== uri
        );
      }
    }
  }

  focusOpenDraft(uri) {
    const card = this.#findDraftCard(uri);
    if (!card && !this.#pendingDrafts.has(uri)) {
      return false;
    }
    if (this.#selectedMessageURI !== uri) {
      const hdr = MailServices.messageServiceFromURI(uri).messageURIToMsgHdr(uri);
      window.selectMessage(hdr);
    }
    if (card) {
      this.#showComposer(uri, card);
      card.querySelector("browser").focus();
    }
    return true;
  }

  canCloseEditors() {
    return Array.from(this.querySelectorAll(".reader-compose browser")).every(
      frame => frame.contentWindow.ComposeCanClose?.() !== false
    );
  }

  #pendingDrafts = new Map();

  async #requestDraft(draft, request) {
    const uri = draft.folder.getUriForMsg(draft);
    if (this.#pendingDrafts.has(uri)) {
      return;
    }
    this.#pendingDrafts.set(uri, request);
    try {
      const params = await ComposeUtils.loadReaderDraft(draft, request.identity);
      request = this.#pendingDrafts.get(uri);
      if (window.closed || !this.isConnected) {
        return;
      }
      if (this.#selectedMessageURI === request.originalMsgURI) {
        this.openComposer(request, params);
      } else if (this.#selectedMessageURI === uri) {
        // The user selected the draft while its parent reply was loading.
        this.openComposer(
          {
            type: Ci.nsIMsgCompType.Draft,
            format: Ci.nsIMsgCompFormat.Default,
            originalMsgURI: uri,
          },
          params
        );
      }
    } catch (error) {
      console.error("Could not open the saved draft in the reader", error);
    } finally {
      this.#pendingDrafts.delete(uri);
    }
  }

  /** Find the newest saved reply, preferring the selected message's parent link. */
  #findSavedReply(params) {
    const folder = MailUtils.getExistingFolder(params.identity.draftsFolderURI);
    if (!folder || !folder.getTotalMessages(false)) {
      return null;
    }
    const parent = params.origMsgHdr;
    const ids = new Set([parent.messageId]);
    for (let i = 0; i < parent.numReferences; i++) {
      ids.add(parent.getStringReference(i));
    }
    if (!this.conversationView?.hidden) {
      for (const hdr of this.conversationView?.messages ?? []) {
        ids.add(hdr.messageId);
      }
    }
    ids.delete("");
    let best = null;
    let bestRank = 0;
    for (const draft of folder.messages) {
      const disposition = draft.getStringProperty("queuedDisposition");
      const identity = draft.getStringProperty("X-Identity-Key");
      if (
        (disposition && disposition !== "replied") ||
        (identity
          ? identity !== params.identity.key
          : !MailServices.headerParser
              .parseEncodedHeader(draft.author)
              .some(
                address =>
                  address.email.toLowerCase() ===
                  params.identity.email.toLowerCase()
              ))
      ) {
        continue;
      }
      const count = draft.numReferences;
      const last = count && draft.getStringReference(count - 1);
      let rank = 0;
      if (
        draft.getStringProperty("origURIs") === params.originalMsgURI ||
        (last && last === parent.messageId)
      ) {
        rank = 2;
      } else {
        for (let i = 0; i < count; i++) {
          if (ids.has(draft.getStringReference(i))) {
            rank = 1;
            break;
          }
        }
      }
      if (
        rank &&
        (rank > bestRank || (rank === bestRank && draft.date > best.date))
      ) {
        best = draft;
        bestRank = rank;
      }
    }
    return best;
  }

  openComposer(params, decodedDraft = null) {
    this.conversationView?.keepCurrentMessage();
    const uri = params.originalMsgURI || "";
    // A sender-only reply and a reply-all can have very different recipients.
    // Each mode/format keeps its own draft and editing history.
    const mode = `${params.type}/${params.format}`;
    const siblings = Array.from(
      this.querySelectorAll(".reader-compose")
    ).filter(card => card.dataset.uri === uri);
    const existing = siblings.find(card => card.dataset.mode === mode);
    for (const card of siblings) {
      card.toggleAttribute("data-current", card === existing);
    }
    this.#showComposer(uri, existing || null);
    if (existing) {
      existing.querySelector("browser").focus();
      return;
    }

    if (
      !decodedDraft &&
      params.origMsgHdr &&
      params.type !== Ci.nsIMsgCompType.ForwardAsAttachment
    ) {
      const draft = this.#findSavedReply(params);
      if (draft) {
        const draftURI = draft.folder.getUriForMsg(draft);
        const live = this.#findDraftCard(draftURI);
        if (live) {
          live.dataset.uri = uri;
          live.toggleAttribute("data-current", true);
          this.#showComposer(uri, live);
          live.querySelector("browser").focus();
          return;
        }
        if (this.#pendingDrafts.has(draftURI)) {
          this.#pendingDrafts.set(draftURI, params);
          return;
        }
        const otherEditor = ComposeUtils.findDraftEditor(draftURI);
        if (otherEditor) {
          otherEditor.focus();
          return;
        }
        this.#requestDraft(draft, params);
        return;
      }
    }

    const card = document.createElement("section");
    card.className = "reader-compose";
    if (decodedDraft) {
      card.dataset.initialDraftUri = decodedDraft.composeFields.draftId;
    }
    card.dataset.uri = uri;
    card.dataset.mode = mode;
    const kind =
      params.type === Ci.nsIMsgCompType.Draft
        ? "draft"
        : params.type === Ci.nsIMsgCompType.ForwardAsAttachment
          ? "forward"
          : uri
            ? "reply"
            : "new";
    card.dataset.composeKind = kind;
    card.toggleAttribute("data-current", true);
    card.classList.toggle("compose-solo", !uri);
    const header = document.createElement("header");
    const title = document.createElement("strong");
    document.l10n.setAttributes(title, `reader-compose-${kind}`);
    const close = document.createElement("button");
    close.className = "icon-button icon-only reader-compose-close";
    document.l10n.setAttributes(close, "reader-compose-close");
    header.append(title);
    if (uri) {
      const expand = document.createElement("button");
      expand.className = "icon-button icon-only reader-compose-expand";
      document.l10n.setAttributes(expand, "reader-compose-expand");
      expand.addEventListener("click", () => {
        const expanded = card.classList.toggle("compose-expanded");
        document.l10n.setAttributes(
          expand,
          expanded ? "reader-compose-restore" : "reader-compose-expand"
        );
      });
      header.append(expand);
    }
    header.append(close);
    const frame = document.createXULElement("browser");
    frame.setAttribute("type", "content");
    const source =
      "chrome://messenger/content/messengercompose/messengercompose.xhtml";
    const initialize = event => {
      if (
        event.target !== frame.contentDocument ||
        event.target.documentURI !== source
      ) {
        return;
      }
      frame.removeEventListener("DOMDocElementInserted", initialize, true);
      const editor = frame.contentWindow;
      editor.arguments = [decodedDraft ?? params];
      editor.document.documentElement.setAttribute("data-reader-compose", kind);
      editor.addEventListener("reader-draft-replaced", event => {
        const { oldURI, newURI } = event.detail;
        if (card.dataset.uri === oldURI) {
          card.dataset.uri = newURI;
        }
        this.conversationView?.replaceSavedDraft(oldURI, newURI);
      });
      if (kind === "draft") {
        editor.addEventListener(
          "compose-editor-ready",
          () => this.#releaseUneditedDraft(card),
          { once: true }
        );
      }
      editor.addEventListener("reader-compose-finished", event => {
        if (event.target === editor) {
          const wasVisible = !card.inert;
          card.remove();
          if (card.hasAttribute("data-current")) {
            const previous = Array.from(
              this.querySelectorAll(".reader-compose")
            ).findLast(item => item.dataset.uri === uri);
            if (previous) {
              previous.toggleAttribute("data-current", true);
              if (wasVisible) {
                this.#showComposer(uri, previous);
                previous.querySelector("browser").focus();
                return;
              }
            }
          }
          if (wasVisible) {
            const entry = this.querySelector(
              ".reader-reply-entry:not([hidden]) button"
            );
            (entry || window.threadTree)?.focus();
          }
        }
      });
    };
    frame.addEventListener("DOMDocElementInserted", initialize, true);
    close.addEventListener("click", () =>
      frame.contentWindow.goDoCommand("cmd_close")
    );
    frame.setAttribute("src", source);
    card.append(header, frame);
    this.append(card);
    this.#showComposer(uri, card);
  }

  connectedCallback() {
    if (this.hasConnected) {
      return;
    }
    this.hasConnected = true;

    const template = document
      .getElementById("messagePaneTemplate")
      .content.cloneNode(true);
    this.append(template);
    this.querySelector(".reader-open-first").addEventListener("click", () =>
      window.threadPane.openFirstMessage()
    );

    this.webBrowser = this.querySelector("#webBrowser");
    this.messageBrowser = this.querySelector("#messageBrowser");
    this.multiMessageBrowser = this.querySelector("#multiMessageBrowser");
    const entry = this.querySelector(".reader-reply-entry");
    const key = window.top.document.getElementById("key_reply");
    if (key) {
      entry.querySelector("kbd").textContent =
        ShortcutUtils.prettifyShortcut(key);
    }
    entry.querySelector("button").addEventListener("click", event => {
      this.activeMessageBrowser?.contentWindow.commandController.doCommand(
        "cmd_reply",
        event
      );
    });
    const updateReplyEntry = () => {
      const reader = this.activeMessageBrowser?.contentWindow;
      const message = reader?.gMessage;
      const excluded =
        Ci.nsMsgFolderFlags.Drafts |
        Ci.nsMsgFolderFlags.Templates |
        Ci.nsMsgFolderFlags.Queue;
      entry.hidden =
        !message ||
        message.folder?.isSpecialFolder(excluded, true) ||
        ["rss", "nntp"].includes(message.folder?.server.type) ||
        !reader.commandController.isCommandEnabled("cmd_reply");
      if (entry.hidden) {
        return;
      }
      const address = MailServices.headerParser.parseEncodedHeader(
        message.getStringProperty("replyTo") || message.author
      )[0];
      const ownMessage = MailServices.accounts.allIdentities.some(
        identity =>
          identity.email?.toLowerCase() === address?.email?.toLowerCase()
      );
      const label = entry.querySelector(".reader-reply-label");
      if (address?.name && !ownMessage) {
        document.l10n.setAttributes(label, "reader-reply-to-sender", {
          sender: address.name,
        });
      } else {
        document.l10n.setAttributes(label, "reader-write-reply");
      }
    };
    this.messageBrowser.addEventListener("MsgLoaded", updateReplyEntry);
    this.addEventListener("conversation-message-changed", event => {
      const header = event.detail;
      entry.hidden = true;
      this.showSelectedMessageComposer(header);
      this.conversationView.messageBrowser?.addEventListener(
        "MsgLoaded",
        updateReplyEntry
      );
    });
  }

  /**
   * Wait for all the child browsers to load and be ready for consumption.
   *
   * @returns {Promise}
   */
  async isReady() {
    if (
      this.messageBrowser.contentDocument.readyState != "complete" ||
      this.messageBrowser.contentWindow.location.href == "about:blank"
    ) {
      await new Promise(resolve => {
        this.messageBrowser.addEventListener("load", resolve, {
          capture: true,
          once: true,
        });
      });
    }

    if (
      this.multiMessageBrowser.contentDocument.readyState != "complete" ||
      this.multiMessageBrowser.contentWindow.location.href == "about:blank"
    ) {
      await new Promise(resolve => {
        this.multiMessageBrowser.addEventListener("load", resolve, {
          capture: true,
          once: true,
        });
      });
    }
  }

  handleEvent(event) {
    switch (event.type) {
      case "request-message-clear":
        this.clearAll();
        break;
    }
  }

  /**
   * Dispatch a bubbling "request-messages-selection" event to request message
   * selection.
   * Expand threads as needed and include matching row indices in
   * `detail.indices`.
   * Focus the visible message pane browser after selection.
   *
   * @param {nsIMsgDBHdr[]} messages - The messages represented by the clicked
   *   summary item.
   */
  #requestMessagesSelection(messages) {
    this.dispatchEvent(
      new CustomEvent("request-messages-selection", {
        bubbles: true,
        detail: {
          indices: messages
            .map(m => gDBView.findIndexOfMsgHdr(m, true))
            .filter(i => i != nsMsgViewIndex_None),
        },
      })
    );
    this.visibleMessagePaneBrowser()?.focus();
  }

  /**
   * Simple method to dispatch an event requesting the update of the selection
   * count wherever we display it.
   */
  #requestSelectedCountUpdate() {
    this.dispatchEvent(
      new CustomEvent("request-count-update", {
        bubbles: true,
      })
    );
  }

  /**
   * If the message pane is currently being collapsed by the splitter.
   *
   * @returns {boolean}
   */
  #isCollapsed() {
    return this.classList.contains("collapsed-by-splitter");
  }

  /**
   * Ensure all message pane browsers are blank. Default behavior is to not clear
   * the web browser, if the start page is still being displayed.
   *
   * @param {object} [options]
   * @param {boolean} [options.alwaysClearWebBrowser] - Clear the web browser,
   *    even if it is still displaying the start page.
   */
  clearAll(options) {
    this.#hideCurrentFindBar();
    if (options?.alwaysClearWebBrowser) {
      this.#keepStartPageOpen = false;
    }
    if (!this.#keepStartPageOpen) {
      this.clearWebPage();
    }
    this.#clearMessage();
    this.#clearMessages();
  }

  /**
   * Ensure the web page browser is blank.
   */
  clearWebPage() {
    this.#keepStartPageOpen = false;
    this.webBrowser.hidden = true;
    this.webBrowser.docShellIsActive = false;
    MailE10SUtils.loadAboutBlank(this.webBrowser);
  }

  /**
   * Display a web page in the web page browser. If `url` is not given, or is
   * "about:blank", the web page browser is cleared and hidden.
   *
   * @param {string} url - The URL to load.
   * @param {object} [params] - Any params to pass to MailE10SUtils.loadURI.
   */
  displayWebPage(url, params) {
    if (this.#isCollapsed()) {
      return;
    }

    if (!url || url == "about:blank") {
      this.clearWebPage();
      return;
    }

    this.#clearMessage();
    this.#clearMessages();

    MailE10SUtils.loadURI(this.webBrowser, url, params);
    this.webBrowser.docShellIsActive = window.tabOrWindow.selected;
    this.webBrowser.hidden = false;
  }

  /**
   * Ensure the message browser is not displaying a message.
   */
  #clearMessage() {
    this.querySelector(".reader-reply-entry").hidden = true;
    this.showSelectedMessageComposer(null);
    if (this.conversationView && !this.conversationView.hidden) {
      this.conversationView.clear();
    }

    this.messageBrowser.hidden = true;
    this.messageBrowser.contentWindow.displayMessage?.();
  }

  /**
   * Display a single message in the message browser. If `messageURI` is not
   * given, the message browser is cleared and hidden.
   *
   * @param {?string} messageURI - The URI representing the selected message, or
   *   null if nothing is selected.
   */
  displayMessage(messageURI) {
    this.#requestSelectedCountUpdate();

    // Hide the findbar of webview pane or multimessage pane if opened.
    const switchingMessages = !this.messageBrowser.hidden;
    if (!switchingMessages) {
      this.#hideCurrentFindBar();
    }

    if (this.#isCollapsed()) {
      return;
    }

    if (!messageURI) {
      // Clear both single and multimessage in case we come from either of those
      // states.
      this.#clearMessage();
      this.#clearMessages();
      return;
    }

    this.clearWebPage();
    this.#clearMessages();

    this.querySelector(".reader-reply-entry").hidden = true;
    this.messageBrowser.contentWindow.displayMessage(messageURI, gViewWrapper);
    this.messageBrowser.hidden = false;
    this.showSelectedMessageComposer(this.messageBrowser.contentWindow.gMessage);
  }

  /**
   * Display one folder thread, keeping its native reader and editor together.
   *
   * @param {nsIMsgDBHdr[]} headers - Members of the thread in the current view.
   * @param {?nsIMsgDBHdr} selected - Explicitly selected row, or null for newest.
   */
  displayConversation(headers, selected) {
    this.#requestSelectedCountUpdate();
    if (this.#isCollapsed()) {
      return;
    }

    if (!this.conversationView || this.conversationView.hidden) {
      this.#hideCurrentFindBar();
      this.clearWebPage();
      this.#clearMessage();
      this.#clearMessages();
    }
    if (!this.conversationView) {
      ChromeUtils.importESModule(
        "chrome://messenger/content/conversation-view.mjs",
        {
          global: "current",
        }
      );
      this.conversationView = document.createElement("conversation-view");
      this.querySelector(".reader-reply-entry").before(this.conversationView);
    }
    this.conversationView.show(headers, selected);
  }

  /**
   * Ensure the multi-message browser is not displaying messages.
   */
  #clearMessages() {
    if (this.conversationView && !this.conversationView.hidden) {
      this.conversationView.clear();
    }

    this.multiMessageBrowser.hidden = true;
    this.multiMessageBrowser.contentWindow.gMessageSummary?.clear();
  }

  /**
   * Display messages in the multi-message browser. For a single message, use
   * `displayMessage` instead. If `messages` is not given, or an empty array,
   * the multi-message browser is cleared and hidden.
   *
   * @param {nsIMsgDBHdr[]} messages - The array of selected message headers, if
   *   available.
   */
  displayMessages(messages = []) {
    this.#requestSelectedCountUpdate();

    const viewingMultiMessage = this.isMultiMessageBrowserVisible();
    if (!viewingMultiMessage) {
      // Ensure we hide the findbar if we're not jumping between
      // multi message views.
      this.#hideCurrentFindBar();
    }

    if (this.#isCollapsed()) {
      return;
    }

    if (messages.length == 0) {
      // Clear both single and multimessage in case we come from either of those
      // states.
      this.#clearMessage();
      this.#clearMessages();
      return;
    }

    this.clearWebPage();
    this.#clearMessage();

    const getThreadId = message =>
      gDBView.getThreadContainingMsgHdr(message).getRootHdr().messageKey;
    const firstThreadId = getThreadId(messages.at(0));
    const isSingleThread = messages.every(m => getThreadId(m) == firstThreadId);

    this.multiMessageBrowser.contentWindow.gMessageSummary.summarize(
      isSingleThread ? "thread" : "multipleselection",
      messages,
      gDBView,
      msgs => this.#requestMessagesSelection(msgs)
    );

    this.multiMessageBrowser.hidden = false;
    this.dispatchEvent(new CustomEvent("MsgsLoaded", { bubbles: true }));

    if (!viewingMultiMessage) {
      return;
    }

    // Check if we can continue the search.
    if (this.multiMessageFindbar && !this.multiMessageFindbar.hidden) {
      this.multiMessageFindbar.onFindAgainCommand(false);
    }
  }

  /**
   * Hide the findbar, in all of messageBrowser, multimessageBrowser,
   * or webBrowser.
   */
  #hideCurrentFindBar() {
    // Multi message view.
    this.multiMessageFindbar?.clear();
    this.multiMessageFindbar?.close();

    // Single message view.
    this.messageFindbar?.clear();
    this.messageFindbar?.close();

    // Web Browser view.
    this.webFindbar?.clear();
    this.webFindbar?.close();
  }

  /**
   * Show the start page in the web page browser. The start page will remain
   * shown until a message is displayed.
   */
  showStartPage() {
    this.#keepStartPageOpen = true;
    let url = Services.urlFormatter.formatURLPref("mailnews.start_page.url");
    if (/^mailbox:|^imap:|^pop:|^s?news:|^nntp:/i.test(url)) {
      console.warn(`Can't use ${url} as mailnews.start_page.url`);
      Services.prefs.clearUserPref("mailnews.start_page.url");
      url = Services.urlFormatter.formatURLPref("mailnews.start_page.url");
    }
    this.displayWebPage(url);
  }

  /**
   * Helper function for the zoom commands, which returns the browser that is
   * currently visible in the message pane or null if no browser is visible.
   *
   * @returns {?XULElement} - A XUL browser or null.
   */
  visibleMessagePaneBrowser() {
    if (this.isWebBrowserVisible()) {
      return this.webBrowser;
    }

    if (this.activeMessageBrowser) {
      // If the message browser is the one visible, actually return the
      // element showing the message's content, since that's the one zoom
      // commands should apply to.
      return (
        this.activeMessageBrowser.contentWindow.getMessagePaneBrowser?.() ??
        null
      );
    }

    if (this.isMultiMessageBrowserVisible()) {
      return this.multiMessageBrowser;
    }

    return null;
  }

  /**
   * Helper function that returns true if one of the three browser panes are
   * visible, and false otherwise.
   *
   * @returns {boolean} - Whether a browser pane is visible or not.
   */
  browserPaneVisible() {
    return (
      this.isWebBrowserVisible() ||
      !!this.activeMessageBrowser ||
      this.isMultiMessageBrowserVisible()
    );
  }

  /**
   * Helper function to trigger a command from within the message browser
   * command controller.
   *
   * @param {string} command - The XUL command that needs to be triggered.
   */
  doMessageBrowserCommand(command) {
    this.activeMessageBrowser?.contentWindow.commandController?.doCommand(
      command
    );
  }

  /**
   * Helper function to check if a XUL command is enabled for the message
   * browser command controller.
   *
   * @param {string} command - The XUL command that needs to be checked.
   * @returns {boolean}
   */
  isMessageBrowserCommandEnabled(command) {
    return this.activeMessageBrowser?.contentWindow.commandController?.isCommandEnabled(
      command
    );
  }

  /**
   * Helper method to dispatch the cmd_find to the currently visible findbar.
   */
  onFindCommand() {
    if (this.activeMessageBrowser) {
      this.doMessageBrowserCommand("cmd_find");
      return;
    }

    if (this.isMultiMessageBrowserVisible()) {
      this.multiMessageFindbar.onFindCommand();
      return;
    }

    if (this.isWebBrowserVisible()) {
      this.webFindbar.onFindCommand();
    }
  }

  /**
   * Helper method to dispatch the cmd_findAgain to the currently visible
   * findbar.
   */
  onFindAgainCommand() {
    if (this.activeMessageBrowser) {
      this.doMessageBrowserCommand("cmd_findAgain");
      return;
    }

    if (this.isMultiMessageBrowserVisible()) {
      this.multiMessageFindbar.onFindAgainCommand(false);
      return;
    }

    if (this.isWebBrowserVisible()) {
      this.webFindbar.onFindAgainCommand(false);
    }
  }

  /**
   * Helper method to dispatch the cmd_findPrevious to the currently visible
   * findbar.
   */
  onFindPreviousCommand() {
    if (this.activeMessageBrowser) {
      this.doMessageBrowserCommand("cmd_findPrevious");
      return;
    }

    if (this.isMultiMessageBrowserVisible()) {
      this.multiMessageFindbar.onFindAgainCommand(true);
      return;
    }

    if (this.isWebBrowserVisible()) {
      this.webFindbar.onFindAgainCommand(true);
    }
  }
}
customElements.define("message-pane", MessagePane);
