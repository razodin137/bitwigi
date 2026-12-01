#!/usr/bin/env node
import { readFileSync } from "node:fs"
import { createSocket } from "node:dgram"
import path from "node:path"

import { decodeMessage, encodeMessage } from "./osc.mjs"
import { resolveManifest } from "./manifest.mjs"

const PORT = Number(process.env.BITWIG_OSC_PORT ?? 47820)
const REPLY_PORT = 47821
const TIMEOUT_MS = Number(process.env.BITWIG_TIMEOUT_MS ?? 30000)

const fail = (message, code = 2) => {
  process.stderr.write(`${message}\n`)
  process.exit(code)
}

const listen = (port) =>
  new Promise((resolve, reject) => {
    const socket = createSocket("udp4")
    socket.once("error", reject)
    socket.bind(port, "127.0.0.1", () => resolve(socket))
  })

const waitForReport = (socket) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`no report from Bitwig on udp/${REPLY_PORT}`))
    }, Number.isNaN(TIMEOUT_MS) ? 30000 : TIMEOUT_MS)

    socket.on("message", (packet) => {
      const message = decodeMessage(packet)
      if (message.address !== "/builder/report") {
        return
      }
      clearTimeout(timer)
      const [ body ] = message.args
      try {
        resolve(JSON.parse(body))
      } catch (error) {
        reject(new Error(`invalid report: ${error.message}`))
      }
    })
  })

const send = (socket, address, args) =>
  new Promise((resolve, reject) => {
    socket.send(encodeMessage(address, args), PORT, "127.0.0.1", (error) =>
      error ? reject(error) : resolve()
    )
  })

const request = async (address, args) => {
  const socket = await listen(REPLY_PORT)
  try {
    const report = waitForReport(socket)
    await send(socket, address, args)
    return await report
  } finally {
    socket.close()
  }
}

const print = (report) => {
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  const failed = (report.errors ?? []).length > 0
  process.exitCode = failed ? 1 : 0
}

const apply = async (file) => {
  const manifestPath = path.resolve(file)
  let raw
  try {
    raw = JSON.parse(readFileSync(manifestPath, "utf8"))
  } catch (error) {
    fail(`cannot read manifest ${manifestPath}: ${error.message}`)
    return
  }

  const { manifest, errors } = resolveManifest(raw, path.dirname(manifestPath))
  if (errors.length > 0) {
    fail(`invalid manifest:\n${errors.map((line) => `  ${line}`).join("\n")}`)
    return
  }

  print(await request("/builder/apply", [ JSON.stringify(manifest) ]))
}

const [ , , command, ...rest ] = process.argv

if (command === "ping") {
  print(await request("/builder/ping", []))
} else if (command === "apply" && rest[0]) {
  await apply(rest[0])
} else {
  fail(
    [
      "usage: bitwigctl <command>",
      "  ping                 health check the controller bridge",
      "  apply <manifest>     create tracks, presets and clips"
    ].join("\n")
  )
}
