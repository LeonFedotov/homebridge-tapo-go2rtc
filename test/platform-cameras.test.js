"use strict";

// The platform with the real Homebridge API class and the real go2rtc binary,
// and cameras that never answer. It locks what a configuration of two cameras
// produces: two HomeKit cameras, two relay streams for each, and a relay that
// stops with Homebridge.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { existsSync, mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

const { HomebridgeAPI } = require("homebridge/lib/api");
const { User } = require("homebridge/lib/user");

const { CameraPlatform } = require("../dist/cameraPlatform");

const GO2RTC = join(__dirname, "..", "bin", "go2rtc");
const READY_TIMEOUT_MS = 20_000;
const STOP_TIMEOUT_MS = 5_000;

// This file runs in its own process, and both stand-ins below stay for its
// whole life. An accessory starts its status polling up to 3 s after setup and
// has no stop: the polling must reach no network and must not hold the process
// open after the test.
const realFetch = globalThis.fetch;
globalThis.fetch = (url, init) =>
  String(url).startsWith("http://127.0.0.1:")
    ? realFetch(url, init)
    : Promise.reject(new Error("no camera in this test"));

const realSetInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => realSetInterval(...args).unref();

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const until = async (condition, timeoutMs) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return true;
    await wait(50);
  }
  return false;
};

const silentLog = {
  prefix: "test",
  debug() {},
  info() {},
  warn() {},
  error() {},
  log() {},
};

const camera = (name, ipAddress) => ({
  name,
  ipAddress,
  username: "admin",
  password: "secret",
  streamUser: "user",
  streamPassword: "pass",
  disableMotionSensorAccessory: true,
});

const streamNames = (yaml) =>
  yaml
    .slice(yaml.indexOf("streams:"))
    .split("\n")
    .slice(1)
    .filter(Boolean)
    .map((line) => line.trim().split(":")[0]);

const relayAnswers = (port) =>
  realFetch(`http://127.0.0.1:${port}/api`, { signal: AbortSignal.timeout(500) }).then(
    (res) => res.ok,
    () => false
  );

test(
  "two cameras: two HomeKit cameras, four relay streams, relay stops at shutdown",
  { skip: existsSync(GO2RTC) ? false : "bin/go2rtc is missing (run npm install)" },
  async () => {
    const storage = mkdtempSync(join(tmpdir(), "tapo-platform-"));
    User.setStoragePath(storage);

    const api = new HomebridgeAPI();
    const published = [];
    api.on("publishExternalAccessories", (accessories) =>
      published.push(...accessories.map((accessory) => accessory.displayName))
    );

    try {
      const platform = new CameraPlatform(
        silentLog,
        {
          platform: "tapo-camera",
          cameras: [camera("Cam A", "192.0.2.10"), camera("Cam B", "192.0.2.11")],
        },
        api
      );

      assert.ok(
        await until(() => platform.sourceProvider.isReady(), READY_TIMEOUT_MS),
        "the relay did not become ready"
      );
      await wait(300); // anything else the platform publishes comes right after the relay

      assert.deepEqual([...published].sort(), ["Cam A", "Cam B"]);

      const yaml = readFileSync(join(storage, "tapo-camera-ng", "go2rtc.yaml"), "utf8");
      assert.deepEqual(streamNames(yaml), [
        "cam-a_main",
        "cam-a_sub",
        "cam-b_main",
        "cam-b_sub",
      ]);
      assert.doesNotMatch(yaml, /exec:/);

      const apiPort = Number(yaml.match(/api:\n {2}listen: "127\.0\.0\.1:(\d+)"/)[1]);
      assert.equal(await relayAnswers(apiPort), true);

      api.signalShutdown();

      assert.equal(platform.sourceProvider.isReady(), false);
      assert.ok(
        await until(async () => !(await relayAnswers(apiPort)), STOP_TIMEOUT_MS),
        "the relay still answers after shutdown"
      );
    } finally {
      api.signalShutdown();
      rmSync(storage, { recursive: true, force: true });
    }
  }
);
