# homebridge-tapo-go2rtc

HomeKit camera plugin for TP-Link **TAPO** (and any RTSP) cameras, built around
a **buffered [go2rtc](https://github.com/AlexxIT/go2rtc) source**. It adds two
things on top of a normal camera bridge:

- **Resilient streaming** — the plugin holds the camera connection through a
  local relay, so HomeKit never touches the flaky Wi‑Fi RTSP path directly.
- **Pan/tilt** — move motorised TAPO cameras from the Home app with step
  buttons and preset switches, which the Home app has no controls for.

This plugin started as a fork of [kopiro/homebridge-tapo-camera](https://github.com/kopiro/homebridge-tapo-camera).
All credit for the TAPO API client, the ONVIF motion events and the toggle
accessories goes to that project. This plugin replaces its
`homebridge-camera-ffmpeg` streaming layer entirely. The Homebridge platform is
still `tapo-camera`, so existing configs keep working.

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
                      ├─► go2rtc relay (localhost) ──► per‑session ffmpeg ──► SRTP ──► HomeKit
another camera ──────►┘     GOP cache · reconnect · frame.jpeg     copy or encode‑to‑budget
```

- **go2rtc** (bundled, pinned, checksum‑verified; auto‑downloaded on install)
  is the buffered relay. It binds localhost only.
- Each **HomeKit session** spawns an ffmpeg that reads the *relay*, never the
  camera — copying the stream when the negotiated budget allows, or
  re‑encoding down to it.
- **Snapshots** come from the relay's frame endpoint, not from a new
  connection to the camera.

## Requirements

- Homebridge 1.11+ or 2.x, Node 18/20/22/24.
- go2rtc is fetched automatically for linux‑arm64/arm, linux‑amd64, and
  macOS‑arm64. On another platform, set `go2rtcPath`.

## Install

```bash
npm install -g homebridge-tapo-go2rtc
```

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

### Platform options

| Option | Meaning |
|---|---|
| `go2rtcPath` | Path to a go2rtc binary (default: bundled, auto‑downloaded) |

## Behaviour notes

- **Previews.** The preview in the Home app is a frame from the relay. A frame
  is reused for 5 seconds. If the camera drops out, the last good frame is
  served for up to a minute.
- **Idle cost.** With nobody watching, no ffmpeg runs. Only the go2rtc relay
  idles in the background.

## Development

```bash
npm install              # also downloads the pinned go2rtc for your platform
npm run lint
npm test                 # unit: ffmpeg argv, tier policy, relay config, snapshots, PTZ, TAPO client
npm run test:integration # full pipeline with a synthetic camera — no hardware
```

Design + deployment notes live in `docs/`.

## License

ISC. Original plugin © Flavio De Stefano; hub/streaming layer © Leon Fedotov.
