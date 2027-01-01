"use strict";

// What a user of the plugin can see and set: the config schema, the README,
// the package description and the built modules. The HTML cameras and the
// mosaics are not part of this plugin, so none of these may offer them.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { existsSync, readdirSync, readFileSync } = require("node:fs");
const { join } = require("node:path");

const root = join(__dirname, "..");
const read = (file) => readFileSync(join(root, file), "utf8");

const pkg = JSON.parse(read("package.json"));
const schema = JSON.parse(read("config.schema.json"));

const REMOVED_OPTIONS = [
  "htmlCameras",
  "mosaics",
  "disableMosaics",
  "previewRefreshSeconds",
  "surfPath",
  "htmlFfmpegPath",
];
const REMOVED_WORDS = /html|mosaic|composite|x11grab|xvfb|\bsurf\b/i;

const filesUnder = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesUnder(join(dir, entry.name)) : [join(dir, entry.name)]
  );

test("config schema: the platform options are the cameras and go2rtcPath", () => {
  assert.deepEqual(Object.keys(schema.schema), ["cameras", "go2rtcPath"]);
});

test("config schema: no removed option and no word of the removed features", () => {
  const text = read("config.schema.json");
  for (const option of REMOVED_OPTIONS) {
    assert.ok(!text.includes(`"${option}"`), `config.schema.json still has ${option}`);
  }
  assert.doesNotMatch(text, REMOVED_WORDS);
});

test("README: no removed option and no word of the removed features", () => {
  const text = read("README.md");
  for (const option of REMOVED_OPTIONS) {
    assert.ok(!text.includes(option), `README.md still names ${option}`);
  }
  assert.doesNotMatch(text, REMOVED_WORDS);
});

test("package: description and keywords name no removed feature", () => {
  assert.doesNotMatch(pkg.description, REMOVED_WORDS);
  assert.deepEqual(
    pkg.keywords.filter((keyword) => REMOVED_WORDS.test(keyword)),
    []
  );
});

test("built plugin: no module and no option of the removed features", () => {
  const built = filesUnder(join(root, "dist")).filter((file) => file.endsWith(".js"));
  assert.ok(existsSync(join(root, "dist", "index.js")), "dist/index.js is missing");
  assert.deepEqual(
    built.filter((file) => REMOVED_WORDS.test(file.slice(root.length))),
    []
  );
  for (const file of built) {
    const text = readFileSync(file, "utf8");
    for (const option of REMOVED_OPTIONS) {
      assert.ok(!text.includes(option), `${file.slice(root.length + 1)} still reads ${option}`);
    }
  }
});

test("credit: the README links the original project, and the licence is the same", () => {
  assert.match(
    read("README.md"),
    /started as a fork of \[kopiro\/homebridge-tapo-camera\]\(https:\/\/github\.com\/kopiro\/homebridge-tapo-camera\)/
  );
  assert.equal(pkg.license, "ISC");
  assert.match(read("LICENSE"), /^ISC License/);
  assert.ok(
    pkg.contributors.some((person) => /original homebridge-tapo-camera author/.test(person.name)),
    "package.json no longer names the original author"
  );
});
