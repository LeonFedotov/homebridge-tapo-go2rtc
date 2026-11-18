"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const hap = require("hap-nodejs");

const { addPtzServices } = require("../dist/ptzAccessory");

const RESET_MS = 20;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function harness({ presets = ["Door", "Couch"], stepButtons = true, failWith, delayMs = 0 } = {}) {
  const calls = [];
  const trace = [];
  const warnings = [];
  const log = { debug() {}, info() {}, warn: (m) => warnings.push(m), error() {} };
  const command = async (label) => {
    calls.push(label);
    trace.push(`start ${label}`);
    if (delayMs) await wait(delayMs);
    trace.push(`end ${label}`);
    if (failWith) throw Object.assign(new Error("nope"), { code: failWith });
  };
  const control = {
    move: (direction) => command(`move:${direction}`),
    gotoPreset: (name) => command(`preset:${name}`),
  };
  const accessory = new hap.Accessory("Cam", hap.uuid.generate("ptz-test"));
  const services = addPtzServices(hap, accessory, log, control, {
    presets: presets.map((p) => ({ preset: p, label: p })),
    stepButtons,
    resetMs: RESET_MS,
  });
  const on = (subtype) =>
    accessory
      .getServiceById(hap.Service.Switch, subtype)
      .getCharacteristic(hap.Characteristic.On);
  return { accessory, services, calls, trace, warnings, on };
}

test("adds four step switches and one switch per preset, with stable subtypes", () => {
  const h = harness();
  assert.deepEqual(
    h.services.map((s) => [s.subtype, s.getCharacteristic(hap.Characteristic.ConfiguredName).value]),
    [
      ["ptz-step-left", "Pan Left"],
      ["ptz-step-right", "Pan Right"],
      ["ptz-step-up", "Tilt Up"],
      ["ptz-step-down", "Tilt Down"],
      ["ptz-preset-door", "Door"],
      ["ptz-preset-couch", "Couch"],
    ]
  );
});

test("stepButtons: false → preset switches only", () => {
  const h = harness({ stepButtons: false });
  assert.deepEqual(
    h.services.map((s) => s.subtype),
    ["ptz-preset-door", "ptz-preset-couch"]
  );
});

test("tapping a step switch moves the camera, then the switch springs back off", async () => {
  const h = harness();
  const on = h.on("ptz-step-left");

  await on.handleSetRequest(true);
  assert.deepEqual(h.calls, ["move:left"]);
  assert.equal(await on.handleGetRequest(), false);

  await wait(RESET_MS * 3);
  assert.equal(on.value, false);
});

test("tapping a preset switch goes to that preset by its camera name", async () => {
  const h = harness();
  await h.on("ptz-preset-couch").handleSetRequest(true);
  assert.deepEqual(h.calls, ["preset:Couch"]);
});

test("switching off is a no-op", async () => {
  const h = harness();
  await h.on("ptz-step-up").handleSetRequest(false);
  await h.on("ptz-preset-door").handleSetRequest(false);
  assert.deepEqual(h.calls, []);
});

test("a camera refusal reports No Response to HomeKit and logs why", async () => {
  const h = harness({ failWith: -64324 });
  const on = h.on("ptz-step-down");

  await assert.rejects(on.handleSetRequest(true), (status) => status === hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  assert.equal(h.warnings.length, 1);
  assert.match(h.warnings[0], /Tilt Down/);
  assert.match(h.warnings[0], /privacy mode/i);
});

test("rapid taps on different switches reach the camera one at a time, in order", async () => {
  const h = harness({ delayMs: 10 });
  await Promise.all([
    h.on("ptz-step-left").handleSetRequest(true),
    h.on("ptz-step-up").handleSetRequest(true),
    h.on("ptz-preset-door").handleSetRequest(true),
  ]);
  assert.deepEqual(h.trace, [
    "start move:left",
    "end move:left",
    "start move:up",
    "end move:up",
    "start preset:Door",
    "end preset:Door",
  ]);
});
