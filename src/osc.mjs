// Minimal OSC 1.0 codec: strings, int32, float32, double, blobs.
// Only what the builder bridge needs, no dependencies.

const align = (buf) => {
  const rem = buf.length % 4
  return rem === 0 ? buf : Buffer.concat([ buf, Buffer.alloc(4 - rem) ])
}

const encodeString = (value) => align(Buffer.from(`${value}\0`, "utf8"))

const alignOffset = (offset) => {
  const rem = offset % 4
  return rem === 0 ? offset : offset + (4 - rem)
}

export const encodeMessage = (address, args = []) => {
  const parts = [ encodeString(address) ]
  let tags = ","
  const values = []

  for (const arg of args) {
    if (typeof arg === "string") {
      tags += "s"
      values.push(encodeString(arg))
    } else if (Number.isInteger(arg)) {
      tags += "i"
      const buf = Buffer.alloc(4)
      buf.writeInt32BE(arg)
      values.push(buf)
    } else if (typeof arg === "number") {
      tags += "f"
      const buf = Buffer.alloc(4)
      buf.writeFloatBE(arg)
      values.push(buf)
    } else if (Buffer.isBuffer(arg) || arg instanceof Uint8Array) {
      tags += "b"
      const body = Buffer.from(arg)
      const size = Buffer.alloc(4)
      size.writeInt32BE(body.length)
      values.push(Buffer.concat([ size, align(body) ]))
    } else {
      throw new TypeError(`unsupported OSC argument: ${typeof arg}`)
    }
  }

  return Buffer.concat([ ...parts, encodeString(tags), ...values ])
}

export const decodeMessage = (packet) => {
  let offset = 0

  const readString = () => {
    const end = packet.indexOf(0, offset)
    if (end < 0) {
      throw new Error("osc: unterminated string")
    }
    const value = packet.toString("utf8", offset, end)
    offset = alignOffset(end + 1)
    return value
  }

  const address = readString()
  const tags = readString()
  const args = []

  for (const tag of tags.slice(1)) {
    switch (tag) {
      case "s":
        args.push(readString())
        break
      case "i":
        args.push(packet.readInt32BE(offset))
        offset += 4
        break
      case "f":
        args.push(packet.readFloatBE(offset))
        offset += 4
        break
      case "d":
        args.push(packet.readDoubleBE(offset))
        offset += 8
        break
      case "b": {
        const size = packet.readInt32BE(offset)
        offset += 4
        args.push(packet.subarray(offset, offset + size))
        offset = alignOffset(offset + size)
        break
      }
      default:
        throw new Error(`osc: unsupported type tag ${tag}`)
    }
  }

  return { address, args }
}
