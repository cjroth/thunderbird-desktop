/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

const { isLightColor } = ChromeUtils.importESModule(
  "chrome://messenger/content/DarkReader.mjs"
);

add_task(function test_dimOnlyLightOpaqueCanvases() {
  Assert.ok(
    isLightColor("rgb(248, 247, 249)"),
    "A bright newsletter canvas can be dimmed"
  );
  Assert.ok(!isLightColor("#20242c"), "A dark canvas already limits glare");
  Assert.ok(
    !isLightColor("rgba(255, 255, 255, 0)"),
    "A transparent canvas has no known painted color"
  );
  Assert.ok(
    !isLightColor("not-a-color"),
    "An unknown canvas is left to the renderer"
  );
});
