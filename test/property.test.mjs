import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildIndex, match } from '../src/match.mjs'
import { makeZip } from '../src/zip.mjs'
import { inflateRawSync, crc32 } from 'node:zlib'

function random(seed) {
  let x = seed
  return n => {
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    return (x >>> 0) % n
  }
}
const canonical = s => s.normalize('NFC').toLowerCase()

// A deliberately slow oracle: enumerate every file and compare directly. It
// shares neither the index nor the lookup implementation with production code.
function fromScratch(entries, input) {
  const q = canonical(input.replaceAll('\\','/'))
  const relative = q.startsWith('./')
  const possible = relative ? [q.slice(2)] : [q]
  if (!relative && q.startsWith('store/')) possible.push(q.slice(6))
  const nameOnly = !q.includes('/')
  return entries.filter(entry => {
    const path = canonical(entry.path)
    const value = nameOnly ? path.split('/').at(-1) : path
    return possible.some(p => {
      if (p === value) return true
      return !p.split('/').at(-1).includes('.') && value.startsWith(p + '.') &&
        /^[^./]+$/u.test(value.slice(p.length + 1))
    })
  }).map(e=>e.path).sort()
}

test('20,000 seeded filename and relative-path queries agree with a linear scan', () => {
  const seed = 0x50424c
  const rand = random(seed)
  const pick = values => values[rand(values.length)]
  const stems = ['01','1','0001','盒 42','a+b','résumé','Re\u0301sume\u0301','🛫','Report','v2.1','x,y','__proto__','constructor']
  const extensions = ['','.PDF','.doc','.docx','.JPEG','.tar.gz','.tif','.txt']
  const dirs = ['','甲/','乙/','项目 A/','Store/','包装/v2.0/','N/D/','A/','B/']
  for (let round=0;round<200;round++){
    const paths=new Set()
    for(let j=0;j<55;j++) paths.add(pick(dirs)+pick(stems)+pick(extensions))
    const entries=[...paths].map(path=>({path}))
    const index=buildIndex('Store',entries)
    for(let j=0;j<100;j++) {
      const path=pick(entries).path
      const leaf=path.split('/').at(-1)
      let input=pick([leaf,path,'./'+path,'Store/'+path,
        leaf.split('.')[0],leaf+'.bak',leaf.slice(0,2)+'x',pick(stems)])
      if(rand(2))input=input.toUpperCase()
      if(rand(2))input=input.replaceAll('/','\\')
      if(rand(2))input=input.normalize('NFD')
      const expected=fromScratch(entries,input)
      const out=match(index,input)
      const [row]=out.rows
      const found=row.options?.map(e=>e.path).sort() ?? out.files.map(e=>e.path)
      assert.deepEqual(found, expected, 'seed='+seed+' round='+round+' input='+input)
      assert.equal(out.ready,expected.length===1)
      assert.equal(out.files.length,expected.length===1 ? 1 : 0)
      if(expected.length>1) {
        const choice=pick(expected)
        const selected=match(index,input,new Map([[row.key,choice]]))
        assert.deepEqual(selected.files.map(f=>f.path),[choice])
      }
    }
  }
})

test('100 seeded archives preserve bytes, checksums and paths in their local file records', async () => {
  const rand=random(0x5a4950)
  for(let round=0;round<100;round++){
    const files=Array.from({length:1+rand(20)},(_,idx)=>{
      const data=Uint8Array.from({length:rand(2048)},()=>rand(256))
      const name='样本 '+round+'-'+idx+'-🚀.bin'
      return {path:'集合 '+rand(8)+'/'+name,file:new File([data],name),data}
    })
    const zip=Buffer.from(await (await makeZip(files)).arrayBuffer())
    let off=0
    for(const entry of files) {
      assert.equal(zip.readUInt32LE(off),0x04034b50)
      const method=zip.readUInt16LE(off+8)
      const size=zip.readUInt32LE(off+18)
      const namesize=zip.readUInt16LE(off+26)
      const start=off+30+namesize+zip.readUInt16LE(off+28)
      assert.equal(zip.toString('utf8',off+30,off+30+namesize),entry.path)
      const content=zip.subarray(start,start+size)
      const raw=method===8 ? inflateRawSync(content) : content
      assert.equal(zip.readUInt32LE(off+14),crc32(entry.data))
      assert.deepEqual(raw,Buffer.from(entry.data))
      off=start+size
    }
    assert.equal(zip.readUInt32LE(off),0x02014b50)
    assert.equal(zip.readUInt16LE(zip.length-12),files.length)
  }
})
test('mixed repeated, missing and ambiguous names always account for every line',()=>{
  const rand=random(59461)
  const entries=['a.csv','b.bin','c/raw.bin','c/2','d/2','d/book.xlsx','n/ok'].map(path=>({path}))
  const queries=['a','b.bin','c/raw','raw.bin','d/2','2','n/ok','etc','x','./d/book','A.CSV','../no']
  const index=buildIndex('Desk',entries)
  for(let round=0;round<500;round++){
    const batch=Array.from({length:1+rand(115)},()=>queries[rand(queries.length)])
    const result=match(index,batch.join('\n'))
    assert.equal(Object.values(result.counts).reduce((a,b)=>a+b),batch.length)
    assert.equal(result.files.length,result.counts.matched)
    assert.equal(new Set(result.files).size,result.files.length)
    assert.equal(result.partial,!!result.counts.missing)
    assert.equal(result.ready,!!result.files.length&&!result.counts.ambiguous&&!result.counts.invalid)
    for(const row of result.rows.filter(r=>r.kind==='matched')) {
      assert.deepEqual(fromScratch(entries,row.input),[row.file.path])
    }
  }
})
