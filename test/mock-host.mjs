import { createSocket } from "node:dgram"
import { readFileSync } from "node:fs"
import vm from "node:vm"

import { decodeMessage, encodeMessage } from "../src/osc.mjs"

// Emulates just enough of the Bitwig controller API to execute the real
// control script over real UDP. It is a test double, not a Bitwig substitute.
export class MockHost {
  constructor({ controllerPath, requestPort }) {
    this.controllerPath = controllerPath
    this.requestPort = requestPort
    this.state = {
      tempo: null,
      scenes: 1,
      tracks: [],
      selected: null,
      stepSize: null,
      calls: []
    }
    this.methods = new Map()
    this.interested = new Set()
    this.inInit = false
    this.socket = createSocket("udp4")
    this.ready = new Promise((resolve, reject) => {
      this.socket.once("error", reject)
      this.socket.bind(requestPort, "127.0.0.1", resolve)
    })
  }

  // Bitwig refuses to read a value outside init() unless it was marked
  // interested (or observed) there.
  value(current, key) {
    return {
      get: () => {
        if (!this.inInit && !this.interested.has(key)) {
          throw new Error(
            "Either call markInterested() or add at least one observer in init in order to access the current value"
          )
        }
        return current
      },
      markInterested: () => {
        this.interested.add(key)
      }
    }
  }

  async start() {
    const source = readFileSync(this.controllerPath, "utf8")
    const context = vm.createContext({
      host: this.host,
      loadAPI: () => {},
      JSON,
      Object,
      Array,
      String,
      Number,
      Math,
      console
    })
    vm.runInContext(source, context)
    this.inInit = true
    try {
      vm.runInContext("init()", context)
    } finally {
      this.inInit = false
    }
    await this.ready
    return this
  }

  async stop() {
    this.socket.close()
  }

  // Bitwig rejects section creation outside init(); mirror that so the
  // protocol tests catch callbacks that create their own handles.
  section() {
    if (!this.inInit) {
      throw new Error("Trying to create section outside of init()")
    }
  }

  get host() {
    return {
      defineController: () => {},
      defineMidiPorts: () => {},
      println: () => {},
      errorln: () => {},
      getHostProduct: () => "Bitwig Studio",
      getHostVersion: () => "mock",
      getHostApiVersion: () => 21,
      scheduleTask: (fn, delay) => setTimeout(fn, delay ?? 0),
      requestFlush: () => {},
      showPopupNotification: () => {},
      createApplication: () => {
        this.section()
        return this.application
      },
      getProject: () => this.project,
      createTransport: () => {
        this.section()
        return this.transport
      },
      createTrackBank: (count) => {
        this.section()
        return this.trackBank(count)
      },
      createLauncherCursorClip: () => {
        this.section()
        return this.cursorClip
      },
      getOscModule: () => this.oscModule
    }
  }

  get application() {
    return {
      projectName: () => this.value("Mock Project", "projectName"),
      createInstrumentTrack: (position) => this.createTrack(position, "instrument"),
      createAudioTrack: (position) => this.createTrack(position, "audio"),
      createEffectTrack: (position) => this.createTrack(position, "effect")
    }
  }

  get project() {
    return {
      createScene: () => {
        this.state.scenes += 1
      },
      getRootTrackGroup: () => ({})
    }
  }

  get transport() {
    return {
      tempo: () => ({
        set: (value) => {
          if (value < 0 || value > 1) {
            throw new Error(
              `Parameter value (=${value}) must be in the range 0.0 to 1.0`
            )
          }
          this.state.tempo = value
        },
        setRaw: (value) => {
          this.state.tempo = value
        }
      })
    }
  }

  createTrack(position, type) {
    const track = { name: null, type, preset: null, clips: new Map() }
    this.state.tracks.splice(position, 0, track)
    this.state.calls.push({ op: "createTrack", position, type })
    return track
  }

  trackBank(count) {
    return {
      getTrack: (index) => {
        const track = this.state.tracks[index]
        return {
          exists: () => this.value(Boolean(track), `exists:${index}`),
          name: () => this.value(track?.name ?? "", `name:${index}`),
          setName: (name) => {
            if (track) {
              track.name = name
            }
          },
          color: () => ({ set: () => {} }),
          startOfDeviceChainInsertionPoint: () => ({
            insertFile: (file) => {
              if (track) {
                track.preset = file
                this.state.calls.push({ op: "insertPreset", index, file })
              }
            }
          }),
          clipLauncherSlotBank: () => this.slotBank(index),
          getClipLauncherSlots: () => this.slotBank(index)
        }
      }
    }
  }

  slotBank(trackIndex) {
    return {
      getItemAt: (scene) => {
        const track = this.state.tracks[trackIndex]
        const slot = {
          createEmptyClip: (lengthBeats) => {
            track.clips.set(scene, { lengthBeats, steps: [] })
            this.state.calls.push({ op: "createEmptyClip", trackIndex, scene, lengthBeats })
          },
          select: () => {
            this.state.selected = { trackIndex, scene }
          },
          replaceInsertionPoint: () => ({
            insertFile: (file) => {
              track.clips.set(scene, { file, steps: [] })
              this.state.calls.push({ op: "insertClip", trackIndex, scene, file })
            }
          })
        }
        return slot
      }
    }
  }

  get cursorClip() {
    return {
      setStepSize: (size) => {
        this.state.stepSize = size
      },
      setStep: (x, y, velocity, duration) => {
        const { trackIndex, scene } = this.state.selected ?? {}
        const clip = this.state.tracks[trackIndex]?.clips.get(scene)
        if (!clip) {
          throw new Error("no selected clip")
        }
        clip.steps.push([ x, y, velocity, duration ])
        this.state.calls.push({ op: "step", trackIndex, scene, x, y, velocity, duration })
      }
    }
  }

  get oscModule() {
    return {
      createAddressSpace: () => {
        const space = {
          registerMethod: (address, pattern, description, callback) => {
            this.methods.set(address, callback)
          }
        }
        return space
      },
      connectToUdpServer: (host, port) => {
        this.state.replyTarget = { host, port }
        return {
          sendMessage: (address, ...out) => {
            this.socket.send(encodeMessage(address, out), port, host)
          }
        }
      },
      createUdpServer: () => {
        this.socket.on("message", (packet) => {
          const message = decodeMessage(packet)
          const callback = this.methods.get(message.address)
          if (!callback) {
            return
          }
          const { args } = message
          callback(null, {
            getString: (index) => String(args[index]),
            getInt: (index) => Number(args[index]),
            getFloat: (index) => Number(args[index]),
            getArguments: () => args
          })
        })
      }
    }
  }
}
