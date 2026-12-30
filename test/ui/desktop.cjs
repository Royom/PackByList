// Chromium can dispatch a real browser directory drop to a local page via CDP.
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')

module.exports=async function desktop(t,page,dir,download,checkZip) {
  const get=id=>page.locator('#'+id)
  const session=await page.context().newCDPSession(page)
  const a=path.join(dir,'Drop A'), b=path.join(dir,'Drop B'), empty=path.join(dir,'Empty')
  for(const folder of [a,b,empty]) await fs.mkdir(folder)
  for(const folder of [a,b]){
    await fs.mkdir(path.join(folder,'资料'))
    await fs.writeFile(path.join(folder,'资料','报告.pdf'),'PDF fixture A')
    await fs.writeFile(path.join(folder,'报告.pdf'),'PDF fixture B')
    for(let i=0;i<215;i++){
      await fs.writeFile(path.join(folder,i+'.bin'),i!==0?'test '+i:'')
    }
  }
  async function drop(files){
    await get('directory').scrollIntoViewIfNeeded()
    const box=await get('directory').boundingBox()
    const x=box.x+box.width/2, y=box.y+box.height/2
    const data={items:[],files,dragOperationsMask:1}
    for(const type of ['dragEnter','dragOver','drop']) {
      await session.send('Input.dispatchDragEvent',{type,x,y,data})
    }
  }
  async function start() {
    await page.setViewportSize({width:1280,height:790})
    if(await get('reset').isVisible()) await get('reset').click()
  }
  await t.test('native folder drop reads beyond 100 files, resets selections and rejects multiple folders',async()=>{
    await start()
    await get('names').fill('报告.pdf\n0.bin\n214.bin')
    await drop([a])
    await page.locator('.choose').click()
    await page.getByRole('button',{name:'资料/报告.pdf',exact:true}).click()
    assert.equal(await get('save').isEnabled(),true)
    const zip=path.join(dir,'drag.zip')
    await download(page,get('save'),zip)
    checkZip(zip,{'资料/报告.pdf':'PDF fixture A','0.bin':'','214.bin':'test 214'})
    await drop([b])
    await page.waitForFunction(()=>document.getElementById('rootName').textContent==='Drop B')
    assert.equal(await get('save').isDisabled(),true)
    await page.locator('.choose').click()
    await page.locator('.option').first().click()
    await drop([a,b])
    await get('alert').waitFor()
    assert.equal(await get('save').isDisabled(),true)
    await drop([empty])
    await page.waitForFunction(()=>document.getElementById('alert').textContent.includes('没有读到文件'))
    assert.equal(await get('names').isDisabled(),false)
    await drop([a])
    await page.locator('.choose').waitFor()
    assert.equal(await get('alert').textContent(),'')
    await get('reset').click()
    for(const id of ['modalInfo','modalBody','modalButtons','alert','rows','rootName']) {
      assert.equal((await get(id).textContent()).trim(),'')
    }
  })
  await t.test('the ZIP size of an empty file is labelled and the download notice explains repeated names',async()=>{
    await start()
    await get('directory').setInputFiles(a)
    await get('names').fill('0.bin')
    await page.waitForSelector('#save:enabled')
    assert.equal(await get('stateDetail').innerText(),'ZIP 108 B')
    const first=path.join(dir,'first-download.zip')
    const next=path.join(dir,'second-download.zip')
    const name=await download(page,get('save'),first)
    assert.match(await get('stateDetail').innerText(),/同名/)
    await get('names').fill('1.bin')
    await page.waitForFunction(()=>document.querySelector('#rows .detail')?.textContent==='1.bin')
    assert.equal(await download(page,get('save'),next),name)
    assert.match(await get('stateDetail').innerText(),/同名/)
    checkZip(first,{'0.bin':''})
    checkZip(next,{'1.bin':'test 1'})
  })
  await t.test('late clipboard results cannot repopulate a reset form; missing list is separate',async()=>{
    await start()
    await page.evaluate(()=>{
      const clip={
        readText:()=>new Promise(r=>{window.finishRead=r}),
        writeText:async text=>{window.copiedText=text}
      }
      Object.defineProperty(navigator,'clipboard',{value:clip,configurable:true})
    })
    await get('directory').setInputFiles(a)
    await get('paste').click()
    await get('reset').click()
    await page.evaluate(()=>window.finishRead('previous.txt'))
    assert.equal(await get('names').inputValue(),'')
    await page.evaluate(()=>{
      const data=new DataTransfer()
      data.setData('text/plain','1.bin\nMissing.pdf\n目录/02.txt')
      document.body.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true}))
    })
    await get('directory').setInputFiles(a)
    await get('missingCopy').click()
    assert.equal(await page.evaluate(()=>window.copiedText),'Missing.pdf\n目录/02.txt')
    await page.evaluate(()=>{navigator.clipboard.writeText=()=>Promise.reject(new Error('denied'))})
    await get('missingCopy').click()
    assert.equal(await page.locator('#modal textarea').inputValue(),'Missing.pdf\n目录/02.txt')
    await page.keyboard.press('Escape')
    await page.evaluate(()=>{delete navigator.clipboard})
  })
  await t.test('a late copy callback cannot replace a download confirmation',async()=>{
    await start()
    await page.evaluate(()=>{
      const clip={writeText:()=>new Promise(r=>{window.doneCopy=r})}
      Object.defineProperty(navigator,'clipboard',{value:clip,configurable:true})
    })
    await get('directory').setInputFiles(a)
    await get('names').fill('1.bin\nabsent.txt')
    await get('missingCopy').click()
    await get('save').click()
    const output=path.join(dir,'delayed.zip')
    await download(page,page.locator('#modalButtons .primary'),output)
    const status=await get('stateTitle').textContent()
    assert.match(status,/PackByList-1-partial/)
    await page.evaluate(()=>{window.doneCopy();delete navigator.clipboard})
    assert.equal(await get('stateTitle').textContent(),status)
    checkZip(output,{'1.bin':'test 1'})
  })
  await t.test('pasting several lines with a long last path keeps the beginning visible', async ()=>{
    await start()
    await get('names').focus()
    await page.keyboard.insertText('short.txt\nA\n'+'x'.repeat(180)+'.txt')
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))))
    assert.equal(await get('names').evaluate(el=>el.scrollLeft),0)
  })
  await t.test('a burst of edit events does not rebuild the preview for each line',async()=>{
    await start()
    await get('directory').setInputFiles(a)
    await page.evaluate(()=>{
      window.updates=0
      window.insertions=0
      document.getElementById('names').addEventListener('input',()=>window.insertions++)
      const count=new MutationObserver(()=>window.updates++)
      count.observe(document.getElementById('stateTitle'),{childList:true})
    })
    await get('names').fill(Array.from({length:2100},(_,i)=>i+'.bin').join('\n'))
    await page.waitForFunction(()=>document.querySelectorAll('#rows li').length===50)
    const reports=await page.evaluate(()=>window.updates)
    assert.ok(reports<10,'status updates from one paste: '+reports)
    const events=await page.evaluate(()=>window.insertions)
    assert.ok(events<10,'native insertions from one paste: '+events)
    assert.equal(await page.locator('[data-kind-filter=missing]').innerText(),'未找到 1,885')
  })
  await t.test('replacing a large pasted selection keeps the surrounding text and CRLF boundaries',async()=>{
    await start()
    await get('names').fill('before\nreplace\nafter')
    const src=Array.from({length:300},(_,i)=>'file'+i+'.txt').join('\r\n')
    const actual=await get('names').evaluate((el,src)=>{
      el.setSelectionRange(7,14)
      const data=new DataTransfer()
      data.setData('text/plain',src)
      el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
      return el.value
    },src)
    assert.equal(actual,'before\n'+src.replaceAll('\r\n','\n')+'\nafter')
  })
  await t.test('a slow size check yields to a new list without restoring stale results',async()=>{
    await start()
    await get('directory').setInputFiles(b)
    await page.evaluate(()=>{
      const size=Object.getOwnPropertyDescriptor(Blob.prototype,'size').get
      Object.defineProperty(File.prototype,'size',{configurable:true,get(){
        const until=performance.now()+0.5
        while(performance.now()<until) { /* simulated file metadata latency */ }
        return size.call(this)
      }})
      const state=document.getElementById('stateDetail')
      const step=new MutationObserver(()=>{
        if(!state.textContent.includes('128 / 215')) return
        step.disconnect()
        window.changedDuringCheck=true
        const field=document.getElementById('names')
        field.value='214.bin'
        field.dispatchEvent(new Event('input',{bubbles:true}))
      })
      step.observe(state,{childList:true})
    })
    try {
      await get('names').fill(Array.from({length:215},(_,i)=>i+'.bin').join('\n'))
      await page.waitForFunction(()=>window.changedDuringCheck && !document.getElementById('save').disabled)
      assert.equal(await get('names').inputValue(),'214.bin')
      const output=path.join(dir,'replaced.zip')
      await download(page,get('save'),output)
      checkZip(output,{'214.bin':'test 214'})
    }finally{await page.evaluate(()=>{delete File.prototype.size})}
  })
  await t.test('cancelling a stuck small read re-enables the UI and ignores delayed bytes',async()=>{
    await start()
    await get('directory').setInputFiles(b)
    await get('names').fill('1.bin')
    await page.evaluate(()=>{
      const original=File.prototype.arrayBuffer
      File.prototype.arrayBuffer=function(){
        return new Promise(resolve=>{
          window.resumeFile=()=>{delete File.prototype.arrayBuffer;resolve(original.call(this))}
        })
      }
    })
    let downloads=0
    const count=()=>{downloads++}
    page.on('download',count)
    try{
      await get('save').click()
      await page.waitForFunction(()=>!!window.resumeFile)
      await get('cancel').click()
      await get('cancel').waitFor({state:'hidden',timeout:1000})
      assert.equal(await get('names').isEnabled(),true)
      await page.evaluate(()=>window.resumeFile())
      await page.waitForFunction(()=>document.querySelector('#stateTitle').textContent.includes('取消'))
      await get('names').fill('214.bin')
      await page.waitForSelector('#save:enabled')
      assert.equal(downloads,0)
    }finally{
      page.off('download',count)
      await page.evaluate(()=>{delete File.prototype.arrayBuffer})
    }
  })
  await t.test('an unavailable source aborts the entire archive, with a useful path and no stale alert',async()=>{
    await start()
    await get('names').fill('1.bin\n2.bin')
    await get('directory').setInputFiles(a)
    await page.waitForSelector('#save:enabled')
    let downloads=0
    const count=()=>{downloads++}
    page.on('download',count)
    try{
      await fs.unlink(path.join(a,'2.bin'))
      await get('save').click()
      await get('alert').waitFor()
      assert.ok((await get('alert').textContent()).includes('2.bin'))
      assert.equal(await get('save').isDisabled(),true)
      await get('reset').click()
      assert.equal(await get('alert').textContent(),'')
      assert.equal(downloads,0)
    }finally{page.off('download',count)}
  })
}
