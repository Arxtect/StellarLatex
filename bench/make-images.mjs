// Writes the photographs of the large-images document: four 1000×1000 RGB
// PNGs of noise, ~3 MB each and the same bytes every time. They aren't
// committed; bench/setup.sh runs this.
//
//   node bench/make-images.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'corpus', 'large-images')

function chunk(type, data) {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0)
  return Buffer.concat([head, data, crc])
}

function noisePng(width, height, seed) {
  let x = seed >>> 0 || 1
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let i = 0; i < raw.length; i++) {
    if (i % (width * 3 + 1) === 0) continue // filter byte 0
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    raw[i] = x & 0xff
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr.set([8, 2, 0, 0, 0], 8) // 8-bit RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 1 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

for (let i = 0; i < 4; i++) {
  fs.writeFileSync(path.join(dir, `photo${i}.png`), noisePng(1000, 1000, 0x9e3779b9 + i))
}
console.log(`Wrote 4 photographs to ${path.relative(process.cwd(), dir)}`)
