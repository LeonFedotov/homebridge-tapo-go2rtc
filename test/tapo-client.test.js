"use strict";

const { test, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { TAPOCamera } = require("../dist/tapoCamera");

const silentLog = {
  prefix: "test",
  debug() {},
  info() {},
  warn() {},
  error() {},
  log() {},
};

const config = {
  name: "Test",
  ipAddress: "192.0.2.10",
  username: "admin",
  password: "secret",
  streamUser: "user",
  streamPassword: "pass",
};

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const reply = (body, status = 200) => ({ status, json: async () => body });

const basicInfoResponse = {
  error_code: 0,
  result: {
    error_code: 0,
    responses: [
      {
        method: "getDeviceInfo",
        error_code: 0,
        result: { device_info: { basic_info: { device_info: "C200", mac: "aa", sw_version: "1" } } },
      },
    ],
  },
};

/**
 * Fake camera on the legacy (unencrypted) login path. `apiReplies` is
 * consumed one per non-login request; logins always succeed with a fresh stok.
 */
function fakeCamera(apiReplies, { maxCalls = 50 } = {}) {
  const calls = { login: 0, api: 0, total: 0, bodies: [] };
  globalThis.fetch = async (_url, init) => {
    calls.total += 1;
    if (calls.total > maxCalls) throw new Error("runaway: too many requests to the camera");
    const body = JSON.parse(init.body);
    if (body.method === "login" && !body.params.password) {
      return reply({ error_code: -40401 }); // probe: not the secure (encrypt_type 3) flow
    }
    if (body.method === "login") {
      calls.login += 1;
      return reply({ error_code: 0, result: { stok: `stok-${calls.login}` } });
    }
    calls.api += 1;
    calls.bodies.push(body);
    const next = apiReplies.length > 1 ? apiReplies.shift() : apiReplies[0];
    return reply(next);
  };
  return calls;
}

test("expired stok (-40401): re-authenticates and retries the same request", async () => {
  const calls = fakeCamera([{ error_code: -40401 }, basicInfoResponse]);
  const camera = new TAPOCamera(silentLog, config);

  const info = await camera.getBasicInfo();

  assert.equal(info.device_info, "C200");
  assert.equal(calls.login, 2);
  assert.equal(calls.api, 2);
});

test("a camera that keeps failing: retries are bounded, then the request rejects", async () => {
  const calls = fakeCamera([{ error_code: -1 }]);
  const camera = new TAPOCamera(silentLog, config);

  await assert.rejects(camera.getBasicInfo(), /error_code -1/);
  assert.ok(calls.api <= 3, `expected at most 3 attempts, got ${calls.api}`);
});

const single = (method, error_code, result = {}) => ({
  error_code: 0,
  result: { error_code: 0, responses: [{ method, error_code, result }] },
});

test("movePtz: sends one motorMove inside multipleRequest", async () => {
  const calls = fakeCamera([single("motorMove", 0)]);
  const camera = new TAPOCamera(silentLog, config);

  await camera.movePtz("left", 15);

  assert.deepEqual(calls.bodies, [
    {
      method: "multipleRequest",
      params: {
        requests: [
          { method: "motorMove", params: { motor: { move: { x_coord: "-15", y_coord: "0" } } } },
        ],
      },
    },
  ]);
});

test("getPtzPresets / gotoPtzPreset: list presets, then go to one by id", async () => {
  const calls = fakeCamera([
    single("getPresetConfig", 0, { preset: { preset: { id: ["1", "2"], name: ["Door", "Couch"] } } }),
    single("motorMoveToPreset", 0),
  ]);
  const camera = new TAPOCamera(silentLog, config);

  assert.deepEqual(await camera.getPtzPresets(), [
    { id: "1", name: "Door" },
    { id: "2", name: "Couch" },
  ]);
  await camera.gotoPtzPreset("2");
  assert.deepEqual(calls.bodies[1].params.requests, [
    { method: "motorMoveToPreset", params: { preset: { goto_preset: { id: "2" } } } },
  ]);
});

test("a refused PTZ command rejects with the camera's error code", async () => {
  fakeCamera([single("motorMove", -64324)]);
  const camera = new TAPOCamera(silentLog, config);

  await assert.rejects(camera.movePtz("up", 15), (err) => err.code === -64324);
});

test("setStatus: a refused toggle keeps its 'Failed to perform' message", async () => {
  fakeCamera([single("setLensMaskConfig", -40210)]);
  const camera = new TAPOCamera(silentLog, config);

  await assert.rejects(camera.setStatus("eyes", true), /Failed to perform eyes action/);
});
