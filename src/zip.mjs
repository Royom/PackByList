import { LIMITS, problem } from './match.mjs'

// Classic ZIP, method 0 (STORE), UTF-8. No ZIP64 or data descriptors are needed
// within our size/count limits. Each CRC covers the exact chunks put in the ZIP.
const encodePath = new TextEncoder()
const reserved = /^(?:con|prn|aux|nul|clock\$|conin\$|conout\$|(?:com|lpt)[1-9¹²³])$/iu
const forbidden = /[\\\x00-\x1f\x7f<>:"|?*\u200b\u202a-\u202e\u2066-\u2069\ufeff\ud800-\udfff]/u

function checkPath(path, seen) {
  const parts = path.split('/')
  let key = ''
  for (const [i, part] of parts.entries()) {
    const base = part.split('.')[0].trimEnd()
    if (!part || forbidden.test(part) || /[. ]$/u.test(part) || reserved.test(base)) {
      throw problem('unsafePath', path)
    }
    // Track every ancestor. A file "A" and the directory in "a/b" also conflict.
    key += '/' + part.normalize('NFC').toUpperCase().toLowerCase()
    const isFile = i === parts.length - 1
    const old = seen.get(key)
    if (old && (old.isFile || isFile || part !== old.part)) throw problem('collision', path)
    if (!old) seen.set(key, { part, isFile })
  }
}

// Advancing the same check incrementally lets the page repaint between slow
// filesystem metadata reads. An unfinished check never produces a usable size.
export function inspectBatch(entries) {
  if (!entries.length) throw problem('emptyZip')
  if (entries.length >= 0xffff) throw problem('tooManyEntries')
  const seen = new Map()
  let cursor = 0, bytes = 22, payload = 0
  return (amount = entries.length) => {
    const end = Math.min(cursor + amount, entries.length)
    for (; cursor < end; cursor++) {
      const {path, file} = entries[cursor]
      checkPath(path, seen)
      const length = encodePath.encode(path).length
      if (length > 0xffff) throw problem('unsafePath', path)
      const size = file.size
      if (!Number.isSafeInteger(size) || size < 0) throw problem('badSize', path)
      payload += size
      bytes += 30 + 46 + length * 2 + size
      if (bytes > LIMITS.bytes) throw problem('tooLarge')
    }
    return cursor === entries.length ? { bytes, payload } : null
  }
}

export function inspectZip(entries) {
  return inspectBatch(entries)()
}

const crcTable = Uint32Array.from({length: 256}, (_, value) => {
  for (let i = 0; i < 8; i++) {
    value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1
  }
  return value
})

function updateCrc(crc, bytes) {
  for (let i = 0; i < bytes.length; i++) {
    crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8)
  }
  return crc
}

function zipTime(modified) {
  const d = new Date(modified)
  if (!Number.isFinite(d.getTime()) || d.getFullYear() < 1980) return [0, 33]
  if (d.getFullYear() > 2107) return [(23 << 11) | (59 << 5) | 29, (127 << 9) | (12 << 5) | 31]
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  return [time, date]
}

function headers({path, file}, crc, offset) {
  const name = encodePath.encode(path)
  const local = new Uint8Array(30 + name.length)
  const central = new Uint8Array(46 + name.length)
  const l = new DataView(local.buffer)
  const c = new DataView(central.buffer)
  const [time, date] = zipTime(file.lastModified)
  l.setUint32(0, 0x04034b50, true)
  l.setUint16(4, 20, true)
  l.setUint16(6, 0x0800, true)
  l.setUint16(10, time, true)
  l.setUint16(12, date, true)
  l.setUint32(14, crc, true)
  l.setUint32(18, file.size, true)
  l.setUint32(22, file.size, true)
  l.setUint16(26, name.length, true)
  local.set(name, 30)
  c.setUint32(0, 0x02014b50, true)
  c.setUint16(4, 20, true)
  central.set(local.subarray(4, 30), 6)
  c.setUint32(42, offset, true)
  central.set(name, 46)
  return { local, central }
}

function trailer(count, length, offset) {
  const bytes = new Uint8Array(22)
  const v = new DataView(bytes.buffer)
  v.setUint32(0, 0x06054b50, true)
  v.setUint16(8, count, true)
  v.setUint16(10, count, true)
  v.setUint32(12, length, true)
  v.setUint32(16, offset, true)
  return bytes
}

// File.arrayBuffer() cannot itself be cancelled. Stop waiting when cancelled,
// detach the listener and ignore late data, including a late read error.
async function smallRead(file, signal) {
  if (!signal) return file.arrayBuffer()
  signal.throwIfAborted()
  let abort
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, {once:true})
  })
  try {
    return await Promise.race([file.arrayBuffer(), cancelled])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

async function snapshot(entry, signal, advance) {
  const chunks = []
  let reader
  let crc = -1, size = 0
  const cancel = () => { reader.cancel().catch(() => {}) }
  try {
    // For small files, a single read avoids per-stream latency in WebKit.
    if (entry.file.size <= 1024 * 1024 && entry.file.arrayBuffer) {
      const value = new Uint8Array(await smallRead(entry.file, signal))
      signal?.throwIfAborted()
      if (value.byteLength !== entry.file.size) throw new Error('Size changed')
      // arrayBuffer() has already made an independent copy.
      chunks.push(value)
      return { chunks, crc: ~updateCrc(crc, value) >>> 0, unreported: value.byteLength }
    }
    reader = entry.file.stream().getReader()
    signal?.addEventListener('abort', cancel, {once: true})
    while (true) {
      signal?.throwIfAborted()
      const {done, value} = await reader.read()
      signal?.throwIfAborted()
      if (done) break
      size += value.byteLength
      if (size > entry.file.size) throw new Error('Size increased')
      crc = updateCrc(crc, value)
      // Snapshot the bytes now. Reusing the live File could re-read changed data.
      chunks.push(new Blob([value]))
      await advance(value.byteLength)
    }
    if (size !== entry.file.size) throw new Error('Short read')
    return { chunks, crc: ~crc >>> 0 }
  } catch (cause) {
    if (reader) cancel()
    signal?.throwIfAborted()
    throw problem('readFailed', entry.path)
  } finally {
    signal?.removeEventListener('abort', cancel)
    reader?.releaseLock()
  }
}

export async function makeZip(entries, {signal, onProgress} = {}) {
  signal?.throwIfAborted()
  const {bytes, payload} = inspectZip(entries)
  const pieces = [], directory = []
  // Group tiny files into a single immutable Blob to avoid one browser
  // storage handle per file. Seal each group before processing more data.
  let group = [], groupBytes = 0
  function seal() {
    if (!group.length) return
    pieces.push(new Blob(group))
    group = []
    groupBytes = 0
  }
  let count = 0, offset = 0, dirLength = 0, processed = 0
  let lastPaint = performance.now()
  const advance = async n => {
    processed += n
    if (performance.now() - lastPaint < 45) return
    onProgress?.({count, total: entries.length, processed, payload})
    await new Promise(resolve => setTimeout(resolve, 0))
    lastPaint = performance.now()
  }
  while (count < entries.length) {
    signal?.throwIfAborted()
    // Bound concurrent reads to eight small files or one large stream.
    let end = count
    while (end < entries.length && end - count < 8 && entries[end].file.size <= 1024 * 1024) end++
    const batch = entries.slice(count, Math.max(count + 1, end))
    const saved = await Promise.all(batch.map(entry => snapshot(entry, signal, advance)))
    signal?.throwIfAborted()
    let completed = 0
    for (const {chunks, crc, unreported = 0} of saved) {
      const entry = entries[count++]
      const {local, central} = headers(entry, crc, offset)
      group.push(local)
      for (const chunk of chunks) group.push(chunk)
      groupBytes += local.byteLength + entry.file.size
      if (group.length >= 512 || groupBytes >= 2 * 1024 * 1024) seal()
      directory.push(central)
      offset += local.byteLength + entry.file.size
      dirLength += central.byteLength
      completed += unreported
    }
    await advance(completed)
  }
  onProgress?.({count, total: entries.length, processed, payload})
  signal?.throwIfAborted()
  seal()
  const zip = new Blob([...pieces, ...directory, trailer(count, dirLength, offset)],
    {type: 'application/zip'})
  if (zip.size !== bytes) throw problem('zipSize')
  return zip
}
