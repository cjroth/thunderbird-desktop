/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { MailServices } = ChromeUtils.importESModule(
  "resource:///modules/MailServices.sys.mjs"
);

const { setTimeout, clearTimeout } = ChromeUtils.importESModule(
  "resource://gre/modules/Timer.sys.mjs"
);

const readerDraftRequests = new Map();
const expiredReaderDrafts = new WeakMap();

export var ComposeUtils = {
  isURLOfMessage,
  loadBlockedImage,
  loadReaderDraft,
  deliverReaderDraft,
  findDraftEditor,
};

/**
 * Find an existing editor, including a reader currently fetching the draft.
 *
 * @param {string} uri - Full message URI, including the owning folder.
 * @returns {?object} An editor with a focus() method.
 */
function findDraftEditor(uri) {
  for (const win of Services.wm.getEnumerator("mail:3pane")) {
    const tabmail = win.document.getElementById("tabmail");
    for (const tab of tabmail?.tabInfo ?? []) {
      if (tab.mode.name !== "mail3PaneTab") {
        continue;
      }
      const reader = tab.chromeBrowser.contentWindow;
      if (reader.messagePane?.hasDraftEditor(uri)) {
        return {
          focus() {
            tabmail.switchToTab(tab);
            reader.paneLayout.messagePaneVisible = true;
            reader.messagePane.focusOpenDraft(uri);
            win.focus();
          },
        };
      }
    }
  }
  for (const win of Services.wm.getEnumerator("msgcompose")) {
    if (win.gMsgCompose?.compFields.draftId === uri) {
      return win;
    }
  }
  return null;
}

/**
 * Ask Thunderbird's compose service to restore a draft. Its MIME decoder
 * delivers fields through a chrome shell, before that shell becomes visible.
 *
 * @param {nsIMsgDBHdr} draft
 * @param {nsIMsgIdentity} identity
 * @returns {Promise<nsIMsgComposeParams>}
 */
async function loadReaderDraft(draft, identity) {
  const uri = draft.folder.getUriForMsg(draft);
  const pending = readerDraftRequests.get(uri);
  if (pending) {
    return pending.promise;
  }
  const result = Promise.withResolvers();
  readerDraftRequests.set(uri, result);
  // Some offline IMAP fetches never return fields. Let the next selection
  // retry; a late callback from this request still belongs to the reader.
  const timeout = setTimeout(() => {
    expiredReaderDrafts.set(draft, (expiredReaderDrafts.get(draft) ?? 0) + 1);
    result.reject(new Error("Timed out loading the saved draft"));
  }, 30000);
  try {
    MailServices.compose.OpenComposeWindow(
      null,
      draft,
      uri,
      Ci.nsIMsgCompType.Draft,
      Ci.nsIMsgCompFormat.Default,
      identity,
      null,
      true
    );
    return await result.promise;
  } finally {
    clearTimeout(timeout);
    readerDraftRequests.delete(uri);
  }
}

/** Route libmime's decoded fields to the reader that requested this draft. */
function deliverReaderDraft(params) {
  const hdr = params.origMsgHdr;
  const uri = params.originalMsgURI || hdr?.folder?.getUriForMsg(hdr);
  const request = readerDraftRequests.get(uri);
  if (request) {
    if (params.type === Ci.nsIMsgCompType.Draft) {
      request.resolve(params);
    } else {
      request.reject(new Error("The message contained no saved draft fields"));
    }
    return true;
  }
  const expired = expiredReaderDrafts.get(hdr);
  if (expired) {
    if (expired === 1) {
      expiredReaderDrafts.delete(hdr);
    } else {
      expiredReaderDrafts.set(hdr, expired - 1);
    }
    return true;
  }
  return false;
}

/**
 * Convert the blocked content to a data URL.
 *
 * @param {string} url - (necko) URL to unblock.
 * @returns {string} the image as data: URL.
 * @throws {Error} if reading the data failed.
 */
function loadBlockedImage(url) {
  let filename;
  if (/^(file|chrome|moz-extension):/i.test(url)) {
    filename = url.split("/").at(-1);
  } else {
    const fnMatch = /[?&;]filename=([^?&]+)/.exec(url);
    filename = fnMatch?.[1] || "";
  }
  filename = decodeURIComponent(filename);
  const uri = Services.io.newURI(url);
  let contentType;
  if (filename) {
    try {
      contentType = Cc["@mozilla.org/mime;1"]
        .getService(Ci.nsIMIMEService)
        .getTypeFromURI(uri);
    } catch (ex) {
      contentType = "image/png";
    }

    if (!contentType.startsWith("image/")) {
      // Unsafe to unblock this. It would just be garbage either way.
      throw new Error(`Won't unblock; URL=${url}, contentType=${contentType}`);
    }
  } else {
    // Assuming image/png is the best we can do.
    contentType = "image/png";
  }
  const channel = Services.io.newChannelFromURI(
    uri,
    null,
    Services.scriptSecurityManager.getSystemPrincipal(),
    null,
    Ci.nsILoadInfo.SEC_ALLOW_CROSS_ORIGIN_SEC_CONTEXT_IS_NULL,
    Ci.nsIContentPolicy.TYPE_OTHER
  );
  const inputStream = channel.open();
  const stream = Cc["@mozilla.org/binaryinputstream;1"].createInstance(
    Ci.nsIBinaryInputStream
  );
  stream.setInputStream(inputStream);
  let streamData = "";
  try {
    while (stream.available() > 0) {
      streamData += stream.readBytes(stream.available());
    }
  } catch (e) {
    stream.close();
    throw new Error(`Couldn't read all data from URL=${url}`, { cause: e });
  }
  stream.close();
  const encoded = btoa(streamData);
  const dataURL =
    "data:" +
    contentType +
    (filename ? ";filename=" + encodeURIComponent(filename) : "") +
    ";base64," +
    encoded;

  return dataURL;
}

/**
 * Check whether a URL refers to the message with the given URL, or a part of
 * it. The URL must not merely start with the message URL: the message URL must
 * be followed by the start of a query, another query part or an IMAP section
 * ("/;section="), so that e.g. message number 2 does not match message
 * number 20.
 *
 * @param {string} aURL - The URL to check.
 * @param {string} aMsgURL - The URL of the message.
 * @returns {boolean} true if aURL refers to the message or a part of it.
 */
function isURLOfMessage(aURL, aMsgURL) {
  if (!aURL.startsWith(aMsgURL)) {
    return false;
  }
  if (
    aURL.length == aMsgURL.length ||
    aMsgURL.endsWith("?") ||
    aMsgURL.endsWith("&")
  ) {
    return true;
  }
  const rest = aURL.substring(aMsgURL.length);
  return ["?", "&", "#", "/;"].some(sep => rest.startsWith(sep));
}
