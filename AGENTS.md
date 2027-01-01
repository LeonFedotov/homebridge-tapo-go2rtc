# AGENTS.md

Guidance for coding agents working in this repository.

> Merged from the former 9-line `AGENTS.md` and the fuller `CLAUDE.md`.
> opencode reads `AGENTS.md` **instead of** `CLAUDE.md` when both exist, so
> everything an agent needs must live in this file.

## What this is

`homebridge-tapo-go2rtc` — a hard fork of kopiro/homebridge-tapo-camera that
replaces the `homebridge-camera-ffmpeg` streaming layer with a **buffered
go2rtc source**, and adds **pan/tilt switches**. The Homebridge platform name
is still `tapo-camera` (config compatibility); the npm package and `PLUGIN_ID`
are `homebridge-tapo-go2rtc`.

The HTML virtual cameras and the mosaics are not in `main` and are not
released. Their code lives on the branch `experimental/html-cameras-and-mosaics`.
Do not name that branch in the README, `package.json` or `config.schema.json`.

Kept from upstream (don't rewrite without reason): `src/tapoCamera.ts` (TAPO
encrypted API client), `src/onvifCamera.ts` (ONVIF motion), the toggle/motion
accessories and status polling in `src/cameraAccessory.ts`.

## Architecture

Everything is a **go2rtc stream** on localhost; HomeKit sessions read the relay,
never the camera.

- `src/streaming/go2rtcManager.ts` — supervises the bundled go2rtc child
  (pinned version + sha256 in `scripts/download-go2rtc.mjs`), generates
  localhost-only config, exposes `getSourceUrl`/`getFrame`. Each camera is two
  RTSP sources, one per tier: `<id>_main` and `<id>_sub`.
- `src/streaming/tierPolicy.ts` — pure: negotiated w/h/bitrate → `{source, mode:
  copy|encode, ...}`. Copy when the budget carries the tier's native bitrate.
- `src/streaming/ffmpegArgs.ts` — pure argv for the per-session TAPO encoder
  (copy/encode × audio). Locked by tests.
- `src/streaming/streamingDelegate.ts` — `TapoStreamingDelegate` (TAPO cameras:
  tiers, audio, RECONFIGURE with damping).
- `src/streaming/snapshotService.ts` — snapshots from the relay's frame
  endpoint: a frame is reused for 5 s, concurrent requests share one fetch, and
  the last good frame is served for up to 60 s when the camera drops out.
- `src/cameraPlatform.ts` wires it all; `src/cameraAccessory.ts` keeps the TAPO
  path.
- **Pan/tilt** (`enablePTZ`): HomeKit has no PTZ characteristics, so moves are
  momentary switches. `src/ptz.ts` is pure (TAPO `motorMove` /
  `getPresetConfig` / `motorMoveToPreset` shapes, preset parsing + selection,
  HomeKit-safe names); `src/ptzAccessory.ts` adds the switches and serializes
  taps; `TAPOCamera.executeSingle` sends one request and rejects with a
  `TapoApiError` (`src/tapoError.ts`) carrying the camera's `error_code`.

## Commands

```bash
npm install              # postinstall downloads the pinned go2rtc for this arch
npm run lint             # eslint, --max-warnings=0
npm test                 # tsc + node --test against dist/ (runs every file in test/, the integration script too)
npm run test:integration # real go2rtc + synthetic camera → SRTP; no hardware
npm run build            # tsc → dist/
```

`dist/` is gitignored, never committed. It ships in the npm tarball (`files`),
and `prepare` builds it on `npm install` from git or a local tarball. Tests run
against `dist/`, which is why `npm test` builds first.

## Hard-won constraints (do not regress — each cost a debugging cycle)

- **`-payload_type` from the request on every RTP output.** ffmpeg defaults to
  96; iOS silently discards mismatched packets → eternal spinner, healthy logs.
- **Honor the negotiated bitrate/resolution.** An uncapped stream shoved through
  a ~300 kbps relay never assembles on the client (spinner) while snapshots
  still work — that symptom = bitrate over budget or first-frame latency, NOT
  necessarily payload type.
- **x264 rate control is frame-count-timed.** ABR/VBV are valid only on CFR
  input. All relay streams here are CFR.
- **ffmpeg drops options after the last output URL** — output URL stays last
  (tests enforce it).
- **Child processes:** drain stderr (debug), `error` handlers everywhere,
  identity-guard respawns (`session.ffmpeg !== child` → ignore), backoff.
- **TAPO API retries must bypass the request de-dupe.** `apiRequest` coalesces
  identical in-flight requests; a re-auth retry routed back through it awaits
  its own pending promise and never settles (HomeKit "No Response", a camera
  never published). Retries call `sendAPIRequest` and are capped
  (`test/tapo-client.test.js`).
- **PTZ services exist before publishing.** The camera is an external
  accessory, so its services are created before `publishExternalAccessories`
  and presets are listed at startup; if the control API is down then, the
  configured `ptzPresets` names are used and resolved to ids on tap.
- **Config surface** (`disableAudio`, `forceTier`, `subBitrateKbps`, `enablePTZ`,
  `ptzPresets`, `ptzStepDegrees`, `disablePTZStepAccessories`, camera
  fields; `go2rtcPath`) must stay in sync across `src/cameraAccessory.ts` /
  `src/cameraPlatform.ts`, `config.schema.json`, and the README
  (`test/release-surface.test.js` checks that none of them offers an option of
  the unreleased features).
- **The README explains every setting of the form.** Its "Settings" section has
  one entry for each field of `config.schema.json`, in the order of the form,
  with the label that the Homebridge UI shows, the key and the default
  (`test/readme-settings.test.js`). When you add, rename or remove a setting,
  change the schema, the README entry and the code together. The pictures in
  `docs/images/` are real screenshots of the form with invented values: take
  them again when a label or a help text changes.

## Testing philosophy

Pure argv/policy modules have exact-value unit tests — when you change an
ffmpeg flag deliberately, update the locked test in the same commit and note the
HomeKit testing done (local AND remote/Home-Hub relay). The integration harness
proves the whole relay→session→SRTP path with a synthetic camera, so most
regressions are caught without hardware. The platform is tested with the real
Homebridge API class and the real go2rtc binary
(`test/platform-cameras.test.js`): two cameras give two HomeKit cameras and four
relay streams, and the relay stops at shutdown. The TAPO client is tested
against a fake camera (`globalThis.fetch` stub, legacy login path) and the PTZ
switches against real `hap-nodejs` services; actual motor movement still needs
a PTZ camera.

## Development & Publishing

- TypeScript; the package manager is **`npm`** (not pnpm).
- **Never run `npm publish` locally.** `.github/workflows/publish.yml` publishes
  to npm via OIDC when a version tag (e.g. `v2.9.0`) is pushed.
- To release: `npm version <major|minor|patch>`, then push commit and tag with
  `git push --follow-tags`.

## Repository visibility

The working repository is `LeonFedotov/homebridge-tapo-go2rtc`, and it is **public**.

| Remote | Points at | Visibility | Push policy |
|---|---|---|---|
| `origin` | `LeonFedotov/homebridge-tapo-go2rtc` | **PUBLIC** | Every push is public. Push only what is ready to be seen |
| `upstream` | `kopiro/homebridge-tapo-camera` | Public (third party) | Never push. Fetch only |

- **A version tag pushed to `origin` releases to npm**: the publish workflow
  triggers on `v*` tags. Treat a tag as a release, not a save. The old upstream
  tags (`v1.0.0` to `v2.9.1`) were left out of this repository for that reason.
- This is a hard fork of kopiro/homebridge-tapo-camera; `upstream` exists to
  fetch from, never to push to.
- The older public fork `LeonFedotov/homebridge-tapo-camera` holds the history
  before the rename. Do not push to it.
