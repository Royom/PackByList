// Paths in the index are relative to exactly one selected folder, with "/" separators.
// Canonical forms are lookup keys only. Downloads keep the spelling on disk.
export const LIMITS = Object.freeze({
  rows: 50_000, files: 120_000, text: 8 * 1024 * 1024, bytes: 512 * 1024 * 1024
})

export function problem(code, detail = '') {
  return Object.assign(new Error(code), { code, detail })
}

// Greek uppercase sigma lowercases contextually. A suffix must not change a stem.
export const fold = value => value.normalize('NFC').toLowerCase().replaceAll('ς','σ').normalize('NFC')
const invalidChars = /[\x00-\x1f\x7f<>:"|?*\u200b\u202a-\u202e\u2066-\u2069\ufeff]/u

export function buildIndex(root, entries) {
  if (entries.length > LIMITS.files) throw problem('tooManyFiles')
  const byName = new Map()
  const byPath = new Map()
  const seen = new Set()

  function add(map, key, entry) {
    const bucket = map.get(key)
    if (bucket) bucket.push(entry)
    else map.set(key, [entry])
  }

  for (const entry of entries) {
    if (seen.has(entry.path)) throw problem('duplicatePath', entry.path)
    seen.add(entry.path)
    const path = fold(entry.path)
    const name = path.slice(path.lastIndexOf('/') + 1)
    add(byName, name, entry)
    add(byPath, path, entry)
    // Never loosen a dotted query such as "contract.pdf" into "contract.pdf.exe".
    const dot = name.lastIndexOf('.')
    if (dot > 0 && dot === name.indexOf('.') && dot < name.length - 1) {
      add(byName, name.slice(0, dot), entry)
      add(byPath, path.slice(0, path.lastIndexOf('.')), entry)
    }
  }
  return { root, rootKey: fold(root) + '/', size: entries.length, byName, byPath }
}

function parseLine(raw, index) {
  if (raw.includes('\t')) return { error: 'columns' }
  let start = 0, end = raw.length
  while (raw[start] === ' ') start++
  while (end > start && raw[end - 1] === ' ') end--
  const padded = raw.slice(start, end)
  if (padded.startsWith('"') && padded.endsWith('"')) return asQuery(padded.slice(1, -1))
  // Honor a literal leading space on disk. Only fall back to clipping ASCII
  // padding when the line as pasted cannot identify any file.
  if (padded !== raw) {
    const literal = asQuery(raw)
    if (!literal.error && optionsFor(index, literal).length) return literal
  }
  return asQuery(padded)
}

function asQuery(name) {
  const path = name.replaceAll('\\', '/')
  const explicit = path.startsWith('./')
  const value = explicit ? path.slice(2) : path
  if (!value || invalidChars.test(value) || value.split('/').some(part =>
    !part || part === '.' || part === '..' || /[. ]$/u.test(part))) {
    return { error: 'invalidName' }
  }
  return { name, value: fold(value), explicit, key: fold(path) }
}

function optionsFor(index, query) {
  const { value, explicit } = query
  if (!explicit && !value.includes('/')) return index.byName.get(value) || []
  const exact = index.byPath.get(value) || []
  if (explicit || !value.startsWith(index.rootKey)) return exact
  // Both "Box/f.txt" and "f.txt" can exist under a folder named Box.
  const relative = index.byPath.get(value.slice(index.rootKey.length)) || []
  return exact.length ? (relative.length ? [...exact, ...relative] : exact) : relative
}

export function match(index, text, choices = new Map()) {
  if (text.length > LIMITS.text) throw problem('tooMuchText')
  const lines = text.replace(/^\ufeff/, '').split(/\r\n?|\n/, LIMITS.rows + 2)
  if (lines.length > LIMITS.rows && !(lines.length === LIMITS.rows + 1 && lines.at(-1) === '')) {
    throw problem('tooManyRows')
  }
  const rows = [], files = []
  const counts = { matched: 0, missing: 0, ambiguous: 0, skipped: 0, duplicate: 0, invalid: 0 }
  const queries = new Map()
  const selected = new Map()

  function append(row, kind) {
    row.kind = kind
    rows.push(row)
    counts[kind]++
  }

  lines.forEach((raw, i) => {
    if (!raw.trim()) return
    const query = parseLine(raw, index)
    const row = { line: i + 1, input: query.name ?? raw.trim(), key: query.key }
    if (query.error) {
      row.error = query.error
      return append(row, 'invalid')
    }
    if (queries.has(query.key)) {
      row.sameAs = queries.get(query.key)
      return append(row, 'duplicate')
    }
    queries.set(query.key, row.line)
    const options = optionsFor(index, query)
    if (!options.length) return append(row, 'missing')
    let file = options[0]
    if (options.length > 1) {
      row.options = options
      const path = choices.get(query.key)
      if (path === '') return append(row, 'skipped')
      file = path === undefined ? undefined : options.find(candidate => candidate.path === path)
      if (!file) return append(row, 'ambiguous')
    }
    row.file = file
    row.byStem = fold(file.path.split('/').at(-1)) !== query.value.split('/').at(-1)
    if (selected.has(file.path)) {
      row.sameAs = selected.get(file.path)
      return append(row, 'duplicate')
    }
    selected.set(file.path, row.line)
    files.push(file)
    append(row, 'matched')
  })

  const partial = counts.missing + counts.skipped > 0
  const ready = files.length > 0 && !counts.ambiguous && !counts.invalid
  return { rows, files, counts, partial, ready }
}
