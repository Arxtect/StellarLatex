// Serves the benchmark page, the engine builds and the TeX Live mirror from
// one origin.
//
//   node bench/server.mjs [--port 8790] [--offline] [--latency-ms 0]
//                         [--bandwidth-mbps 0] [--verbose]
//
// /engines/<variant>/<file>   build/engines/<variant>/<file>
// /texlive/<flavor>/<path>    the mirror (texlive-mirror.mjs). A format file
//                             only works with the engine build that made it,
//                             so .cache/overrides/<flavor>/<path> is served
//                             first: `v1` holds the format the v1.0 sources
//                             build (bench/run.mjs --make-format); `rc0` is
//                             the endpoint as it is.
// /stats                      request counters since the last call, then reset
//
// --latency-ms and --bandwidth-mbps delay every mirror answer, to model a
// remote endpoint with fixed, repeatable numbers.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { pathSegments, TexliveMirror } from './texlive-mirror.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

const { values: args } = parseArgs({
  options: {
    port: { type: 'string', default: '8790' },
    offline: { type: 'boolean', default: false },
    'latency-ms': { type: 'string', default: '0' },
    'bandwidth-mbps': { type: 'string', default: '0' },
    verbose: { type: 'boolean', default: false },
    upstream: {
      type: 'string',
      default: 'https://latex.arxtect.cn/2026rc0/arxtect_version_20251120/',
    },
    'tl-archive': {
      type: 'string',
      default:
        'https://mirrors.tuna.tsinghua.edu.cn/tex-historic-archive/systems/texlive/2025/tlnet-final/',
    },
  },
})

const latencyMs = Number(args['latency-ms'])
const bytesPerMs = (Number(args['bandwidth-mbps']) * 1e6) / 8 / 1000

const mirror = new TexliveMirror({
  cacheDir: path.join(here, '.cache'),
  upstream: args.upstream,
  tlArchive: args['tl-archive'],
  offline: args.offline,
  log: args.verbose ? m => console.log(m) : () => {},
})

let stats = newStats()
function newStats() {
  return { requests: 0, ok: 0, missing: 0, failed: 0, bytes: 0, files: [] }
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
}

function sendFile(res, file) {
  fs.readFile(file, (err, body) => {
    if (err) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, {
      'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    })
    res.end(body)
  })
}

async function readOverride(flavor, segments) {
  const file = path.join(here, '.cache/overrides', flavor, ...segments)
  try {
    const body = await fs.promises.readFile(file)
    return { status: 200, headers: { fileid: path.basename(file) }, body }
  } catch {
    return null
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms))

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  let p
  try {
    p = decodeURIComponent(url.pathname)
  } catch {
    // A malformed escape used to throw here and stop the server.
    return res.writeHead(400).end()
  }
  if (p === '/' || p === '/bench.html') return sendFile(res, path.join(here, 'page/bench.html'))
  if (p.startsWith('/page/')) {
    const file = path.join(here, p)
    if (!file.startsWith(path.join(here, 'page') + path.sep)) return res.writeHead(403).end()
    return sendFile(res, file)
  }
  if (p.startsWith('/engines/')) {
    const file = path.join(root, 'build', p)
    if (!file.startsWith(path.join(root, 'build/engines') + path.sep)) return res.writeHead(403).end()
    return sendFile(res, file)
  }
  if (p === '/stats') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(stats))
    stats = newStats()
    return
  }
  if (url.pathname.startsWith('/texlive/')) {
    const segments = pathSegments(url.pathname.slice('/texlive/'.length))
    if (!segments || segments.length < 2) return res.writeHead(400).end()
    const [flavor, ...rest] = segments
    const rel = rest.map(encodeURIComponent).join('/')
    stats.requests++
    let answer
    try {
      answer = (await readOverride(flavor, rest)) ?? (await mirror.get(rel))
    } catch (error) {
      console.error(`mirror ${rel}: ${error.message}`)
      answer = { status: 502, headers: {} }
    }
    const size = answer.body?.length ?? 0
    await sleep(latencyMs + (bytesPerMs > 0 ? size / bytesPerMs : 0))
    if (answer.status === 200) {
      stats.ok++
      stats.bytes += size
    } else if (answer.status === 301) stats.missing++
    else stats.failed++
    stats.files.push(`${answer.status} ${rel}`)
    res.writeHead(answer.status, {
      ...answer.headers,
      'cache-control': 'no-store',
      'access-control-expose-headers': 'fileid, pkid',
    })
    res.end(answer.body)
    return
  }
  res.writeHead(404).end()
})

server.listen(Number(args.port), '127.0.0.1', () => {
  console.log(`bench server on http://127.0.0.1:${args.port}${args.offline ? ' (offline)' : ''}`)
})
