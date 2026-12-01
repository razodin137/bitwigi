import { existsSync, statSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"

const TRACK_TYPES = new Set([ "instrument", "audio", "effect" ])
const MAX_TRACKS = 64
const MAX_SCENES = 64

const isObject = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const isInt = (value, min, max) =>
  Number.isInteger(value) && value >= min && value <= max

const isFile = (file) => {
  try {
    return existsSync(file) && statSync(file).isFile()
  } catch {
    return false
  }
}

const expand = (value, baseDir) => {
  let file = value
  if (file === "~" || file.startsWith("~/")) {
    file = path.join(homedir(), file.slice(1))
  }
  return path.resolve(baseDir, file)
}

export const resolveManifest = (raw, baseDir = process.cwd()) => {
  const errors = []
  const manifest = { tracks: [] }

  if (!isObject(raw)) {
    return { manifest, errors: [ "manifest must be a JSON object" ] }
  }

  if (raw.tempo !== undefined) {
    if (typeof raw.tempo !== "number" || raw.tempo < 20 || raw.tempo > 999) {
      errors.push("tempo must be a number between 20 and 999")
    } else {
      manifest.tempo = raw.tempo
    }
  }

  const scenes = raw.scenes ?? 1
  if (!isInt(scenes, 1, MAX_SCENES)) {
    errors.push(`scenes must be an integer between 1 and ${MAX_SCENES}`)
  }
  manifest.scenes = isInt(scenes, 1, MAX_SCENES) ? scenes : 1

  if (!Array.isArray(raw.tracks)) {
    return { manifest, errors: [ ...errors, "tracks must be an array" ] }
  }
  if (raw.tracks.length > MAX_TRACKS) {
    errors.push(`at most ${MAX_TRACKS} tracks are allowed`)
  }

  raw.tracks.slice(0, MAX_TRACKS).forEach((spec, index) => {
    const where = `tracks[${index}]`
    if (!isObject(spec)) {
      errors.push(`${where} must be an object`)
      return
    }

    const type = spec.type ?? "instrument"
    if (!TRACK_TYPES.has(type)) {
      errors.push(`${where}.type must be one of ${[ ...TRACK_TYPES ].join(", ")}`)
    }

    const track = {
      type: TRACK_TYPES.has(type) ? type : "instrument",
      name: typeof spec.name === "string" ? spec.name : undefined,
      preset: undefined,
      clips: []
    }

    if (spec.preset !== undefined) {
      if (typeof spec.preset !== "string" || spec.preset === "") {
        errors.push(`${where}.preset must be a non-empty string`)
      } else {
        const preset = expand(spec.preset, baseDir)
        if (!isFile(preset)) {
          errors.push(`${where}.preset does not exist: ${preset}`)
        } else {
          track.preset = preset
        }
      }
    }

    if (spec.clips !== undefined && !Array.isArray(spec.clips)) {
      errors.push(`${where}.clips must be an array`)
    }

    (spec.clips ?? []).forEach((clip, clipIndex) => {
      const at = `${where}.clips[${clipIndex}]`
      if (!isObject(clip)) {
        errors.push(`${at} must be an object`)
        return
      }
      if (!isInt(clip.scene, 0, scenes - 1)) {
        errors.push(`${at}.scene must be an integer between 0 and ${scenes - 1}`)
        return
      }

      const hasFile = clip.file !== undefined
      const hasMidi = clip.midi !== undefined
      if (hasFile === hasMidi) {
        errors.push(`${at} needs exactly one of file or midi`)
        return
      }

      if (hasFile) {
        if (typeof clip.file !== "string" || clip.file === "") {
          errors.push(`${at}.file must be a non-empty string`)
          return
        }
        const file = expand(clip.file, baseDir)
        if (!isFile(file)) {
          errors.push(`${at}.file does not exist: ${file}`)
          return
        }
        track.clips.push({ scene: clip.scene, file })
        return
      }

      const { midi } = clip
      if (!isObject(midi)) {
        errors.push(`${at}.midi must be an object`)
        return
      }
      if (!isInt(midi.lengthBeats, 1, 4096)) {
        errors.push(`${at}.midi.lengthBeats must be an integer between 1 and 4096`)
        return
      }
      const stepSize = midi.stepSize ?? 0.25
      if (typeof stepSize !== "number" || stepSize <= 0 || stepSize > 16) {
        errors.push(`${at}.midi.stepSize must be a number in (0, 16]`)
        return
      }
      if (!Array.isArray(midi.notes)) {
        errors.push(`${at}.midi.notes must be an array of [step, key, velocity, duration]`)
        return
      }
      const notes = []
      for (const [ noteIndex, note ] of midi.notes.entries()) {
        const valid =
          Array.isArray(note) &&
          note.length === 4 &&
          isInt(note[0], 0, 4095) &&
          isInt(note[1], 0, 127) &&
          isInt(note[2], 1, 127) &&
          typeof note[3] === "number" &&
          note[3] > 0
        if (valid) {
          notes.push(note)
        } else {
          errors.push(`${at}.midi.notes[${noteIndex}] must be [step, key, velocity, duration]`)
        }
      }
      track.clips.push({
        scene: clip.scene,
        midi: { lengthBeats: midi.lengthBeats, stepSize, notes }
      })
    })

    manifest.tracks.push(track)
  })

  return { manifest, errors }
}
