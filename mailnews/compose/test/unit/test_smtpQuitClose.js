/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Test that we close the connection ourselves when the server answers QUIT but
 * never closes the connection, which is what a server we can no longer reach
 * looks like.
 */

const { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);
const { TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/TestUtils.sys.mjs"
);

/**
 * Answers QUIT with 221 but leaves the connection open, like a server we can
 * no longer reach.
 */
class SMTP_no_close_on_quit_handler extends SMTP_RFC2821_handler {
  QUIT() {
    return "221 done";
  }
}

const server = setupServerDaemon(d => new SMTP_no_close_on_quit_handler(d));
server.start();
registerCleanupFunction(() => {
  server.stop();
});

add_task(async function testCloseAfterUnansweredQuit() {
  server.resetTest();
  const smtpServer = getBasicSmtpServer(server.port);
  const identity = getSmtpIdentity("sender@example.invalid", smtpServer);

  // Send QUIT right after the message instead of keeping the connection for a
  // second message.
  Services.prefs.setIntPref(
    "mail.smtpserver.default.max_messages_per_connection",
    1
  );

  const messageId = Cc["@mozilla.org/messengercompose/computils;1"]
    .createInstance(Ci.nsIMsgCompUtils)
    .msgGenerateMessageId(identity, null);

  const listener = new PromiseTestUtils.PromiseMsgOutgoingListener();
  const testFile = do_get_file("data/message1.eml");
  smtpServer.sendMailMessage(
    testFile,
    MailServices.headerParser.parseEncodedHeaderW("recipient@example.invalid"),
    [],
    identity,
    "sender@example.invalid",
    null,
    null,
    false,
    messageId,
    listener
  );

  await listener.promise;

  const pool = smtpServer.wrappedJSObject;
  await TestUtils.waitForCondition(
    () => pool._freeConnections.length == 1,
    "the client should be back in the pool after sending"
  );
  const client = pool._freeConnections[0];

  // The current timer is 5 seconds, but we are a bit more leniant here.
  await TestUtils.waitForCondition(
    () => client.socket.readyState != "open",
    "the client should close a connection the server left open after QUIT",
    250,
    40
  );
});

// The final acknowledgement determines whether a close means success or failure.
async function sendWithClosingServer(handler, expectedStatus) {
  const fixture = setupServerDaemon(d => new handler(d));
  fixture.start();
  registerCleanupFunction(() => fixture.stop());

  const smtp = getBasicSmtpServer(fixture.port);
  const identity = getSmtpIdentity("sender@example.invalid", smtp);
  const listener = new PromiseTestUtils.PromiseMsgOutgoingListener();
  const stopped =
    expectedStatus == Cr.NS_OK
      ? listener.promise
      : Assert.rejects(listener.promise, new RegExp(expectedStatus));
  smtp.sendMailMessage(
    do_get_file("data/message1.eml"),
    MailServices.headerParser.parseEncodedHeaderW("recipient@example.invalid"),
    [],
    identity,
    identity.email,
    null,
    null,
    false,
    Cc["@mozilla.org/messengercompose/computils;1"]
      .createInstance(Ci.nsIMsgCompUtils)
      .msgGenerateMessageId(identity, null),
    listener
  );
  await stopped;
}

add_task(async function testCloseDuringDelivery() {
  class DropAtRecipient extends SMTP_RFC2821_handler {
    RCPT() {
      this.closing = true;
      return ""; // Close without acknowledging the recipient.
    }
  }
  await sendWithClosingServer(DropAtRecipient, Cr.NS_ERROR_NET_INTERRUPT);
});

add_task(async function testCloseAfterAcceptance() {
  class CloseAfterData extends SMTP_RFC2821_handler {
    onMultiline(line) {
      if (this.expectingData && line == ".") {
        this.closing = true;
      }
      return super.onMultiline(line);
    }
  }
  await sendWithClosingServer(CloseAfterData, Cr.NS_OK);
});
