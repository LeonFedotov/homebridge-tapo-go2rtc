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
