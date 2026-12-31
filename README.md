# homebridge-tapo-go2rtc

HomeKit camera plugin for TP-Link **TAPO** (and any RTSP) cameras, built around
a **buffered [go2rtc](https://github.com/AlexxIT/go2rtc) source**. It adds three
things on top of a normal camera bridge:

- **Resilient streaming** — the plugin holds the camera connection through a
  local relay, so HomeKit never touches the flaky Wi‑Fi RTSP path directly.
- **HTML virtual cameras** — render any web page (a dashboard, a status panel)
  as a HomeKit camera.
- **Mosaics** — tile several cameras into one HomeKit camera for an at‑a‑glance
  view.
- **Pan/tilt** — move motorised TAPO cameras from the Home app with step
  buttons and preset switches, which the Home app has no controls for.

A hard fork of [kopiro/homebridge-tapo-camera](https://github.com/kopiro/homebridge-tapo-camera)
(all credit for the TAPO API client, ONVIF motion events, and toggle
accessories); this fork replaces the `homebridge-camera-ffmpeg` streaming layer
entirely. The Homebridge platform is still `tapo-camera`, so existing configs
keep working.

## Why a buffered source

With a plain camera bridge, every HomeKit session and snapshot opens its own
RTSP connection to the camera:

| Problem | homebridge-tapo-go2rtc |
|---|---|
| TAPO caps concurrent RTSP clients (~2–4) | The camera sees a fixed, small number of connections regardless of viewers |
| Stream open waits for the camera's next keyframe (~2 s) | Instant start from the relay's GOP cache |
| A Wi‑Fi blip kills the live view (spinner until manual retry) | The relay reconnects behind the scenes; sessions self‑heal |
| `copy` ignores HomeKit negotiation — remote viewers get 1080p/2 Mbps through a ~300 kbps relay | Per‑session resolution + bitrate, matched to what the client asked for |
| Snapshots pull RTSP and wait for a keyframe | Served from the relay's frame endpoint, cached |

## How it works

```
TAPO / RTSP camera ──►┐
HTML page (Xvfb+surf) ─┼─► go2rtc relay (localhost) ──► per‑session ffmpeg ──► SRTP ──► HomeKit
another camera ───────►┘     GOP cache · reconnect · frame.jpeg     copy or encode‑to‑budget
```

- **go2rtc** (bundled, pinned, checksum‑verified; auto‑downloaded on install)
  is the buffered relay. It binds localhost only.
- Each **HomeKit session** spawns an ffmpeg that reads the *relay*, never the
  camera — copying the stream when the negotiated budget allows, or
  re‑encoding down to it.
- **HTML cameras** render on a headless X display (Xvfb + suckless *surf*) and
  are captured into the relay. `surf` runs **only while a client is watching**
  (idle cost ≈ 0); an optional timer keeps the preview fresh.
- **Mosaics** composite the sub‑streams of their members into one grid, tile by
  tile, showing each camera's last‑known frame until its live feed is ready.

## Requirements

- Homebridge 1.11+ or 2.x, Node 18/20/22/24.
- Linux host for HTML cameras (needs `xvfb`, `surf`, `unclutter`, and an
  ffmpeg with `x11grab`). TAPO/RTSP cameras and mosaics work anywhere Node +
  ffmpeg do. go2rtc is fetched automatically for linux‑arm64/arm, linux‑amd64,
  and macOS‑arm64.

```bash
sudo apt install xvfb surf unclutter   # only if you use HTML cameras
```

## Install

```bash
npm install -g homebridge-tapo-go2rtc
```

For a private/git install, use a read‑only deploy key rather than a token in
the URL (see the deployment notes in `docs/`).

## Configuration

Platform `tapo-camera`. Minimal:

```jsonc
{
  "platform": "tapo-camera",
  "cameras": [
    {
      "name": "Front Door",
      "ipAddress": "192.168.0.208",
      "username": "you@example.com",   // TAPO account email
      "password": "•••",                // TAPO account password
      "streamUser": "tapouser",         // RTSP account (TAPO app → Advanced → Camera Account)
      "streamPassword": "•••"
    }
  ]
}
```

Full example with HTML cameras and a mosaic:

```jsonc
{
  "platform": "tapo-camera",
  "cameras": [
    { "name": "Front Door", "ipAddress": "192.168.0.208", "username": "…", "password": "…", "streamUser": "tapouser", "streamPassword": "…" }
  ],
  "htmlCameras": [
    { "name": "Dashboard", "url": "http://localhost:8123/lovelace/0", "width": 1280, "height": 720, "fps": 15, "previewRefreshSeconds": 30 }
  ],
  "mosaics": [
    { "name": "Everything", "cameras": ["Front Door", "Dashboard"] }
  ],
  "go2rtcPath": "",        // optional override; default = bundled
  "surfPath": "/usr/bin/surf",
  "htmlFfmpegPath": ""     // optional; needs x11grab (ffmpeg-for-homebridge lacks it)
}
```

### Camera options (per entry in `cameras`)

Credentials and the toggle/motion accessories are unchanged from upstream
(`streamUser`/`streamPassword`, the `disable*ToggleAccessory` flags,
`pullInterval` in **milliseconds**). Streaming‑specific:

| Option | Default | Meaning |
|---|---|---|
| `disableAudio` | `false` | Drop one‑way audio |
| `forceTier` | `auto` | Pin sessions to the camera's `main` or `sub` stream instead of auto‑selecting |
| `subBitrateKbps` | `1024` | Approx. bitrate of the camera's low stream, used for the copy‑vs‑encode decision |

Pan/tilt (see [Pan/tilt](#pantilt)):

| Option | Default | Meaning |
|---|---|---|
| `enablePTZ` | `false` | Add pan/tilt switches. Opt‑in: only motorised models have a motor |
| `ptzPresets` | all | Preset names, as saved in the Tapo app, to expose as switches |
| `ptzStepDegrees` | `15` | How far one tap of a step button moves the camera (1–180) |
| `disablePTZStepAccessories` | `false` | Hide the four step buttons, keeping only the preset switches |

### Pan/tilt

The Home app has no pan/tilt controls, not even for HomeKit‑certified PTZ
cameras, so with `enablePTZ: true` the camera gets **momentary switches**
instead. Tap one and the camera moves, then the switch springs back off:

- **Pan Left / Pan Right / Tilt Up / Tilt Down** move by `ptzStepDegrees`.
- **One switch per preset** goes to a position you saved in the Tapo app.
  Every preset found on the camera at startup is listed, or only those named
  in `ptzPresets`.

```jsonc
{ "name": "Living Room", "ipAddress": "192.0.2.210", "…": "…",
  "enablePTZ": true, "ptzPresets": ["Door", "Couch"], "ptzStepDegrees": 20 }
```

The switches sit with the camera's other toggles (Eyes, Alarm, …). They also
work with Siri ("turn on Door") and in automations (for example "when the
front door opens, turn on Door").

- Taps are sent to the camera one at a time, in order.
- A refused move shows **No Response** and logs why. Common reasons are
  privacy mode being on (turn **Eyes** back on), the camera being on patrol,
  or the end of its range.
- Presets saved after startup still work by name. Restart Homebridge to give
  a new preset its own switch.

### HTML cameras (`htmlCameras`)

| Option | Default | Meaning |
|---|---|---|
| `name`, `url` | (required) | Camera name and page to render |
| `width`/`height`/`fps` | 1280/720/15 | Render + capture size and rate |
| `previewRefreshSeconds` | off | Keep the idle Home‑app preview current by briefly rendering every N seconds (min 10; 0 = off). Higher = fresher previews at more CPU, since a preview of a rendered page requires rendering it. |

### Mosaics (`mosaics`)

Each `{ name, cameras: [...] }` tiles the listed cameras (by name; TAPO or HTML)
into one HomeKit camera, in grid order. Omit `mosaics` for one automatic mosaic
of all cameras (only created when there are 2+). Mosaics are capped at 10 fps
and optimise for a smooth, low‑CPU glance rather than sharpness. Set
`disableMosaics: true` to suppress every mosaic, including the automatic one — use
this when you want each camera as its own tile and no combined grid.

### Platform options

| Option | Meaning |
|---|---|
| `disableMosaics` | `true` = never create any mosaic, not even the automatic 2+‑camera one (default `false`) |
| `go2rtcPath` | Path to a go2rtc binary (default: bundled, auto‑downloaded) |
| `surfPath` | Path to `surf` for HTML cameras (default `/usr/bin/surf`) |
| `htmlFfmpegPath` | Path to an x11grab‑capable ffmpeg (auto‑detected if unset) |
| `previewRefreshSeconds` | Default preview refresh for all HTML cameras |

## Behaviour notes

- **Lazy HTML rendering.** `surf` renders only while a client watches, stopping
  ~15 s after the last viewer leaves. Idle previews show the last captured
  frame (or a "loading" tile the very first time); `previewRefreshSeconds`
  keeps them current. TAPO previews are always live per snapshot poll.
- **Cold start.** An HTML camera's first live frame takes ~2.5 s (surf render);
  the last‑known snapshot is shown instantly meanwhile, then it cuts to live.
- **Everything is lazy.** With nobody watching, no ffmpeg and no `surf` run —
  only the tiny Xvfb display(s) and the go2rtc relay idle in the background.

## Development

```bash
npm install              # also downloads the pinned go2rtc for your platform
npm run lint
npm test                 # unit: ffmpeg argv, tier policy, mosaic, store, PTZ, TAPO client
npm run test:integration # full pipeline with a synthetic camera — no hardware
```

Design + deployment notes live in `docs/`.

## License

ISC. Original plugin © Flavio De Stefano; hub/streaming layer © Leon Fedotov.
