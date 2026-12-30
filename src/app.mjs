import { buildIndex, match, LIMITS, problem, fold } from './match.mjs'
import { inspectBatch, makeZip } from './zip.mjs'
import { words } from './words.mjs'

const $ = id => document.getElementById(id)
const list = $('names'), modal = $('modal')
let directory = $('directory')
const PAGE_SIZE = 50
const language = navigator.languages?.[0] || navigator.language || 'en'
let zh = /^zh/i.test(language)
let index = null, result = null, preview = null, example = false
let job = null, awaitingFolder = null, filter = 'all', page = 0, updateTimer
let revision = 0
let numberCount = 0
let exampleText = ''
let failure = null, notice = null, viewRows = []
const choices = new Map()
const supported = 'webkitdirectory' in directory && typeof File.prototype.stream === 'function'

const singular = { fileCount: '1 file', selected: '1 file selected', nameCount: '1 line in the list', waiting: 'Review 1 item below' }
function t(key, ...args) {
  if (!zh && args[0] === '1' && Object.hasOwn(singular, key)) return singular[key]
  return words[key][zh ? 1 : 0].replace(/\{(\d+)\}/g, (_, n) => args[n])
}
function number(n) { return n.toLocaleString('en-US') }
function bytes(n) {
  const units = ['B', 'KiB', 'MiB', 'GiB']
  let i = 0
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++ }
  return (i ? n.toFixed(1) : n) + ' ' + units[i]
}
function element(tag, cls, text) {
  const el = document.createElement(tag)
  if (cls) el.className = cls
  if (text !== undefined) el.textContent = text
  return el
}
function button(title, cls, action) {
  const el = element('button', cls, title)
  el.addEventListener('click', action)
  return el
}
function localized() {
  document.documentElement.lang = zh ? 'zh-CN' : 'en'
  document.title = 'PackByList · ' + t('title')
  document.querySelectorAll('[data-t]').forEach(el => { el.textContent = t(el.dataset.t) })
  $('language').querySelector('span').textContent = zh ? 'English' : '中文'
  $('language').setAttribute('lang', zh ? 'en' : 'zh-CN')
  $('close').setAttribute('aria-label', t('close'))
  $('filters').setAttribute('aria-label', t('filters'))
  list.placeholder = t('placeholder')
  notice = null
  draw()
}

function showError(err) {
  failure = err
  const alert = $('alert')
  alert.replaceChildren()
  alert.hidden = !err
  if (err) {
    const key = Object.hasOwn(words, err.code) ? err.code : 'failed'
    alert.textContent = t(key)
    if (err.detail) alert.append(' ', element('bdi', '', err.detail))
  }
}

function syncNumbers() {
  const height = parseFloat(getComputedStyle(list).lineHeight) || 26
  const first = Math.floor(list.scrollTop / height)
  const lines = Array.from({length: Math.max(0, Math.min(18, numberCount - first))}, (_, i) => first + 1 + i)
  $('numbers').textContent = lines.join('\n')
  $('numbers').scrollTop = list.scrollTop - first * height
}

function controls() {
  const busy = !!job || !!awaitingFolder
  const hasData = !!index || !!list.value
  $('sample').hidden = hasData
  $('reset').hidden = !hasData
  $('paste').hidden = !!list.value
  $('clear').hidden = !list.value
  $('demoNotice').hidden = !example
  $('demoNotice').textContent = t(result?.counts.ambiguous ? 'demo' : 'demoDone')
  document.body.classList.toggle('with-review', !!result?.rows.length)
  $('drop').classList.toggle('loaded', !!index)
  $('rootName').textContent = index?.root || ''
  $('directory').title = index?.root || ''
  $('folderPrompt').textContent = index ? '' : t('pick')
  $('browse').textContent = index ? t('change') : t('browse')
  $('folderInfo').textContent = t(index ? 'keepStill' : 'inside')
  $('fileCount').textContent = index ? t('fileCount', number(index.size)) : ''
  for (const el of [$('clear'), $('sample'), $('reset'), $('language'), $('paste'), list]) {
    el.disabled = busy
  }
  directory.disabled = !!job || !supported
  $('review').inert = busy
  $('save').hidden = !!job
  $('cancel').hidden = !job
  $('progress').hidden = !job
  $('save').disabled = busy || !!failure || !result?.ready || !preview
  $('save').querySelector('span').textContent = result?.partial && result.ready ?
    t('saveOnly', number(result.files.length)) : t('save')
  numberCount = (list.value || list.placeholder).split('\n', LIMITS.rows + 1).length
  syncNumbers()
}

function status(title, detail = '', state = '') {
  $('stateTitle').textContent = title
  $('stateDetail').textContent = detail
  $('stateDetail').hidden = !detail
  $('stateTitle').parentElement.parentElement.dataset.state = state
}
function updateStatus() {
  if (job) return
  if (failure) return status(t('paused'))
  if (updateTimer || (result?.files.length && !preview)) return status(t('check'))
  if (awaitingFolder) return status(t('folderBusy'))
  if (notice) return status(notice.title, notice.detail, 'done')
  if (!index) {
    const count = list.value.trim() ? list.value.split('\n', LIMITS.rows + 1).filter(v => v.trim()).length : 0
    return status(t(count ? 'needFolder' : 'needBoth'), count ? t('nameCount', number(count)) : '')
  }
  if (!result?.rows.length) return status(t('needNames'))
  const c = result.counts
  const left = c.invalid + c.ambiguous
  const parts = []
  if (preview) parts.push('ZIP ' + bytes(preview.bytes))
  for (const k of ['missing','skipped','duplicate']) {
    if (c[k]) parts.push(t(k) + ' ' + number(c[k]))
  }
  let primary = c.matched ? t('selected', number(c.matched)) : t('nothing')
  if (left) {
    if (c.matched) parts.unshift(primary)
    primary = t(c.invalid ? 'waiting' : 'resolve', number(left))
  }
  status(primary, parts.join('  ·  '), left || c.missing || c.skipped ? 'attention' : 'done')
}

function changeFilter(key) {
  filter = key
  page = 0
  renderReview()
  $('filters').querySelector('[aria-pressed="true"]')?.focus({preventScroll:true})
}
function renderReview() {
  const visible = !!result?.rows.length
  $('review').hidden = !visible
  $('rows').replaceChildren()
  $('filters').replaceChildren()
  viewRows = []
  if (!visible) return
  const {counts, rows} = result
  $('missingCopy').hidden = !counts.missing
  if (filter !== 'all' && !counts[filter]) { filter = 'all'; page = 0 }
  for (const k of ['all','invalid','ambiguous','missing','matched','skipped','duplicate']) {
    const count = k === 'all' ? rows.length : counts[k]
    if (!count) continue
    const b = button(t(k) + ' ' + number(count), 'filter', () => changeFilter(k))
    b.dataset.kindFilter = k
    b.setAttribute('aria-pressed', String(k === filter))
    $('filters').append(b)
  }
  viewRows = filter === 'all' ? rows : rows.filter(r => r.kind === filter)
  page = Math.min(page, Math.ceil(viewRows.length / PAGE_SIZE) - 1)
  renderPage()
}
function renderPage() {
  const start = page * PAGE_SIZE
  const fragment = document.createDocumentFragment()
  for (const row of viewRows.slice(start, start + PAGE_SIZE)) {
    const item = element('li','row')
    item.dataset.kind = row.kind
    item.dataset.line = row.line
    const source = element('div','source')
    source.append(element('span','line',row.line), element('bdi','',row.input))
    const detail = element('div','detail')
    if (row.kind === 'duplicate') detail.textContent = t('same', row.sameAs)
    else if (row.kind === 'invalid') detail.textContent = t(row.error)
    else if (row.kind === 'missing') detail.textContent = t('noMatch')
    else if (row.kind === 'skipped') detail.textContent = t('noPick')
    else if (row.file) detail.append(element('bdi','',row.file.path))
    else if (row.options) {
      detail.append(element('bdi','',row.options[0].path), ' + ' + number(row.options.length - 1))
    }
    const action = element('div','row-action')
    if (row.options) {
      const b = button(row.kind === 'ambiguous' ? t('choose', number(row.options.length)) : t('reselect'),
        'choose', () => choose(row))
      b.setAttribute('aria-label', b.textContent + ' · ' + row.input)
      action.append(b)
    } else {
      action.append(element('span','tag',t(row.kind)))
    }
    item.append(source, detail, action)
    fragment.append(item)
  }
  $('rows').replaceChildren(fragment)
  const total = Math.ceil(viewRows.length / PAGE_SIZE)
  $('pages').hidden = total <= 1
  $('previous').disabled = page === 0
  $('next').disabled = page === total - 1
  $('pageNumber').textContent = (page + 1) + ' / ' + total
}
function draw() {
  controls()
  showError(failure)
  updateStatus()
  renderReview()
}

async function evaluate(resetView = true) {
  revision++
  clearTimeout(updateTimer)
  updateTimer = null
  result = null
  preview = null
  failure = null
  notice = null
  if (resetView) { filter = 'all'; page = 0 }
  try {
    if (!supported) throw problem('unsupported')
    if (index) {
      result = match(index, list.value, choices)
      if (choices.size) {
        const active = new Set(result.rows.filter(r => r.options).map(r => r.key))
        for (const key of choices.keys()) if (!active.has(key)) choices.delete(key)
      }
      if (result.files.length) {
        const current = result
        const step = inspectBatch(current.files)
        let paint = performance.now(), shown = false
        for (let checked = 128; !(preview = step(128)); checked += 128) {
          if (performance.now() - paint < 32) continue
          if (!shown) { draw(); shown = true }
          status(t('check'), number(checked) + ' / ' + number(current.files.length))
          if (globalThis.scheduler?.yield) await globalThis.scheduler.yield()
          else await new Promise(resolve => setTimeout(resolve, 0))
          if (current !== result) return
          paint = performance.now()
        }
      }
    }
  } catch (err) { failure = err }
  draw()
}

let alignPaste = false
function edit(event) {
  revision++
  if (!event) return evaluate()
  // Some input methods dispatch a pair of events for *every* pasted line.
  // Invalidate synchronously, then inspect the new text once per event burst.
  if (updateTimer || event.inputType === 'insertFromPaste' || event.data?.includes('\n')) {
    alignPaste = true
  }
  if (updateTimer) return
  result = null
  preview = null
  notice = null
  $('save').disabled = true
  $('review').inert = true
  updateTimer = setTimeout(() => {
    evaluate()
    if (alignPaste) {
      list.scrollLeft = 0
      alignPaste = false
    }
  }, 0)
}

function openModal(title, text) {
  $('modalTitle').textContent = title
  $('modalInfo').textContent = text
  $('modalButtons').replaceChildren()
  $('modalBody').replaceChildren()
}

function choose(row) {
  revision++
  const select = path => {
    modal.close()
    choices.set(row.key, path)
    evaluate(false)
    const next = $('rows').querySelector('[data-line="' + row.line + '"] button') ||
      $('rows').querySelector('button') || $('save')
    next.focus({preventScroll:true})
  }
  openModal(t('selectTitle'), t('selectHint', row.input, number(row.options.length)))
  const input = element('input', 'path-filter')
  input.type = 'search'
  input.placeholder = t('filterPaths')
  input.setAttribute('aria-label', input.placeholder)
  const options = element('div','options')
  if (row.options.length > 8) $('modalBody').append(input)
  $('modalBody').append(options)
  function display() {
    const value = fold(input.value.replaceAll('\\','/'))
    const found = value ? row.options.filter(f => fold(f.path).includes(value)) : row.options
    options.replaceChildren()
    let index = 0
    function more() {
      const batch = found.slice(index,index + PAGE_SIZE)
      for (const file of batch) {
        const b = button(file.path, 'option', () => select(file.path))
        b.setAttribute('aria-pressed', String(choices.get(row.key) === file.path))
        options.append(b)
      }
      index += batch.length
      if (index < found.length) {
        const b = button(t('showMore'), 'link', () => { b.remove(); more() })
        options.append(b)
      }
    }
    if (found.length) more()
    else options.textContent = t('noMatch')
  }
  input.addEventListener('input', display)
  display()
  $('modalButtons').append(button(t('skip'), 'secondary', () => select('')))
  modal.showModal()
  $('modalBody').querySelector('input, button')?.focus()
}

function reset() {
  openModal('', '')
  choices.clear()
  leaveDemo()
  list.value = ''
  directory.value = ''
  index = null
  evaluate()
  list.focus({preventScroll:true})
}
function demo() {
  const files = zh ? [
    '北区/SKU-0081.csv','北区/说明.txt','南区/说明.txt','报价/清单 024.csv','南区/SKU-0082.csv'
  ] : [
    'North/SKU-0081.csv','North/Notes.txt','South/Notes.txt','Quotes/Items 024.csv','South/SKU-0082.csv'
  ]
  const entries = files.map(path => ({
    path, file: new File(['PackByList demo\n' + path + '\n'],path.split('/').at(-1))
  }))
  index = buildIndex(t('demoRoot'), entries)
  list.value = zh ? 'SKU-0081\n说明.txt\n报价/清单 024.csv\n封面.png' :
    'SKU-0081\nNotes.txt\nQuotes/Items 024.csv\nCover.png'
  choices.clear()
  exampleText = list.value
  example = true
  evaluate()
}

function leaveDemo() {
  if (example && list.value === exampleText) list.value = ''
  exampleText = ''
  example = false
}
function folderError(err) {
  awaitingFolder = null
  index = null
  choices.clear()
  leaveDemo()
  evaluate()
  showError(err)
  updateStatus()
  $('save').disabled = true
}
function folderChanged() {
  const files = directory.files
  awaitingFolder = null
  leaveDemo()
  choices.clear()
  try {
    if (!files.length) throw problem('folderEmpty')
    if (files.length > LIMITS.files) throw problem('tooManyFiles')
    const root = files[0].webkitRelativePath.split('/')[0]
    const prefix = root + '/'
    const entries = Array.from(files, file => {
      if (!root || !file.webkitRelativePath.startsWith(prefix)) throw problem('folderFailed')
      return {path: file.webkitRelativePath.slice(prefix.length), file}
    })
    index = buildIndex(root, entries)
    evaluate()
  } catch (err) {
    folderError(err)
  } finally {
    // Reselecting the same folder should take a fresh snapshot in every browser.
    directory.value = ''
  }
}

function folderStarted(origin) {
  revision++
  awaitingFolder = origin
  notice = null
  if (origin === 'drop') {
    // The user has already committed to a different source. A cancelled
    // browser scan must never make the previous folder downloadable again.
    index = null
    choices.clear()
    leaveDemo()
    evaluate()
  } else {
    controls()
    updateStatus()
  }
}
function rejectOverlap(event) {
  event.preventDefault()
  // Native directory enumeration is asynchronous. There is no operation ID
  // on its change/cancel events, so retire the input that owns that scan.
  const old = directory
  directory = old.cloneNode(false)
  directory.value = ''
  old.replaceWith(directory)
  bindDirectory(directory)
  folderError(problem('folderConflict'))
}
function onDrop(event) {
  $('drop').classList.remove('over')
  const items = event.dataTransfer?.items
  if (!items || !Array.from(items).some(i => i.kind === 'file')) return
  if (awaitingFolder) return rejectOverlap(event)
  if (job || event.target !== directory || items.length !== 1 || items[0].webkitGetAsEntry?.()?.isFile) {
    event.preventDefault()
    if (!job) folderError(problem('folderOnly'))
    return
  }
  // Use the native directory input. Do not preventDefault on a valid folder drop.
  folderStarted('drop')
}

async function paste() {
  if (job) return
  list.focus()
  const request = ++revision
  try {
    const text = await navigator.clipboard.readText()
    if (request !== revision || !text || list.value || job || awaitingFolder) return
    list.value = text
    edit()
  } catch {
    if (request === revision) status(t('pasteManual'))
  }
}
async function copyMissing() {
  const request = ++revision
  const text = result.rows.filter(r => r.kind === 'missing')
    .map(r => r.input.startsWith(' ') ? '"' + r.input + '"' : r.input).join('\n')
  try {
    await navigator.clipboard.writeText(text)
    if (request === revision) status(t('copied'), '', 'done')
  } catch {
    if (request !== revision || modal.open) return
    openModal(t('missingTitle'), t('copyManual'))
    const area = element('textarea','missing')
    area.value = text
    area.readOnly = true
    area.setAttribute('aria-label', t('missingTitle'))
    $('modalBody').append(area)
    modal.showModal()
    area.select()
  }
}

async function save() {
  if (job || awaitingFolder || updateTimer || !result?.ready || !preview || failure) return
  const {files, partial} = result
  notice = null
  job = new AbortController()
  controls()
  $('progress').value = 0
  status(t('pending'))
  try {
    const zip = await makeZip(files, {
      signal: job.signal,
      onProgress: ({count, total, processed, payload}) => {
        $('progress').value = payload ? processed / payload : count / total
        status(t('pending'), t('progress', number(count), number(total), bytes(processed)))
      }
    })
    const a = element('a')
    const url = URL.createObjectURL(zip)
    a.download = 'PackByList-' + files.length + (partial ? '-partial' : '') + '.zip'
    a.href = url
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
    notice = {title: t('requested') + ' · ' + a.download, detail: t('reviewDownload')}
  } catch (err) {
    if (job.signal.aborted) notice = {title: t('cancelled')}
    else showError(err)
    // Never leave an earlier successful download message visible after a failure.
  } finally {
    job = null
    controls()
    updateStatus()
  }
}
function requestSave() {
  if (job || updateTimer || !result?.ready || !preview || failure || awaitingFolder) return
  revision++
  if (!result.partial) return save()
  const c = result.counts
  openModal(t('partialTitle'), t('partialBody', number(c.matched), number(c.missing), number(c.skipped)))
  $('modalButtons').append(
    button(t('cancel'), 'secondary', () => modal.close()),
    button(t('continue'), 'primary', () => { modal.close(); save() })
  )
  modal.showModal()
}

// Avoid quadratic native editing when an input method inserts multiline text
// as thousands of individual operations. Preserve any text outside the selection.
function insertBatch(event, text) {
  if (!event.cancelable || event.isComposing || !text || text.length < 1024 ||
      !/[\n\r]/.test(text) || list.disabled) return
  event.preventDefault()
  list.setRangeText(text.replace(/\r\n?/g, '\n'), list.selectionStart, list.selectionEnd, 'end')
  alignPaste = true
  list.dispatchEvent(new Event('input', {bubbles:true}))
}
// A replacement column can belong to a different customer even when some
// names recur. Keep decisions on local edits only.
function forgetReplacedList() {
  if (list.selectionStart === 0 && list.selectionEnd === list.value.length) choices.clear()
}
list.addEventListener('beforeinput', event => {
  forgetReplacedList()
  if (event.inputType === 'insertText' || event.inputType === 'insertFromPaste') {
    insertBatch(event, event.data)
  }
})
list.addEventListener('paste', event => {
  forgetReplacedList()
  insertBatch(event, event.clipboardData?.getData('text/plain'))
})
list.addEventListener('input', edit)
list.addEventListener('scroll', syncNumbers)
document.addEventListener('paste', event => {
  if (job || awaitingFolder || modal.open || event.target === list) return
  if (list.value || !event.clipboardData) return
  const text = event.clipboardData.getData('text/plain')
  if (text) {
    event.preventDefault()
    list.value = text
    list.focus()
    edit()
  }
})
$('paste').addEventListener('click', paste)
$('clear').addEventListener('click', () => { list.value = ''; evaluate(); list.focus() })
$('missingCopy').addEventListener('click', copyMissing)
$('language').addEventListener('click', () => { zh = !zh; localized() })
$('sample').addEventListener('click', demo)
$('reset').addEventListener('click', reset)
$('save').addEventListener('click', requestSave)
$('cancel').addEventListener('click', () => job?.abort())
$('close').addEventListener('click', () => modal.close())
modal.addEventListener('close', () => { if (!modal.open) openModal('', '') })
for (const [id, step] of [['previous', -1], ['next', 1]]) {
  $(id).addEventListener('click', () => {
    page += step
    renderPage()
    $('review').scrollIntoView({block:'start'})
  })
}
function bindDirectory(input) {
  input.addEventListener('click', event => {
    if (input !== directory || job) return event.preventDefault()
    if (awaitingFolder) return rejectOverlap(event)
    folderStarted('picker')
  })
  input.addEventListener('change', () => { if (input === directory) folderChanged() })
  input.addEventListener('cancel', () => {
    if (input !== directory) return
    if (awaitingFolder === 'drop') return folderError(problem('folderCancelled'))
    awaitingFolder = null
    evaluate(false)
  })
  input.addEventListener('dragenter', () => $('drop').classList.add('over'))
  input.addEventListener('dragleave', () => $('drop').classList.remove('over'))
}
bindDirectory(directory)
document.addEventListener('dragover', event => {
  const dt = event.dataTransfer
  if (dt?.types.includes('Files') && (event.target !== directory || dt.items.length !== 1)) {
    event.preventDefault()
  }
})
document.addEventListener('drop', onDrop)
if (!supported) failure = problem('unsupported')
localized()
