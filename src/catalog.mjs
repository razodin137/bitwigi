#!/usr/bin/env node
import { readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"

const TYPES = {
  ".wav": "audio",
  ".aif": "audio",
  ".aiff": "audio",
  ".flac": "audio",
  ".mp3": "audio",
  ".bwclip": "clip",
  ".bwpreset": "preset",
  ".bwimpulse": "impulse",
  ".wt": "wavetable",
  ".bwcurve": "curve",
  ".multisample": "multisample"
}

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const index = args.indexOf(name)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}

const root = path.resolve(
  option("--root", path.join(homedir(), ".BitwigStudio/installed-packages/5.0/Bitwig"))
)
const out = option("--out", "catalog.json")

const walk = (dir, files) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.name.startsWith(".")) {
      const file = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(file, files)
      } else if (entry.isFile()) {
        files.push(file)
      }
    }
  }
}

const files = []
walk(root, files)

const items = []
for (const file of files) {
  const ext = path.extname(file).toLowerCase()
  const type = TYPES[ext]
  if (type) {
    const id = path.relative(root, file)
    const parts = id.split(path.sep)
    const [ pack = "", ...rest ] = parts
    items.push({
      id,
      type,
      pack,
      category: rest.slice(0, -1).join("/"),
      name: path.basename(file, path.extname(file)),
      path: file,
      bytes: statSync(file).size
    })
  }
}

items.sort((a, b) => a.id.localeCompare(b.id))

const catalog = {
  root,
  generatedAt: new Date().toISOString(),
  count: items.length,
  items
}

mkdirSync(path.dirname(path.resolve(out)), { recursive: true })
writeFileSync(out, `${JSON.stringify(catalog, null, 2)}\n`)
process.stderr.write(`wrote ${items.length} items to ${path.resolve(out)}\n`)
