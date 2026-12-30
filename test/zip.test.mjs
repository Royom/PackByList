import { test } from 'node:test'
import assert from 'node:assert/strict'
import { crc32 } from 'node:zlib'
import { makeZip, inspectZip } from '../src/zip.mjs'
import { LIMITS } from '../src/match.mjs'

const entry = (path, data = '', modified = new Date(2001,0,2,13,14,56).getTime()) =>
  ({path, file: new File([data], path.split('/').at(-1), {lastModified: modified})})
const fake = (path, size, stream) => ({path, file: {size, stream}})

// An independent reader for the narrow STORE profile, using Node's CRC implementation.
export async function readArchive(blob) {
  const raw = Buffer.from(await blob.arrayBuffer())
  const u16 = at => raw.readUInt16LE(at)
  const u32 = at => raw.readUInt32LE(at)
  const eocd = raw.length - 22
  assert.ok(eocd >= 0)
  assert.equal(u32(eocd),0x06054b50)
  assert.equal(u16(eocd+4),0)
  assert.equal(u16(eocd+6),0)
  assert.equal(u16(eocd+8),u16(eocd+10))
  assert.equal(u16(eocd+20),0)
  let cursor = u32(eocd+16)
  const end = cursor + u32(eocd+12)
  assert.equal(end, eocd)
  let local = 0
  const list = []
  for(let i=0; i<u16(eocd+8); i++){
    assert.equal(u32(cursor),0x02014b50)
    assert.equal(u32(cursor+42),local)
    assert.equal(u32(local),0x04034b50)
    assert.equal(u16(local+6),0x800)
    assert.equal(u16(local+8),0)
    const size=u32(local+22)
    assert.equal(size,u32(local+18))
    assert.equal(size,u32(cursor+24))
    assert.equal(size,u32(cursor+20))
    const name=raw.toString('utf8',local+30,local+30+u16(local+26))
    assert.equal(name,raw.toString('utf8',cursor+46,cursor+46+u16(cursor+28)))
    const start=local+30+u16(local+26)+u16(local+28)
    const data=raw.subarray(start,start+size)
    assert.equal(crc32(data),u32(local+14))
    assert.equal(crc32(data),u32(cursor+16))
    assert.equal(u16(local+10),u16(cursor+12))
    assert.equal(u16(local+12),u16(cursor+14))
    list.push({path:name,data,time:u16(local+10),date:u16(local+12)})
    local=start+size
    cursor+=46+u16(cursor+28)+u16(cursor+30)+u16(cursor+32)
  }
  assert.equal(local,u32(eocd+16))
  assert.equal(cursor,eocd)
  return list
}

test('write exact entries only, with UTF-8 paths, original bytes and a DOS timestamp', async () => {
  const entries = [entry('A/🫖 空 白.txt','第一行\r\n第二行'),entry('B/🫖 空 白.txt'),entry('b.bin',new Uint8Array([0,0xff,0x80,10]))]
  const blob = await makeZip(entries)
  assert.equal(blob.type,'application/zip')
  assert.equal(blob.size,inspectZip(entries).bytes)
  const list = await readArchive(blob)
  assert.deepEqual(list.map(e=>e.path),entries.map(e=>e.path))
  for(const [i,e] of entries.entries()){
    assert.deepEqual(list[i].data,Buffer.from(await e.file.arrayBuffer()))
    assert.equal(list[i].time,(13<<11)|(14<<5)|28)
    assert.equal(list[i].date,(21<<9)|(1<<5)|2)
  }
})
test('bound timestamps at both ends of the DOS date range', async () => {
  const list=await readArchive(await makeZip([entry('a', '', 0),entry('b','',Date.UTC(2140,2,1))]))
  assert.equal(list[0].date,33)
  assert.equal(list[1].date,(127<<9)|(12<<5)|31)
})
test('no confusing or unsafe Windows and archive paths', () => {
  const bad=['','/a','../b','a/../b','a/.','a//b','a:b.txt','C:/x','a\\b','a/CON','a/com1.jpg','A/lPt².txt','aux .txt','nul','a/clock$/b','abc.','foo /x','x\u202Eexe','xyz?','a\0','\uD800','x'.repeat(65536)]
  for(const path of bad) assert.throws(()=>inspectZip([entry(path)]),{code:'unsafePath'},JSON.stringify(path))
})
test('file, directory, case and Unicode conflicts stop export in either order', () => {
  const collisions=[['a','A'],['x/É','X/e\u0301'],['file','FILE/k.png'],['a/x/b.txt','A/x'],['a','a'],['A/v','a/u']]
  for(const pair of collisions)for(const paths of [pair,pair.toReversed()]){
    assert.throws(()=>inspectZip(paths.map(p=>entry(p))),{code:'collision'},JSON.stringify(paths))
  }
})
test('check total size with header overhead, bad sizes and count before reading', async () => {
  assert.throws(()=>inspectZip([]),{code:'emptyZip'})
  for(const n of [-1,1.5,NaN])assert.throws(()=>inspectZip([fake('x',n)]),{code:'badSize'})
  assert.throws(()=>inspectZip(new Array(65535)),{code:'tooManyEntries'})
  const overhead=inspectZip([fake('x',0)]).bytes
  assert.equal(inspectZip([fake('x',LIMITS.bytes-overhead)]).bytes,LIMITS.bytes)
  await assert.rejects(makeZip([fake('x',LIMITS.bytes-overhead+1)]),{code:'tooLarge'})
})
test('multi-chunk reads are sealed so a change to the source cannot corrupt the output', async () => {
  const input=Uint8Array.of(1,2,3)
  let calls=0
  const file=fake('原件',6,()=>new ReadableStream({pull(controller){
    if(calls++===0)controller.enqueue(input)
    else { controller.enqueue(Uint8Array.of(4,5,6));controller.close() }
  }}))
  const zip=await makeZip([file]);input.fill(0)
  assert.deepEqual((await readArchive(zip))[0].data,Buffer.from([1,2,3,4,5,6]))
})
test('failed, missing, oversized and short reads fail the entire job with the path', async () => {
  const bad=[
    ()=>{throw new DOMException('not readable','NotAllowedError')},
    ()=>new ReadableStream({start(c){c.error(new Error('file is missing'))}}),
    ()=>new Blob(['a']).stream(),
    ()=>new Blob(['abc']).stream()
  ]
  for(const fn of bad){
    await assert.rejects(makeZip([entry('ok','1'),fake('坏/变动',2,fn)]),{code:'readFailed',detail:'坏/变动'})
  }
})
test('cancel before and in the middle of a pack', async () => {
  const c=new AbortController();c.abort()
  await assert.rejects(makeZip([entry('one','a')],{signal:c.signal}),{name:'AbortError'})
  const c2=new AbortController()
  await assert.rejects(makeZip([entry('one','a'),entry('two','b')],{
    signal:c2.signal,onProgress:()=>c2.abort()
  }),{name:'AbortError'})
})

test('small files with a snapshot reader finish even when streaming is unavailable', async () => {
  const file={size:3, arrayBuffer:async()=>Uint8Array.from([1,2,3]).buffer}
  const bytes=await makeZip([{path:'test.txt', file}])
  assert.deepEqual((await readArchive(bytes))[0].data,Buffer.from([1,2,3]))
  for(const size of [1,4]){
    await assert.rejects(makeZip([{path:'x.txt',file:{...file,size}}]),{code:'readFailed',detail:'x.txt'})
  }
})
test('aborting a pending read cannot leave a valid download', async () => {
  const control=new AbortController()
  const file=fake('busy',3,()=>new ReadableStream({pull(){control.abort()}}))
  await assert.rejects(makeZip([file],{signal:control.signal}),{name:'AbortError'})
})

test('a batch of small files can read concurrently with a strict bound and stable order', async () => {
  let pending=0, peak=0
  const entries=Array.from({length:30},(_,i)=>({
    path:i+'.bin',
    file:{size:2,async arrayBuffer(){
      pending++
      peak=Math.max(peak,pending)
      await new Promise(resolve=>setTimeout(resolve,(i%3)+1))
      pending--
      return Uint8Array.of(i,0).buffer
    }}
  }))
  const list=await readArchive(await makeZip(entries))
  assert.ok(peak>1 && peak<=8,'parallel readers: '+peak)
  assert.deepEqual(list.map(item=>item.data[0]),entries.map((_,i)=>i))
  assert.deepEqual(list.map(item=>item.path),entries.map(item=>item.path))
})

test('size inspection can yield between batches and still catches conflicts across batches', async () => {
  const { inspectBatch } = await import('../src/zip.mjs')
  const inputs = [entry('甲/0001.zip','x'),entry('甲/0002.zip','y'),entry('乙/0003.zip','z')]
  const advance=inspectBatch(inputs)
  assert.equal(advance(2),null)
  assert.deepEqual(advance(2),inspectZip(inputs))
  const other=inspectBatch([entry('parent'),entry('Parent/sub.txt')])
  assert.equal(other(1),null)
  assert.throws(()=>other(1),{code:'collision'})
})
test('thousands of tiny files and an incompressible large stream share an exact archive',async()=>{
  const entries=Array.from({length:2049},(_,i)=>entry('小文件/原件 '+i+'.txt',String(i)))
  const big=Uint8Array.from({length:2*1024*1024+1},(_,i)=>(i*91+13)&255)
  entries.splice(1001,0,entry('中间/large.bin',big))
  const list=await readArchive(await makeZip(entries))
  assert.equal(list.length,2050)
  let pos=0
  for(const item of list){
    if(item.path.endsWith('large.bin'))assert.deepEqual(item.data,Buffer.from(big))
    else assert.equal(item.data.toString(),String(pos++))
  }
})

test('cancelling an unresolved small read settles before any late bytes arrive',async()=>{
  const ctrl=new AbortController()
  let release
  const waiting=new Promise(resolve=>{release=resolve})
  const entries=[{path:'slow.txt',file:{size:1,arrayBuffer:()=>waiting}}]
  const task=makeZip(entries,{signal:ctrl.signal})
  ctrl.abort()
  try {
    const result=await Promise.race([
      task.then(()=> 'saved',err=>err.name),
      new Promise(r=>setTimeout(()=>r('blocked'),150))
    ])
    assert.equal(result,'AbortError')
  } finally {
    release(Uint8Array.of(2).buffer)
    await assert.rejects(task,{name:'AbortError'})
  }
})
