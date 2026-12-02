/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

const { TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/TestUtils.sys.mjs"
);

/**
 * Send a message and wait until both the request and the socket have finished.
 *
 * @param {Function} Handler - Fake SMTP handler that closes during delivery.
 * @param {nsresult} expectedStatus - Expected terminal status.
 */
async function checkDisconnect(Handler, expectedStatus) {
  const server = setupServerDaemon(daemon => new Handler(daemon));
  server.start();
  const smtp = getBasicSmtpServer(server.port);
  const identity = getSmtpIdentity("sender@example.invalid", smtp);
  const statuses = [];
  try {
    smtp.sendMailMessage(
      do_get_file("data/message1.eml"),
      MailServices.headerParser.parseEncodedHeaderW(
        "recipient@example.invalid"
      ),
      [],
      identity,
      identity.email,
      null,
      null,
      false,
      Cc["@mozilla.org/messengercompose/computils;1"]
        .createInstance(Ci.nsIMsgCompUtils)
        .msgGenerateMessageId(identity, null),
      {
        onSendStart() {},
        onSendStop(serverURI, status) {
          statuses.push(status);
        },
      }
    );

    await TestUtils.waitForCondition(
      () =>
        statuses.length &&
        smtp.wrappedJSObject._freeConnections[0]?.socket.readyState == "closed",
      "The interrupted request should finish and release its closed connection"
    );
    Assert.deepEqual(
      statuses,
      [expectedStatus],
      "One terminal delivery status"
    );
  } finally {
    server.stop();
    MailServices.outgoingServer.deleteServer(smtp);
  }
}

add_task(async function testCloseAtRecipient() {
  class DropAtRecipient extends SMTP_RFC2821_handler {
    RCPT() {
      this.closing = true;
      return "";
    }
  }
  await checkDisconnect(DropAtRecipient, Cr.NS_ERROR_NET_INTERRUPT);
});

add_task(async function testCloseAfterRecipientRejected() {
  class RejectRecipient extends SMTP_RFC2821_handler {
    RCPT() {
      this.closing = true;
      return "550 Unknown recipient";
    }
  }
  await checkDisconnect(RejectRecipient, Cr.NS_ERROR_FAILURE);
});

add_task(async function testCloseAtEndOfData() {
  class DropAtEndOfData extends SMTP_RFC2821_handler {
    onMultiline(line) {
      if (this.expectingData && line == ".") {
        this.closing = true;
        return "";
      }
      return super.onMultiline(line);
    }
  }
  await checkDisconnect(DropAtEndOfData, Cr.NS_ERROR_NET_INTERRUPT);
});

add_task(async function testCloseAfterAcceptance() {
  class CloseAfterAcceptance extends SMTP_RFC2821_handler {
    onMultiline(line) {
      if (this.expectingData && line == ".") {
        this.closing = true;
      }
      return super.onMultiline(line);
    }
  }
  await checkDisconnect(CloseAfterAcceptance, Cr.NS_OK);
});
