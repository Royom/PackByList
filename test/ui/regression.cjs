const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')

module.exports=async function regressions(t, main, app, dir, download, checkZip, errors, traffic, openApp) {
  const testFolder=path.join(dir,'回归')
  await fs.mkdir(testFolder)
  for(const [name, content] of Object.entries({'委托书.pdf':'new form','上次.txt':'old','本次.txt':'new',' 收件人.pdf':'A','收件人.pdf':'B'})){
    await fs.writeFile(path.join(testFolder,name),content)
  }
  let page
  const get=id=>page.locator('#'+id)
  async function load(subtest) {
    page=await main.context().newPage()
    subtest.after(()=>page.close())
    page.setDefaultTimeout(5500)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',req=>{if(/^https?:/.test(req.url()))traffic.push(req.url())})
    await openApp(page,app)
    await get('sample').waitFor()
  }
  async function startScan(page, f) {
    // Simulate the gap between the native drop event and the browser's eventual
    // change/cancel. No sleeps and no dependency on disk enumeration speed.
    await page.evaluate(file=>{
      const input=document.getElementById('directory')
      window.scanning=input
      const data=new DataTransfer()
      data.items.add(new File(['fixture'],file))
      // A script-created File can report isFile=true in Firefox/WebKit.
      // Model an actual folder entry explicitly on all three engines.
      const drop=new DragEvent('drop',{dataTransfer:data,bubbles:true,cancelable:true})
      const entry={kind:'file',webkitGetAsEntry:()=>({isDirectory:true,isFile:false})}
      Object.defineProperty(drop,'dataTransfer',{value:{items:[entry]}})
      if (!input.dispatchEvent(drop)) throw new Error('Initial folder was rejected')
      if (!document.getElementById('names').disabled) throw new Error('Scan did not start')
    },f)
  }
  await t.test('a cancelled native drop cannot resume an older source',async subtest=>{
    await load(subtest)
    await get('directory').setInputFiles(testFolder)
    await get('names').fill('委托书.pdf')
    await page.waitForSelector('#save:enabled')
    await startScan(page,'stalled')
    assert.equal(await get('save').isDisabled(),true)
    await page.evaluate(()=>window.scanning.dispatchEvent(new Event('cancel')))
    assert.equal(await get('save').isDisabled(),true)
    assert.equal(await get('alert').isVisible(),true)
    assert.match(await get('alert').innerText(),/try again/i)
    assert.equal(await get('rootName').textContent(),'')
    assert.equal(await get('names').isEnabled(),true)
    await get('directory').setInputFiles(testFolder)
    await page.waitForSelector('#save:enabled')
    // A normal click followed by dismissing the picker keeps the active folder.
    await page.evaluate(()=>{
      const f=document.getElementById('directory')
      f.addEventListener('click',e=>e.preventDefault(),{once:true})
      f.click()
      f.dispatchEvent(new Event('cancel'))
    })
    assert.equal(await get('save').isEnabled(),true)
  })
  await t.test('overlapping folder drops reject stale change and cancel events even after retry',async subtest=>{
    await load(subtest)
    await get('directory').setInputFiles(testFolder)
    await get('names').fill('委托书.pdf')
    await page.waitForSelector('#save:enabled')
    await startScan(page,'first')
    const accepted=await page.evaluate(()=>{
      const input=window.scanning
      const data=new DataTransfer()
      data.items.add(new File(['fixture'],'second'))
      return input.dispatchEvent(new DragEvent('drop',{dataTransfer:data,bubbles:true,cancelable:true}))
    })
    assert.equal(accepted,false)
    assert.equal(await get('save').isDisabled(),true)
    assert.equal(await get('alert').isVisible(),true)
    assert.equal(await get('rootName').textContent(),'')
    await get('directory').setInputFiles(testFolder)
    await page.waitForSelector('#save:enabled')
    await page.evaluate(()=>{
      const stale=window.scanning
      const transfer=new DataTransfer()
      const file=new File(['stale contents'],'委托书.pdf')
      Object.defineProperty(file,'webkitRelativePath',{value:'回归/委托书.pdf'})
      transfer.items.add(file)
      stale.files=transfer.files
      stale.dispatchEvent(new Event('change',{bubbles:true}))
      stale.dispatchEvent(new Event('cancel'))
    })
    const target=path.join(dir,'overlap.zip')
    await download(page,get('save'),target)
    checkZip(target,{'委托书.pdf':'new form'})
  })
  await t.test('copy and paste of a quoted missing name cannot silently select another file',async subtest=>{
    await load(subtest)
    await get('directory').setInputFiles(testFolder)
    await get('names').fill('" 委托书.pdf"\n本次.txt')
    await page.locator('[data-kind=missing]').waitFor()
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{
      writeText:async text=>{window.missed=text}
    },configurable:true}))
    await get('missingCopy').click()
    const text=await page.evaluate(()=>window.missed)
    assert.equal(text,'" 委托书.pdf"')
    await get('names').fill(text)
    await page.waitForFunction(()=>document.querySelectorAll('#rows li').length===1)
    assert.equal(await page.locator('[data-kind=missing]').count(),1)
    assert.equal(await get('save').isDisabled(),true)
  })
  await t.test('a new column must not inherit previous same-name choices, including long pastes',async subtest=>{
    await load(subtest)
    const folder=path.join(dir,'Orders')
    for(const group of ['North','South']){
      const output=path.join(folder,group)
      await fs.mkdir(output,{recursive:true})
      await fs.writeFile(path.join(output,'contract.pdf'),group)
      await fs.writeFile(path.join(output,group+'.txt'),group)
    }
    await get('directory').setInputFiles(folder)
    await get('names').fill('North.txt\ncontract.pdf')
    for(const [from,to,long] of [['North','South',false],['South','North',true]]){
      await page.locator('.choose').first().click()
      await page.getByRole('button',{name:from+'/contract.pdf',exact:true}).click()
      await page.waitForSelector('#save:enabled')
      await get('names').focus()
      await get('names').evaluate(el=>el.setSelectionRange(el.value.length,el.value.length))
      await page.keyboard.insertText('\n'+from+'.txt')
      await page.waitForSelector('[data-kind=duplicate]')
      assert.equal(await get('save').isEnabled(),true,'a partial edit keeps the user decision')
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.insertText(to+'.txt\ncontract.pdf'+(long?('\n'+to+'.txt').repeat(170):''))
      await page.waitForFunction(group=>document.querySelector('.row .detail')?.textContent.includes(group),to)
      assert.equal(await get('save').isDisabled(),true)
      assert.equal(await page.locator('[data-kind=ambiguous]').count(),1)
    }
  })
  await t.test('a translated example points at the files already displayed', async subtest=>{
    await load(subtest)
    await get('sample').click()
    await get('language').click()
    const notice=await get('demoNotice').innerText()
    assert.ok(!notice.includes('说明.txt') || (await get('names').inputValue()).includes('说明.txt'))
  })
  await t.test('the user can replace the sample list before switching to a real folder',async subtest=>{
    await load(subtest)
    await get('sample').click()
    await get('names').fill('委托书.pdf')
    await get('directory').setInputFiles(testFolder)
    await get('demoNotice').waitFor({state:'hidden'})
    assert.equal(await get('names').inputValue(),'委托书.pdf')
    assert.equal(await get('save').isEnabled(),true)
    await get('reset').click()
    await get('sample').click()
    await get('directory').setInputFiles(testFolder)
    await get('demoNotice').waitFor({state:'hidden'})
    assert.equal(await get('names').inputValue(),'')
    assert.equal(await get('save').isEnabled(),false)
  })
  await t.test('failed folder drop cannot carry demonstration names into real data', async subtest=>{
    await load(subtest)
    await get('sample').click()
    await page.evaluate(()=>{
      const dt=new DataTransfer()
      dt.items.add(new File(['demo'],'only-file.pdf'))
      document.body.dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true}))
    })
    await get('alert').waitFor()
    assert.equal(await get('names').inputValue(),'')
    await get('directory').setInputFiles(testFolder)
    assert.equal(await get('save').isEnabled(),false)
  })
  await t.test('language switches never revive results while long input is being checked',async subtest=>{
    await load(subtest)
    await get('directory').setInputFiles(testFolder)
    await get('names').fill('上次.txt')
    await page.waitForSelector('#save:enabled')
    const stale=await page.evaluate(()=>{
      const field=document.getElementById('names')
      field.value='本次.txt\n'.repeat(720)
      field.dispatchEvent(new Event('input',{bubbles:true}))
      document.getElementById('language').click()
      return !document.getElementById('save').disabled &&
        document.getElementById('rows').textContent.includes('上次.txt')
    })
    assert.equal(stale,false)
    await page.waitForSelector('[data-kind=duplicate]')
    const target=path.join(dir,'updated.zip')
    await download(page,get('save'),target)
    checkZip(target,{'本次.txt':'new'})
  })
  await t.test('the path filter accepts Windows separators and canonical Unicode', async subtest=>{
    await load(subtest)
    const multi=path.join(dir,'Reports')
    for(const folder of ['Cafe\u0301','部门 100','A','B','C','D','E','F','G']){
      const output=path.join(multi,folder,'2026')
      await fs.mkdir(output,{recursive:true})
      await fs.writeFile(path.join(output,'memo.txt'),folder)
    }
    await get('directory').setInputFiles(multi)
    await get('names').fill('memo.txt')
    await page.locator('[data-kind=ambiguous] button').click()
    const input=page.locator('#modal input')
    await input.fill('CafÉ')
    assert.equal(await page.locator('#modal .option').count(),1)
    await input.fill('部门 100\\2026')
    assert.equal(await page.locator('#modal .option').count(),1)
    await page.locator('#modal .option').click()
    assert.equal(await get('save').isEnabled(),true)
  })
  await t.test('leading space in a real filename does not select a different document',async subtest=>{
    await load(subtest)
    await get('directory').setInputFiles(testFolder)
    await get('names').fill(' 收件人.pdf')
    await page.waitForSelector('#save:enabled')
    const target=path.join(dir,'space.zip')
    await download(page,get('save'),target)
    checkZip(target,{' 收件人.pdf':'A'})
  })
}
