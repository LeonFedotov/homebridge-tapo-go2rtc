# AGENTS.md

Guidance for coding agents working in this repository.

> Merged from the former 9-line `AGENTS.md` and the fuller `CLAUDE.md`.
> opencode reads `AGENTS.md` **instead of** `CLAUDE.md` when both exist, so
> everything an agent needs must live in this file.

## What this is

`homebridge-tapo-go2rtc` — a hard fork of kopiro/homebridge-tapo-camera that
replaces the `homebridge-camera-ffmpeg` streaming layer with a **buffered
go2rtc source**, and adds **HTML virtual cameras** and **mosaics**. The
Homebridge platform name is still `tapo-camera` (config compatibility); the npm
package and `PLUGIN_ID` are `homebridge-tapo-go2rtc`.

Kept from upstream (don't rewrite without reason): `src/tapoCamera.ts` (TAPO
encrypted API client), `src/onvifCamera.ts` (ONVIF motion), the toggle/motion
accessories and status polling in `src/cameraAccessory.ts`.

## Architecture

Everything is a **go2rtc stream** on localhost; HomeKit sessions read the relay,
never the camera.

- `src/streaming/go2rtcManager.ts` — supervises the bundled go2rtc child
  (pinned version + sha256 in `scripts/download-go2rtc.mjs`), generates
  localhost-only config, exposes `getSourceUrl`/`getFrame`. Sources are `rtsp`
  (TAPO/RTSP, two tiers) or `exec` (HTML capture command).
- `src/streaming/tierPolicy.ts` — pure: negotiated w/h/bitrate → `{source, mode:
  copy|encode, ...}`. Copy when the budget carries the tier's native bitrate.
- `src/streaming/ffmpegArgs.ts` — pure argv for the per-session TAPO encoder
  (copy/encode × audio). `src/streaming/mosaic.ts` — pure argv for composites
  (loading base → cover stills → live tiles). Both locked by tests.
- `src/streaming/streamingDelegate.ts` — `TapoStreamingDelegate` (TAPO cameras:
  tiers, audio, RECONFIGURE with damping).
- `src/streaming/compositeDelegate.ts` — `CompositeStreamingDelegate` serves a
  1-tile (standalone HTML camera) OR N-tile (mosaic) composite: instant base +
  cover start, progressive live fill, lazy acquire/release of HTML members.
- `src/streaming/htmlRender.ts` + `htmlRenderManager.ts` — Xvfb (always up,
  ~0 idle CPU) + surf (lazy, refcounted); `previewRefresher.ts` wakes surf
  briefly to refresh idle previews.
- `src/streaming/snapshotStore.ts` — per-camera last-known JPEG, persisted to
  `<storage>/tapo-camera-ng/snapshots/`.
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
npm test                 # tsc + node --test (pure modules, run against dist/)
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
  input. All relay/composite streams here are CFR; the html-camera project's
  VFR onchange work needed pure CRF instead.
- **ffmpeg drops options after the last output URL** — output URL stays last
  (tests enforce it).
- **A dead/404 input aborts ffmpeg**; a *slow* input does not stall a lavfi
  base. Composites only ever reference sources confirmed to be producing
  content; not-ready/dead tiles stay cover/loading.
- **go2rtc `exec:` sources need the `exec:` prefix** or nothing runs.
- **HTML capture needs an x11grab ffmpeg** — `ffmpeg-for-homebridge` (used for
  audio) does NOT have it; `resolveX11grabFfmpeg` finds a separate one.
- **Child processes:** drain stderr (debug), `error` handlers everywhere,
  identity-guard respawns (`session.ffmpeg !== child` → ignore), backoff.
- **Lazy surf:** keep Xvfb warm (idle ~0 CPU; cold start is ~2.5 s of surf/
  WebKit regardless). Killing a WebKit process is futile — supervision respawns
  it; control lifetime via the render manager / config instead.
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
  fields; `htmlCameras`, `mosaics`, `disableMosaics`, `previewRefreshSeconds`, `go2rtcPath`,
  `surfPath`, `htmlFfmpegPath`) must stay in sync across `src/cameraAccessory.ts`
  / `src/cameraPlatform.ts` / `src/streaming/htmlRender.ts`, `config.schema.json`,
  and the README.

## Testing philosophy

Pure argv/policy/store modules have exact-value unit tests — when you change an
ffmpeg flag deliberately, update the locked test in the same commit and note the
HomeKit testing done (local AND remote/Home-Hub relay). The integration harness
proves the whole relay→session→SRTP path with a synthetic camera, so most
regressions are caught without hardware. HTML rendering (x11grab) is Linux-only;
verify it on the target host. The TAPO client is tested against a fake camera
(`globalThis.fetch` stub, legacy login path) and the PTZ switches against real
`hap-nodejs` services; actual motor movement still needs a PTZ camera.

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
