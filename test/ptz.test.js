"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
  DEFAULT_PTZ_STEP_DEGREES,
  PTZ_STEP_BUTTONS,
  GET_PRESETS_REQUEST,
  resolveStepDegrees,
  moveRequest,
  gotoPresetRequest,
  parsePresets,
  homeKitName,
  planPresetSwitches,
  createPresetGoto,
  createSerialQueue,
  isPtzUnsupported,
  describePtzError,
} = require("../dist/ptz");
const { tapoErrorCode } = require("../dist/tapoError");

// --- TAPO request shapes (verified against pytapo's moveMotor / getPresets / setPreset) ---

test("move requests: relative motorMove, +x right / +y up, degrees as strings", () => {
  const move = (x, y) => ({
    method: "motorMove",
    params: { motor: { move: { x_coord: x, y_coord: y } } },
  });
  assert.deepEqual(moveRequest("left", 15), move("-15", "0"));
  assert.deepEqual(moveRequest("right", 15), move("15", "0"));
  assert.deepEqual(moveRequest("up", 30), move("0", "30"));
  assert.deepEqual(moveRequest("down", 30), move("0", "-30"));
});

test("preset requests: list and go-to", () => {
  assert.deepEqual(GET_PRESETS_REQUEST, {
    method: "getPresetConfig",
    params: { preset: { name: ["preset"] } },
  });
  assert.deepEqual(gotoPresetRequest("3"), {
    method: "motorMoveToPreset",
    params: { preset: { goto_preset: { id: "3" } } },
  });
});

test("step buttons: four directions with stable names", () => {
  assert.deepEqual(
    PTZ_STEP_BUTTONS.map((b) => [b.direction, b.name]),
    [
      ["left", "Pan Left"],
      ["right", "Pan Right"],
      ["up", "Tilt Up"],
      ["down", "Tilt Down"],
    ]
  );
});

test("step degrees: default, rounded, clamped to 1..180", () => {
  assert.equal(DEFAULT_PTZ_STEP_DEGREES, 15);
  assert.equal(resolveStepDegrees(undefined), 15);
  assert.equal(resolveStepDegrees(Number.NaN), 15);
  assert.equal(resolveStepDegrees(22.6), 23);
  assert.equal(resolveStepDegrees(0), 1);
  assert.equal(resolveStepDegrees(-5), 1);
  assert.equal(resolveStepDegrees(500), 180);
});

// --- Preset parsing and selection ---

test("parsePresets: zips the camera's parallel id/name arrays", () => {
  const result = {
    preset: {
      preset: {
        id: ["1", "2", 3],
        name: ["Door", "Couch", "Window"],
        position_pan: ["0.1", "0.2", "0.3"],
      },
    },
  };
  assert.deepEqual(parsePresets(result), [
    { id: "1", name: "Door" },
    { id: "2", name: "Couch" },
    { id: "3", name: "Window" },
  ]);
});

test("parsePresets: tolerates no presets, malformed and ragged responses", () => {
  assert.deepEqual(parsePresets(undefined), []);
  assert.deepEqual(parsePresets({}), []);
  assert.deepEqual(parsePresets({ preset: { preset: { id: [], name: [] } } }), []);
  assert.deepEqual(parsePresets({ preset: { preset: { id: "1", name: "x" } } }), []);
  assert.deepEqual(
    parsePresets({ preset: { preset: { id: ["1", "2"], name: ["Door", " "] } } }),
    [{ id: "1", name: "Door" }]
  );
});

test("homeKitName: keeps valid names, cleans what HomeKit would reject", () => {
  assert.equal(homeKitName("Front Door", "Preset 1"), "Front Door");
  assert.equal(homeKitName("Kid's Room", "Preset 1"), "Kid's Room");
  assert.equal(homeKitName("  #Door (left)! ", "Preset 1"), "Door left");
  assert.equal(homeKitName("Desk/Window", "Preset 1"), "Desk Window");
  assert.equal(homeKitName("Кухня", "Preset 1"), "Кухня");
  assert.equal(homeKitName("🚪", "Preset 4"), "Preset 4");
  assert.equal(homeKitName("A", "Preset 2"), "Preset A");
});

test("planPresetSwitches: no config → every preset found on the camera", () => {
  const plan = planPresetSwitches(undefined, [
    { id: "1", name: "Door" },
    { id: "2", name: "Couch" },
  ]);
  assert.deepEqual(plan, {
    switches: [
      { preset: "Door", label: "Door" },
      { preset: "Couch", label: "Couch" },
    ],
    missing: [],
  });
});

test("planPresetSwitches: configured names, matched case-insensitively, in config order", () => {
  const plan = planPresetSwitches(["couch", "Garden", " DOOR "], [
    { id: "1", name: "Door" },
    { id: "2", name: "Couch" },
  ]);
  assert.deepEqual(plan, {
    switches: [
      { preset: "Couch", label: "Couch" },
      { preset: "Door", label: "Door" },
    ],
    missing: ["Garden"],
  });
});

test("planPresetSwitches: camera unreachable at startup → trust the configured names", () => {
  const plan = planPresetSwitches(["Door", "door", "Couch", ""], undefined);
  assert.deepEqual(plan, {
    switches: [
      { preset: "Door", label: "Door" },
      { preset: "Couch", label: "Couch" },
    ],
    missing: [],
  });
});

test("planPresetSwitches: duplicate labels after cleaning stay unique", () => {
  const plan = planPresetSwitches(undefined, [
    { id: "1", name: "Door!" },
    { id: "2", name: "Door?" },
  ]);
  assert.deepEqual(
    plan.switches.map((s) => s.label),
    ["Door", "Door 2"]
  );
});

// --- Going to a preset by name ---

function presetGotoHarness(initial, cameraPresets) {
  const calls = { fetch: 0, goto: [] };
  const state = { presets: cameraPresets, failWith: undefined };
  const goto = createPresetGoto(
    async () => {
      calls.fetch += 1;
      return state.presets;
    },
    async (id) => {
      if (state.failWith) {
        const code = state.failWith;
        state.failWith = undefined;
        throw Object.assign(new Error("stale"), { code });
      }
      calls.goto.push(id);
    },
    initial
  );
  return { goto, calls, state };
}

test("createPresetGoto: resolves names from the startup list without refetching", async () => {
  const h = presetGotoHarness([{ id: "7", name: "Door" }], []);
  await h.goto("door");
  assert.deepEqual(h.calls, { fetch: 0, goto: ["7"] });
});

test("createPresetGoto: unknown name → refetches once (preset added since startup)", async () => {
  const h = presetGotoHarness([], [{ id: "2", name: "Couch" }]);
  await h.goto("Couch");
  await h.goto("Couch");
  assert.deepEqual(h.calls, { fetch: 1, goto: ["2", "2"] });
});

test("createPresetGoto: a name the camera does not have rejects with -64302", async () => {
  const h = presetGotoHarness(undefined, [{ id: "2", name: "Couch" }]);
  const err = await h.goto("Garden").then(
    () => assert.fail("expected rejection"),
    (e) => e
  );
  assert.equal(tapoErrorCode(err), -64302);
  assert.match(err.message, /Garden/);
});

test("createPresetGoto: a stale id clears the cache so the next tap refetches", async () => {
  const h = presetGotoHarness([{ id: "1", name: "Door" }], [{ id: "9", name: "Door" }]);
  h.state.failWith = -64321;
  await assert.rejects(h.goto("Door"));
  await h.goto("Door");
  assert.deepEqual(h.calls, { fetch: 1, goto: ["9"] });
});

// --- Command ordering ---

test("createSerialQueue: runs tasks one at a time, in order, surviving failures", async () => {
  const run = createSerialQueue();
  const log = [];
  const task = (name, ms, fail = false) => () =>
    new Promise((resolve, reject) =>
      setTimeout(() => {
        log.push(name);
        fail ? reject(new Error(name)) : resolve(name);
      }, ms)
    );
  const results = await Promise.allSettled([
    run(task("a", 20)),
    run(task("b", 1, true)),
    run(task("c", 1)),
  ]);
  assert.deepEqual(log, ["a", "b", "c"]);
  assert.deepEqual(
    results.map((r) => r.status),
    ["fulfilled", "rejected", "fulfilled"]
  );
});

// --- Error reporting ---

test("errors: unsupported-camera codes and human messages", () => {
  assert.equal(isPtzUnsupported(-40210), true);
  assert.equal(isPtzUnsupported(-40106), true);
  assert.equal(isPtzUnsupported(-40105), true);
  assert.equal(isPtzUnsupported(-64324), false);
  assert.equal(isPtzUnsupported(undefined), false);

  assert.match(describePtzError(-64324), /privacy mode/i);
  assert.match(describePtzError(-64303), /patrol/i);
  assert.match(describePtzError(-64304), /end of its pan\/tilt range/i);
  assert.match(describePtzError(-64302), /preset/i);
  assert.match(describePtzError(-40210), /not support/i);
  assert.equal(describePtzError(-12345), "camera error -12345");
});
