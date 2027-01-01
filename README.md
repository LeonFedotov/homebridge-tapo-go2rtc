# homebridge-tapo-go2rtc

HomeKit camera plugin for TP-Link **TAPO** (and any RTSP) cameras, built around
a **buffered [go2rtc](https://github.com/AlexxIT/go2rtc) source**. It adds two
things on top of a normal camera bridge:

- **Resilient streaming**: the plugin holds the camera connection through a
  local relay, so HomeKit never touches the flaky Wi-Fi RTSP path directly.
- **Pan/tilt**: move motorised TAPO cameras from the Home app with step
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
| TAPO caps concurrent RTSP clients (about 2 to 4) | The camera sees a fixed, small number of connections regardless of viewers |
| Stream open waits for the camera's next keyframe (~2 s) | Instant start from the relay's GOP cache |
| A Wi-Fi blip kills the live view (spinner until manual retry) | The relay reconnects behind the scenes; sessions self-heal |
| `copy` ignores HomeKit negotiation: remote viewers get 1080p/2 Mbps through a ~300 kbps relay | Per-session resolution + bitrate, matched to what the client asked for |
| Snapshots pull RTSP and wait for a keyframe | Served from the relay's frame endpoint, cached |

## How it works

```
TAPO / RTSP camera ──►┐
                      ├─► go2rtc relay (localhost) ──► per-session ffmpeg ──► SRTP ──► HomeKit
another camera ──────►┘     GOP cache · reconnect · frame.jpeg     copy or encode-to-budget
```

- **go2rtc** (bundled, pinned, checksum-verified; auto-downloaded on install)
  is the buffered relay. It binds localhost only.
- Each **HomeKit session** spawns an ffmpeg that reads the *relay*, never the
  camera. It copies the stream when the negotiated budget allows, or
  re-encodes the stream down to the budget.
- **Snapshots** come from the relay's frame endpoint, not from a new
  connection to the camera.

## Requirements

- Homebridge 1.11+ or 2.x, Node 18/20/22/24.
- go2rtc is fetched automatically for linux-arm64/arm, linux-amd64, and
  macOS-arm64. On another platform, set `go2rtcPath`.

## Install

```bash
npm install -g homebridge-tapo-go2rtc
```

## Settings

The Homebridge UI shows one form for this plugin. To open the form, go to the
Plugins page and select "Plugin Config" on this plugin. The form writes a
`tapo-camera` platform into `config.json`. You can also edit `config.json`
yourself: each entry below gives the key.

This section goes through the form from top to bottom. Each entry has the
label that the form shows, the key in `config.json`, and the default or the
word "required". A setting that you turn on or off is off until you turn it
on. An empty field uses the default. Restart Homebridge after a change.

The pictures show the form with example values.

### The camera and its accounts

![The top of the settings form in the Homebridge UI: the Cameras list with one camera, and the fields Name with the value Front door, IP Address, TAPO username, TAPO password, Stream User, Stream Password and Status Poll Interval. The two passwords show as dots.](docs/images/settings-camera.png)

- **Cameras** (`cameras`, a list).
  One entry for each camera. Select "Add Camera" to add an entry. Homebridge
  publishes each camera as a separate accessory: add each camera in the Home
  app with the PIN of your Homebridge.
- **Name** (`name`, required).
  The name of the camera in the Home app. Give each camera its own name:
  Homebridge refuses a second camera with the same name. If you change the
  name, HomeKit sees a new camera, and you must add the camera again.
- **IP Address** (`ipAddress`, required).
  The address of the camera on your network. Reserve this address for the
  camera in your router, so that the address does not change.
- **TAPO username** (`username`, default `admin`).
  The user name for the control API of the camera. Leave this empty in most
  cases. If the login fails, enter the user name of the camera account (see
  Stream User).
- **TAPO password** (`password`, required).
  The password of your TAPO account: the one that you use in the Tapo app.
  The plugin uses it for the toggles, the status of the camera and the
  pan/tilt moves. If the login fails, enter the password of the camera
  account (see Stream Password).
- **Stream User** (`streamUser`, needed for video and for the motion sensor).
  The user name of the camera account. Set this account in the Tapo app,
  under Settings > Advanced Settings > Camera Account. The plugin uses the
  account to read the video (RTSP, port 554) and the motion events (ONVIF,
  port 2020). Use letters and digits only. You can leave this empty only if
  Disable Streaming and Disable Motion sensor are both on.
- **Stream Password** (`streamPassword`, needed for video and for the motion sensor).
  The password of the camera account. Use letters and digits only.
- **Status Poll Interval (ms)** (`pullInterval`, default `60000`).
  How often the plugin reads the state of the toggles from the camera, in
  milliseconds. The default is one minute. A change that you make in the
  Tapo app shows in the Home app after the next poll. The same poll connects
  the motion sensor again after the camera was offline. Use a smaller number
  to see a change sooner. A smaller number sends more requests to the camera.

### What the camera has in the Home app

A camera has video, five toggles and a motion sensor, unless you remove them
here. All of them belong to the one camera accessory.

![The part of the form with eight checkboxes: Disable Streaming, Disable Eyes toggle, Disable Alarm toggle, Disable Notifications toggle, Disable Motion Detection toggle, Disable LED toggle, Enable Floodlight toggle and Disable Motion sensor. None is selected.](docs/images/settings-home-app.png)

- **Disable Streaming** (`disableStreaming`, default off).
  Turn this on to remove the video. The camera keeps its toggles and its
  motion sensor. Use it for a camera of which you want only the controls.
- **Disable Eyes toggle** (`disableEyesToggleAccessory`, default off).
  Turn this on to remove the Eyes toggle. Eyes is the privacy mode of the
  camera, in reverse. With Eyes on, the camera sees. With Eyes off, the
  camera is in privacy mode and shows no picture.
- **Disable Alarm toggle** (`disableAlarmToggleAccessory`, default off).
  Turn this on to remove the Alarm toggle. The toggle turns the alarm of the
  camera on and off.
- **Disable Notifications toggle** (`disableNotificationsToggleAccessory`, default off).
  Turn this on to remove the Notifications toggle. The toggle turns the
  notifications of the Tapo app for this camera on and off.
- **Disable Motion Detection toggle** (`disableMotionDetectionToggleAccessory`, default off).
  Turn this on to remove the Motion Detection toggle. The toggle turns the
  motion detection of the camera on and off.
- **Disable LED toggle** (`disableLEDToggleAccessory`, default off).
  Turn this on to remove the LED toggle. The toggle turns the status light of
  the camera on and off.
- **Enable Floodlight toggle** (`enableFloodLightAccessory`, default off).
  Turn this on to add a light for the floodlight of the camera. Use it only
  for a camera that has a floodlight.
- **Disable Motion sensor** (`disableMotionSensorAccessory`, default off).
  Turn this on to remove the motion sensor. The sensor shows in the Home app
  when the camera detects motion, and you can use it in automations. The
  sensor needs the camera account.

### Pan/tilt controls

These settings are for a camera with a motor. [Pan/tilt](#pantilt) says how
the controls behave in the Home app.

![The pan/tilt part of the form: Enable Pan/Tilt controls is selected, the list of presets has Door and Driveway, the step slider is at 20, and Disable Pan/Tilt step buttons is not selected.](docs/images/settings-pan-tilt.png)

- **Enable Pan/Tilt controls** (`enablePTZ`, default off).
  Turn this on to add switches that move the camera: the four step buttons
  (Pan Left, Pan Right, Tilt Up, Tilt Down) and one switch for each preset.
  Use it only for a camera with a motor, for example C200, C210, C225 or
  C500. For a camera without a motor, the plugin writes a warning to the log
  and adds no switch.
- **Pan/Tilt presets to expose** (`ptzPresets`, default all presets).
  The names of the presets that get a switch. Write each name as it is in the
  Tapo app. Capital letters and extra spaces make no difference. Select
  "Add to Pan/Tilt presets to expose" for each name. Leave the list empty to
  get a switch for every preset that the camera has at startup. Use the list
  when you want a switch for only some of the presets. The plugin skips a
  name that the camera does not have, and says so in the log.
- **Pan/Tilt step (degrees)** (`ptzStepDegrees`, default `15`).
  How far one tap of a step button moves the camera, from 1 to 180 degrees.
  The form shows a slider. Until you move the slider, the step is 15. Use a
  smaller number for finer moves.
- **Disable Pan/Tilt step buttons** (`disablePTZStepAccessories`, default off).
  Turn this on to remove the four step buttons. The preset switches stay. Use
  it when you move the camera only between presets.

### Sound and video quality

The camera has two streams: a high-quality stream (main) and a low-quality
stream (sub). Each time someone opens the live view, HomeKit starts a session
and tells the plugin the picture size and the bitrate that it accepts. The
plugin then sends a stream as it is, or encodes it again at a lower bitrate.

![The part of the form with the Disable Audio checkbox, Force Stream Tier with the value auto, and an empty Sub Stream Bitrate field that shows the default 1024.](docs/images/settings-video.png)

- **Disable Audio** (`disableAudio`, default off).
  Turn this on to send the video without sound. Without this, a session has
  the sound of the camera's microphone. The plugin does not send sound to the
  camera.
- **Force Stream Tier** (`forceTier`, default `auto`).
  Which stream a session uses. With `auto`, the plugin chooses for each
  session: main for a picture wider than 800 pixels, sub for a smaller
  picture. With `main` or `sub`, every session uses that stream. Set `sub` if
  the live view spins while the preview works. The sub stream needs less
  bitrate and less work from the Homebridge computer.
- **Sub Stream Bitrate (kbps)** (`subBitrateKbps`, default `1024`).
  The bitrate of the camera's sub stream, in kbps. The plugin sends the sub
  stream as it is when the session accepts at least 90% of this bitrate.
  Otherwise the plugin encodes the stream again at the bitrate that the
  session accepts. Set the bitrate that your camera really produces. If the
  value is too low, the plugin can send more than a session accepts, and the
  live view spins. If the value is too high, the plugin encodes more often,
  which uses more CPU.

### Names of the toggles

Each field sets the name of one toggle in the Home app. Change a name when
the default is not clear enough, for example when two cameras each have a
toggle with the name Alarm. A name has an effect only while its toggle exists.

![The six name fields of the form. Each field is empty and shows its default: Eyes, Alarm, Notifications, Motion Detection, LED and Floodlight.](docs/images/settings-names.png)

- **Eyes toggle name** (`eyesToggleAccessoryName`, default `Eyes`).
  The name of the Eyes toggle.
- **Alarm toggle name** (`alarmToggleAccessoryName`, default `Alarm`).
  The name of the Alarm toggle.
- **Notifications toggle name** (`notificationsToggleAccessoryName`, default `Notifications`).
  The name of the Notifications toggle.
- **Motion Detection toggle name** (`motionDetectionToggleAccessoryName`, default `Motion Detection`).
  The name of the Motion Detection toggle.
- **LED toggle name** (`ledToggleAccessoryName`, default `LED`).
  The name of the LED toggle.
- **Floodlight toggle name** (`floodLightAccessoryName`, default `Floodlight`).
  The name of the floodlight. It has an effect only with Enable Floodlight
  toggle on.

### The plugin

The last field of the form is for the plugin as a whole, not for one camera.

![The end of the form: the empty go2rtc Binary Path field, the note about a live view that spins, and the Close and Save buttons.](docs/images/settings-plugin.png)

- **go2rtc Binary Path** (`go2rtcPath`, optional).
  The path to a go2rtc program of your own. Leave this empty to use the
  go2rtc that the plugin downloads when you install it. Set it on a computer
  for which the plugin has no download (see [Requirements](#requirements)).
  The plugin looks for go2rtc in this order: this path, the `GO2RTC_PATH`
  environment variable, the downloaded program.

### Example

This is the `tapo-camera` platform for one camera with a motor. The camera
gets a switch for the presets Door and Driveway, and a step of 20 degrees.
Put the platform in the `platforms` list of `config.json`. Replace each value
with your own.

```json
{
  "platform": "tapo-camera",
  "cameras": [
    {
      "name": "Front door",
      "ipAddress": "192.0.2.10",
      "password": "your-tapo-account-password",
      "streamUser": "camerauser",
      "streamPassword": "cameraaccountpassword",
      "enablePTZ": true,
      "ptzPresets": ["Door", "Driveway"],
      "ptzStepDegrees": 20
    }
  ]
}
```

## Pan/tilt

The Home app has no pan/tilt controls, not even for a HomeKit-certified
pan/tilt camera. With Enable Pan/Tilt controls on, the camera gets momentary
switches instead. Tap a switch and the camera moves. The switch then goes
back to off by itself.

- **Pan Left, Pan Right, Tilt Up and Tilt Down** move the camera by the
  Pan/Tilt step.
- **One switch for each preset** moves the camera to a position that you
  saved in the Tapo app.

The switches belong to the camera accessory, as its toggles do. They also
work with Siri ("turn on Door") and in automations (for example "when the
front door opens, turn on Door").

- The plugin sends taps to the camera one at a time, in the order of the
  taps.
- If the camera refuses a move, the switch shows **No Response** and the log
  says why. Common reasons are that privacy mode is on (turn **Eyes** back
  on), that the camera is on patrol, or that the camera is at the end of its
  range.
- A preset that you save after startup still works by name. Restart
  Homebridge to give a new preset its own switch.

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
npm run test:integration # full pipeline with a synthetic camera, no hardware
```

Design + deployment notes live in `docs/`.

## License

ISC. Original plugin © Flavio De Stefano; hub/streaming layer © Leon Fedotov.
