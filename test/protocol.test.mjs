import { strict as assert } from "node:assert"
import { execFile } from "node:child_process"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"
import { promisify } from "node:util"

import { MockHost } from "./mock-host.mjs"

const run = promisify(execFile)
const MISSING_FILE = /does not exist/
const root = path.resolve(import.meta.dirname, "..")
const CONTROL = path.join(root, "controller/razodin/ProjectBuilder.control.js")

const workspace = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "bitwigi-"))
  const files = {
    preset: path.join(dir, "kit.bwpreset"),
    clip: path.join(dir, "beat.bwclip")
  }
  writeFileSync(files.preset, "preset")
  writeFileSync(files.clip, "clip")
  return { dir, files }
}

const start = async (ports) => {
  const mock = new MockHost({
    controllerPath: CONTROL,
    requestPort: ports.request
  })
  await mock.start()
  return mock
}

test("answers ping over real UDP", async () => {
  const ports = { request: 47834, reply: 47821 }
  const mock = await start(ports)

  try {
    const { stdout } = await run(
      process.execPath,
      [ path.join(root, "src/bitwigctl.mjs"), "ping" ],
      {
        env: {
          ...process.env,
          BITWIG_OSC_PORT: String(ports.request)
        }
      }
    )

    const report = JSON.parse(stdout)
    assert.equal(report.ok, true)
    assert.equal(report.pong, true)
    assert.equal(report.project, "Mock Project")
    assert.deepEqual(mock.state.replyTarget, { host: "127.0.0.1", port: 47821 })
  } finally {
    await mock.stop()
  }
})

test("applies a manifest over real UDP", async () => {
  const { dir, files } = workspace()
  const manifest = path.join(dir, "scaffold.json")
  writeFileSync(
    manifest,
    JSON.stringify({
      tempo: 132,
      scenes: 2,
      tracks: [
        {
          name: "Kick",
          preset: files.preset,
          clips: [
            { scene: 0, file: files.clip },
            { scene: 1, midi: { lengthBeats: 8, notes: [ [ 0, 36, 100, 0.25 ] ] } }
          ]
        },
        { name: "Bass", type: "instrument", preset: files.preset },
        { name: "FX", type: "effect" }
      ]
    })
  )

  const ports = { request: 47830, reply: 47821 }
  const mock = await start(ports)

  try {
    const { stdout } = await run(
      process.execPath,
      [ path.join(root, "src/bitwigctl.mjs"), "apply", manifest ],
      {
        env: {
          ...process.env,
          BITWIG_OSC_PORT: String(ports.request)
        }
      }
    )

    const report = JSON.parse(stdout)
    assert.equal(report.ok, true)
    assert.equal(report.tempo, 132)
    assert.deepEqual(report.errors, [])
    assert.equal(report.tracks.length, 3)

    assert.equal(mock.state.tempo, 132)
    assert.equal(mock.state.scenes, 2)
    assert.deepEqual(
      mock.state.tracks.map((track) => [ track.name, track.type ]),
      [
        [ "Kick", "instrument" ],
        [ "Bass", "instrument" ],
        [ "FX", "effect" ]
      ]
    )
    assert.equal(mock.state.tracks[0].preset, files.preset)
    assert.deepEqual([ ...mock.state.tracks[0].clips.keys() ], [ 0, 1 ])
    assert.equal(mock.state.tracks[0].clips.get(0).file, files.clip)
    assert.deepEqual(mock.state.tracks[0].clips.get(1).steps, [ [ 0, 36, 100, 0.25 ] ])
    assert.equal(mock.state.stepSize, 0.25)
    assert.ok(
      mock.state.calls.some(
        (call) => call.op === "insertPreset" && call.file === files.preset
      )
    )
  } finally {
    await mock.stop()
  }
})

test("rejects a manifest with missing files before touching Bitwig", async () => {
  const { dir } = workspace()
  const manifest = path.join(dir, "broken.json")
  writeFileSync(
    manifest,
    JSON.stringify({
      tracks: [ { name: "Kick", preset: path.join(dir, "nope.bwpreset") } ]
    })
  )

  const ports = { request: 47832, reply: 47821 }
  const mock = await start(ports)

  try {
    await assert.rejects(
      run(process.execPath, [ path.join(root, "src/bitwigctl.mjs"), "apply", manifest ], {
        env: {
          ...process.env,
          BITWIG_OSC_PORT: String(ports.request)
        }
      }),
      (error) => error.code === 2 && MISSING_FILE.test(error.stderr)
    )
    assert.equal(mock.state.tracks.length, 0)
  } finally {
    await mock.stop()
  }
})
