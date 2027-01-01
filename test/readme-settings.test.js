"use strict";

// The "Settings" section of the README explains every setting of the form
// that the Homebridge UI draws from config.schema.json. This file keeps the
// two in step: the same settings, in the order of the form, with the labels
// that the UI shows, the same required marks and the defaults of the code.
//
// An entry of the section is one list item of this shape:
//   - **Label** (`key`, required). Text.
//   - **Label** (`key`, default `value`). Text.
// The text can start on the next line.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const { join } = require("node:path");

const { DEFAULT_PTZ_STEP_DEGREES, MAX_PTZ_STEP_DEGREES } = require("../dist/ptz");
const { DEFAULT_SUB_TIER } = require("../dist/streaming/tierPolicy");

const root = join(__dirname, "..");
const read = (file) => readFileSync(join(root, file), "utf8");

const readme = read("README.md");
const schema = JSON.parse(read("config.schema.json"));
const cameraFields = schema.schema.cameras.items.properties;
const platformFields = schema.schema;

const sectionOf = (text, heading) => {
  const start = text.indexOf(`\n## ${heading}\n`);
  if (start < 0) return "";
  const rest = text.slice(start + 1);
  const next = rest.indexOf("\n## ", 1);
  return next < 0 ? rest : rest.slice(0, next);
};

const ENTRY = /^- \*\*(.+?)\*\* \(`([A-Za-z0-9]+)`, ([^)\n]+)\)\.\s+\S/gm;

const entries = [...sectionOf(readme, "Settings").matchAll(ENTRY)].map(
  ([, label, key, note]) => ({ label, key, note })
);
const entryOf = (key) => entries.find((entry) => entry.key === key);
const defaultIn = (key) => (entryOf(key)?.note.match(/^default `(.+)`$/) ?? [])[1];

// The form draws the list of cameras first, then each field of a camera, and
// the platform's own fields after the list.
const formOrder = [
  "cameras",
  ...Object.keys(cameraFields),
  ...Object.keys(platformFields).filter((key) => key !== "cameras"),
];

const requiredInForm = Object.keys(cameraFields).filter((key) => cameraFields[key].required);
const unknownKeys = (object, fields) => Object.keys(object).filter((key) => !(key in fields));

test("README settings: one entry for each setting of the form, in the order of the form", () => {
  assert.deepEqual(
    entries.map((entry) => entry.key),
    formOrder
  );
});

test("README settings: an entry carries the label that the UI shows", () => {
  const fields = { ...platformFields, ...cameraFields };
  const differ = entries
    .filter(({ key }) => fields[key]?.title)
    .filter(({ key, label }) => label !== fields[key].title)
    .map(({ key, label }) => `${key}: README "${label}", form "${fields[key].title}"`);
  assert.deepEqual(differ, []);
});

test("README settings: required is said where the form requires a value, and nowhere else", () => {
  const requiredInReadme = entries
    .filter((entry) => entry.note === "required")
    .map((entry) => entry.key);
  assert.deepEqual(requiredInReadme, requiredInForm);
});

test("README settings: the defaults are the defaults of the code and of the form", () => {
  assert.equal(defaultIn("ptzStepDegrees"), String(DEFAULT_PTZ_STEP_DEGREES));
  assert.equal(cameraFields.ptzStepDegrees.placeholder, DEFAULT_PTZ_STEP_DEGREES);
  assert.equal(cameraFields.ptzStepDegrees.maximum, MAX_PTZ_STEP_DEGREES);

  assert.equal(defaultIn("subBitrateKbps"), String(DEFAULT_SUB_TIER.approxBitrateKbps));
  assert.equal(cameraFields.subBitrateKbps.placeholder, DEFAULT_SUB_TIER.approxBitrateKbps);

  assert.equal(defaultIn("forceTier"), cameraFields.forceTier.default);
  assert.equal(defaultIn("pullInterval"), String(cameraFields.pullInterval.placeholder));

  const named = Object.keys(cameraFields).filter((key) => key.endsWith("AccessoryName"));
  assert.deepEqual(
    named.map((key) => defaultIn(key)),
    named.map((key) => cameraFields[key].placeholder)
  );
});

test("README settings: the example config has only settings of the form, and each required one", () => {
  const block = sectionOf(readme, "Settings").match(/```json\n([\s\S]+?)\n```/);
  assert.ok(block, "the Settings section has no json example");
  const platform = JSON.parse(block[1]);
  assert.equal(platform.platform, schema.pluginAlias);
  assert.deepEqual(unknownKeys(platform, { ...platformFields, platform: true }), []);
  assert.ok(platform.cameras.length > 0, "the example has no camera");
  assert.deepEqual(
    platform.cameras.flatMap((camera) => unknownKeys(camera, cameraFields)),
    []
  );
  assert.deepEqual(
    platform.cameras.flatMap((camera) => requiredInForm.filter((key) => !camera[key])),
    []
  );
});

test("config schema: every field of the form has a label and a help text", () => {
  const bare = Object.entries({ ...cameraFields, go2rtcPath: platformFields.go2rtcPath })
    .filter(([, field]) => !field.title || !field.description)
    .map(([key]) => key);
  assert.deepEqual(bare, []);
});

test("README: every picture exists and says what it shows", () => {
  const pictures = [...readme.matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g)].map(
    ([, alt, path]) => ({ alt, path })
  );
  const local = pictures.filter(({ path }) => !/^https?:/.test(path));
  assert.deepEqual(
    local.filter(({ path }) => !existsSync(join(root, path))).map(({ path }) => path),
    []
  );
  assert.deepEqual(
    pictures.filter(({ alt }) => alt.trim().length < 10).map(({ path }) => path),
    []
  );
});
