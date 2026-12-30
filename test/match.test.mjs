import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildIndex, match, LIMITS } from '../src/match.mjs'

const index = (paths, root = 'Box') => buildIndex(root, paths.map(path => ({path})))
const plan = (paths, text, choices) => match(index(paths), text, choices)
const kinds = result => result.rows.map(r => r.kind)
const names = result => result.files.map(f => f.path)

test('a pasted Excel column keeps zeros, spaces, punctuation, case on disk and order', () => {
  const result = plan(['北/0012.PDF', '11.txt', '南/🧋, A #1.文档', 'a+b.txt'],
    '\ufeff0012\r\n\r\n"🧋, A #1.文档"\r\n A+b.txt \n')
  assert.deepEqual(names(result), ['北/0012.PDF', '南/🧋, A #1.文档', 'a+b.txt'])
  assert.deepEqual(result.rows.map(r => r.line), [1, 3, 4])
  assert.equal(result.ready, true)
  assert.equal(result.rows[0].byStem, true)
})
test('normalize Unicode for lookup but keep the actual spelling, including NFD', () => {
  const result = plan(['目录/e\u0301.TXT', '🧑‍💻.md'], 'É.txt\n🧑‍💻')
  assert.deepEqual(names(result), ['目录/e\u0301.TXT', '🧑‍💻.md'])
})
test('complete names never match similar extensions or substrings', () => {
  const result = plan(['item.html', 'notes.txt.bak', 'xy.txt', 'item.htm.exe', '001.txt'],
    'item.htm\nnotes.txt\nx\n1\n*.txt')
  assert.deepEqual(kinds(result), ['missing','missing','missing','missing','invalid'])
  assert.equal(result.ready, false)
})
test('protect a complete extension, exact hidden names and multi-dot stems', () => {
  const result = plan(['report.pdf','report.pdf.exe','report.txt','.env','.env.local','v1.5.zip'],
    'report.pdf\n.env\nv1.5\nv1')
  assert.deepEqual(kinds(result), ['matched','matched','missing','missing'])
  assert.deepEqual(names(result), ['report.pdf','.env'])
})
test('disambiguate bare stems even when an extensionless file also exists', () => {
  const result = plan(['1','exports/1.jpg','exports/1.raw'], '1')
  assert.deepEqual(kinds(result), ['ambiguous'])
  assert.equal(result.rows[0].options.length, 3)
  assert.equal(result.ready, false)
})
test('an explicit subpath never falls back to a filename elsewhere', () => {
  const result = plan(['some/list.txt','else/readme.md'], 'wrong/list.txt\nsome\\list\nBox/else/readme.md')
  assert.deepEqual(kinds(result), ['missing','matched','matched'])
  assert.equal(result.partial, true)
  assert.equal(result.ready, true)
})
test('when root and nested folders share a name both interpretations require review', () => {
  const result = plan(['a.txt','Box/a.txt','archive/a.txt'], 'Box/a.txt\n./a.txt\n./Box/a.txt')
  assert.equal(result.rows[0].options.length, 2)
  assert.deepEqual(kinds(result), ['ambiguous','matched','matched'])
  assert.deepEqual(names(result), ['a.txt','Box/a.txt'])
  assert.equal(result.ready, false)
})
test('an exact path resolves duplicate names in separate folders without renaming', () => {
  const result = plan(['A/0004.pdf','B/0004.pdf'], 'A/0004.pdf\nB/0004.pdf')
  assert.deepEqual(names(result), ['A/0004.pdf','B/0004.pdf'])
  assert.equal(result.ready, true)
})
test('duplicate requests and aliases do not add extra entries to an archive', () => {
  const result = plan(['north/file.pdf'], 'file\nFILE \n"FILE.PDF"\nnorth/file.pdf')
  assert.deepEqual(names(result), ['north/file.pdf'])
  assert.deepEqual(kinds(result), ['matched','duplicate','duplicate','duplicate'])
  assert.equal(result.counts.duplicate,3)
  assert.equal(result.partial,false)
})
test('choices cannot select a file from a different query or an older scan', () => {
  const entries = ['A/file.doc','B/file.doc','safe.pdf']
  const text = 'file.doc\nsafe.pdf'
  const before = plan(entries, text)
  const key = before.rows[0].key
  const invalid = plan(entries, text, new Map([[key,'safe.pdf']]))
  assert.deepEqual(kinds(invalid), ['ambiguous','matched'])
  const picked = plan(entries, text, new Map([[key,'B/file.doc']]))
  assert.deepEqual(names(picked), ['B/file.doc','safe.pdf'])
  assert.equal(picked.rows[0].options.length, 2)
  assert.equal(picked.ready, true)
  const skipped = plan(entries,text,new Map([[key,'']]))
  assert.deepEqual(kinds(skipped), ['skipped','matched'])
  assert.equal(skipped.partial,true)
  assert.equal(skipped.ready,true)
})
test('empty, blank and wholly missing input cannot make an empty ZIP', () => {
  for(const text of ['', ' \n \r\n', 'nope.zip']) assert.equal(plan([], text).ready,false)
  assert.deepEqual(plan(['a.txt'],'\n \t\n').rows, [])
  assert.equal(plan(['a.txt'], 'a.txt\nb.txt').counts.missing, 1)
})
test('reject lists with multiple columns, controls, drive or absolute paths and parent traversal', () => {
  const inputs=['a\tb', 'C:\\a', '/a', '\\\\pc\\share\\a', '../a', 'x/../../a', 'a\u0000', 'a\u200b', 'f\u202eexe', 'x//a', 'a/', 'file:///a', '"a', '""']
  for(const bad of inputs){
    const result=plan(['a','ok.txt'], 'ok.txt\n'+bad)
    assert.equal(result.rows[1].kind,'invalid',JSON.stringify(bad))
    assert.equal(result.ready,false)
  }
})
test('guard input limits before doing large allocations', () => {
  assert.throws(()=>plan(['x'], 'x\n'.repeat(LIMITS.rows+1)),{code:'tooManyRows'})
  assert.throws(()=>plan(['x'], 'x'.repeat(LIMITS.text+1)),{code:'tooMuchText'})
  assert.throws(()=>index(Array(LIMITS.files+1).fill('x')),{code:'tooManyFiles'})
})
test('block duplicate source paths, never silently overwrite them in the index', () => {
  assert.throws(()=>index(['x/a','x/a']),{code:'duplicatePath'})
})
test('case or composition variants are never resolved by directory order', () => {
  for(const entries of [['a.txt','A.TXT'],['K/é.txt','K/e\u0301.txt']]){
    const result = plan(entries, entries[0])
    assert.equal(result.ready,false)
    assert.equal(result.rows[0].options.length,2)
  }
})

test('literal padding wins when trimming would silently select another file', () => {
  const paths = [' 收件人.pdf','收件人.pdf','\u3000收件人.pdf','收件人.pdf\u00a0','子/ 票据.pdf','子/票据.pdf']
  for(const path of paths) {
    assert.deepEqual(names(plan(paths,path)),[path],JSON.stringify(path))
    assert.deepEqual(names(plan(paths,'"'+path+'"')),[path])
  }
  assert.deepEqual(names(plan(['北/foo.pdf','北/ foo.pdf'],' foo')),['北/ foo.pdf'])
  assert.deepEqual(names(plan(['A.pdf'], ' A.pdf ')),['A.pdf'])
  assert.deepEqual(names(plan(['A.pdf'],'\u3000A.pdf')),[])
  assert.deepEqual(names(plan(['A.pdf'],'A.pdf\u00a0')),[])
})

test('Greek final sigma does not cause an automatic choice of the wrong stem', () => {
  const files = ['原稿/ΟΣ.PDF', '修订/ος.pdf']
  for (const query of ['ΟΣ','οσ','ος','ΟΣ.pdf']) {
    const result=plan(files, query)
    assert.equal(result.ready, false,query)
    assert.equal(result.rows[0].options.length,2,query)
  }
  assert.deepEqual(names(plan(['ΔΑΣ.jpg'],'ΔΑΣ')),['ΔΑΣ.jpg'])
})
