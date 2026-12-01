/* global host, loadAPI */

// Bitwig Studio control-surface script: applies a JSON project manifest
// over OSC. Nothing is created until /builder/apply arrives, so installing
// this script never touches the open project. API: 5.1.x.

loadAPI(18)

host.defineController(
  "razodin",
  "Project Builder",
  "0.1.0",
  "6f0d1c9a-2a1e-4b7c-9f43-1f8d2c7a5b10",
  "razodin"
)
host.defineMidiPorts(0, 0)

const REQUEST_PORT = 47820
const REPLY_PORT = 47821
const MAX_TRACKS = 64
const MAX_SCENES = 64

let addressSpace = null
let application = null
let project = null
let transport = null
let trackBank = null
let projectName = null
let cursorClip = null
let osc = null
let replyConnection = null

// The source connection handed to callbacks has no usable remote port, and
// Bitwig only lets scripts open OSC connections during init(), so the CLI
// listens on the fixed reply port and this connection is made up front.
const send = (payload) => {
  try {
    replyConnection.sendMessage("/builder/report", JSON.stringify(payload))
  } catch (error) {
    host.errorln(`[builder] reply failed: ${error}`)
  }
}

const applyClip = (track, clip) => {
  const slot = track.clipLauncherSlotBank().getItemAt(clip.scene)

  if (clip.file) {
    slot.replaceInsertionPoint().insertFile(clip.file)
    return
  }

  slot.createEmptyClip(clip.midi.lengthBeats)
  slot.select()
  cursorClip.setStepSize(clip.midi.stepSize)

  for (const note of clip.midi.notes) {
    cursorClip.setStep(note[0], note[1], note[2], note[3])
  }
}

const applyTracks = (bank, specs, report) => {
  for (let index = 0; index < specs.length; index += 1) {
    const spec = specs[index]
    const entry = {
      index,
      name: spec.name || null,
      preset: null,
      clips: 0,
      errors: []
    }
    report.tracks.push(entry)

    try {
      const track = bank.getTrack(index)

      if (spec.name) {
        track.setName(spec.name)
        entry.name = spec.name
      }

      if (spec.preset) {
        try {
          track.startOfDeviceChainInsertionPoint().insertFile(spec.preset)
          entry.preset = spec.preset
        } catch (error) {
          entry.errors.push(`preset: ${error}`)
        }
      }

      const clips = spec.clips || []
      for (let clipIndex = 0; clipIndex < clips.length; clipIndex += 1) {
        try {
          applyClip(track, clips[clipIndex])
          entry.clips += 1
        } catch (error) {
          entry.errors.push(`clip ${clipIndex}: ${error}`)
        }
      }
    } catch (error) {
      entry.errors.push(`track missing: ${error}`)
    }

    if (entry.errors.length > 0) {
      report.errors.push(`track ${index}: ${entry.errors.join("; ")}`)
    }
  }

  report.ok = report.errors.length === 0
}

const waitForTracks = (bank, count, attempt, done) => {
  let index = 0
  for (; index < count; index += 1) {
    let exists
    try {
      exists = bank.getTrack(index).exists().get()
    } catch {
      exists = false
    }
    if (!exists) {
      break
    }
  }

  if (index === count || attempt >= 40) {
    done()
    return
  }

  host.scheduleTask(() => {
    waitForTracks(bank, count, attempt + 1, done)
  }, 125)
}

const createTrack = (app, spec, position) => {
  if (spec.type === "audio") {
    app.createAudioTrack(position)
  } else if (spec.type === "effect") {
    app.createEffectTrack(position)
  } else {
    app.createInstrumentTrack(position)
  }
}

const createSkeleton = (manifest, report) => {
  if (typeof manifest.tempo === "number") {
    transport.tempo().setRaw(manifest.tempo)
  }

  const scenes = manifest.scenes || 1
  for (let scene = 1; scene < scenes; scene += 1) {
    project.createScene()
  }

  const tracks = manifest.tracks || []
  for (let index = 0; index < tracks.length; index += 1) {
    createTrack(application, tracks[index], index)
  }

  waitForTracks(trackBank, tracks.length, 0, () => {
    try {
      applyTracks(trackBank, tracks, report)
    } catch (error) {
      report.errors.push(String(error))
    }
    send(report)
  })
}

const onPing = () => {
  send({
    ok: true,
    pong: true,
    host: `${host.getHostProduct()} ${host.getHostVersion()}`,
    api: host.getHostApiVersion(),
    project: projectName.get()
  })
}

const onApply = (source, message) => {
  let manifest
  try {
    manifest = JSON.parse(message.getString(0))
  } catch (error) {
    send({
      ok: false,
      errors: [ `manifest is not valid json: ${error}` ]
    })
    return
  }

  const report = {
    ok: false,
    tempo: manifest.tempo || null,
    tracks: [],
    errors: []
  }
  try {
    createSkeleton(manifest, report)
  } catch (error) {
    report.errors.push(String(error))
    send(report)
  }
}

// Bitwig only allows section objects (application, transport, track bank,
// cursor clip) to be created during init(). Reuse these handles everywhere.
function init() {
  application = host.createApplication()
  project = host.getProject()
  transport = host.createTransport()
  trackBank = host.createTrackBank(MAX_TRACKS, 0, MAX_SCENES, false)
  cursorClip = host.createLauncherCursorClip(128, 128)

  // Values are read from UDP callbacks, so they must be marked here.
  projectName = application.projectName()
  projectName.markInterested()
  for (let index = 0; index < MAX_TRACKS; index += 1) {
    trackBank.getTrack(index).exists().markInterested()
  }

  osc = host.getOscModule()
  replyConnection = osc.connectToUdpServer("127.0.0.1", REPLY_PORT, null)

  addressSpace = osc.createAddressSpace()
  addressSpace.registerMethod("/builder/ping", "*", "health check", onPing)
  addressSpace.registerMethod(
    "/builder/apply",
    "*",
    "apply project manifest",
    onApply
  )

  try {
    osc.createUdpServer(REQUEST_PORT, addressSpace)
    host.println(`[builder] listening on udp/${REQUEST_PORT}`)
  } catch (error) {
    host.errorln(`[builder] cannot bind udp/${REQUEST_PORT}: ${error}`)
  }
}

function exit() {}

// Bitwig looks these up by name after evaluating the script.
if (typeof init !== "function" || typeof exit !== "function") {
  throw new TypeError("controller entrypoints are missing")
}
