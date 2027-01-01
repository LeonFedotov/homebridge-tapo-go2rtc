"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const { SnapshotService } = require("../dist/streaming/snapshotService");

const silentLog = { debug() {}, info() {}, warn() {}, error() {} };

function harness() {
  const state = { fetches: 0, now: 0, cameraDown: false };
  const provider = {
    getFrame: async (cameraId) => {
      state.fetches += 1;
      if (state.cameraDown) throw new Error("camera dropped out");
      return Buffer.from(`${cameraId} frame ${state.fetches}`);
    },
  };
  const snapshots = new SnapshotService(silentLog, provider, "home", () => state.now);
  return { snapshots, state };
}

test("a picture is reused for five seconds, then fetched again", async () => {
  const { snapshots, state } = harness();

  assert.equal((await snapshots.get()).toString(), "home frame 1");
  state.now = 4_999;
  assert.equal((await snapshots.get()).toString(), "home frame 1");
  assert.equal(state.fetches, 1);

  state.now = 5_000;
  assert.equal((await snapshots.get()).toString(), "home frame 2");
  assert.equal(state.fetches, 2);
});

test("two requests at the same time share one fetch", async () => {
  const { snapshots, state } = harness();

  const [first, second] = await Promise.all([snapshots.get(), snapshots.get()]);

  assert.equal(first.toString(), "home frame 1");
  assert.equal(second.toString(), "home frame 1");
  assert.equal(state.fetches, 1);
});

test("camera drops out: the last picture is served for a minute, then the error", async () => {
  const { snapshots, state } = harness();
  await snapshots.get();

  state.cameraDown = true;
  state.now = 59_999;
  assert.equal((await snapshots.get()).toString(), "home frame 1");

  state.now = 60_000;
  await assert.rejects(snapshots.get(), /camera dropped out/);
});

test("no picture yet and the camera is down: the error reaches HomeKit", async () => {
  const { snapshots, state } = harness();
  state.cameraDown = true;

  await assert.rejects(snapshots.get(), /camera dropped out/);
});
