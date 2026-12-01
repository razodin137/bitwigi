# bitwigi

Build a Bitwig Studio project from a JSON manifest. The manifest names tracks,
device presets, clips and MIDI notes; a CLI sends it over OSC to a
control-surface script running inside Bitwig.

```
manifest.json -> bitwigctl -> OSC udp/47820 -> Project Builder (in Bitwig)
```

Bitwig has no headless API, so the executor is a control-surface script that
runs in the open app. The CLI is the client. Every path is validated locally
first, and nothing is created until `/builder/apply` arrives.

## Requirements

- Bitwig Studio 5.x with the JavaScript controller API. Tested on 5.1.9
  (API 18) on Linux.
- Node.js 20 or newer.
- The CLI and Bitwig must run on the same machine; both sides use loopback.

## Install the controller

```sh
./scripts/install-controller.sh
```

That copies `controller/razodin/ProjectBuilder.control.js` to
`~/Bitwig Studio/Controller Scripts/razodin/`. Override the destination with
`BITWIG_CONTROLLER_DIR`.

Then add it once: **Settings -> Controllers -> Add Controller -> razodin ->
Project Builder -> Add**. Bitwig reloads the open controller when the script
file changes, so later updates only need the copy.

The script listens on `udp/47820` and opens its reply connection to
`udp/47821` during `init()`, because Bitwig only allows OSC connections to be
created there.

## Use

```sh
npm install -g .    # installs the bitwigctl command
bitwigctl ping
bitwigctl apply examples/techno.json
```

Or run the sources directly:

```sh
node src/bitwigctl.mjs ping
node src/bitwigctl.mjs apply examples/techno.json
```

`ping` prints the host version, API version and project name. `apply` prints a
report with the resolved preset, clip count and any per-track errors; it exits
non-zero when a track reported an error.

`src/catalog.mjs` indexes the installed sound packages, which is handy when
writing manifests by hand:

```sh
node src/catalog.mjs --out .scratch/catalog.json
```

## Manifest

```json
{
  "tempo": 132,
  "scenes": 2,
  "tracks": [
    {
      "name": "Kick",
      "type": "instrument",
      "preset": "~/.BitwigStudio/.../Berlin 512 Kit.bwpreset",
      "clips": [
        { "scene": 0, "file": "~/.BitwigStudio/.../707 Back To 90s Beat 01 A.bwclip" },
        {
          "scene": 1,
          "midi": { "lengthBeats": 8, "stepSize": 0.5, "notes": [[0, 36, 110, 0.4]] }
        }
      ]
    }
  ]
}
```

- `tempo`: BPM, 20-999.
- `scenes`: the project's scene count, 1-64. A new project already has one.
- `tracks`: at most 64. Tracks are created at positions 0..n.
- `type`: `instrument`, `audio` or `effect`.
- `preset`: any `.bwpreset` (device preset). Inserted at the start of the
  device chain.
- `clips[].scene`: zero-based launcher scene.
- `clips[].file`: any audio, `.bwclip`, or other file the browser accepts.
- `clips[].midi`: creates an empty clip and writes `[step, key, velocity,
  duration]` steps with `Clip.setStep`.

Paths support `~` and are resolved relative to the manifest file.

## Protocol

- Requests: `udp/47820` (`BITWIG_OSC_PORT`).
- Replies: `udp/47821`, fixed on both sides. The CLI binds it for the duration
  of one request, so run one command at a time.
- `BITWIG_TIMEOUT_MS` changes the reply timeout (default 30000).

Messages are plain OSC 1.0: `/builder/ping` takes no arguments,
`/builder/apply` takes a JSON string, and both answer on
`/builder/report` with a JSON string.

## Test

```sh
npm test
```

The test loads the real controller script in a mock Bitwig host and drives it
over real UDP. It covers the manifest parser, track creation, preset insertion,
clip insertion, MIDI steps and the reply path. The mock also rejects section
creation and unmarked value reads outside `init()`, which are rules the live
controller hit. It proves the protocol, not Bitwig itself.

CI runs the same test on Node 20, 22 and 24.

## Status

The full path is verified against Bitwig Studio 5.1.9 on Linux: ping, tempo,
scenes, track creation, preset insert, clip insert and MIDI step writing.
Bitwig versions with a different controller API may need adjustments; the
required API version is set to 18 in the script.
