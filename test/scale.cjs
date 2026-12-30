// Optional, real filesystem smoke test. All data lives in a new temporary folder.
const fs=require('node:fs/promises')
const os=require('node:os')
const path=require('node:path')
const {pathToFileURL}=require('node:url')
const {execFileSync}=require('node:child_process')
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const now=()=>Math.round(performance.now())

async function run(){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'PackByList scale '))
  let browser
  try{
    const folder=path.join(dir,'资料库')
    const names=[], expected={}
    for(let group=0;group<280;group++){
      const part='项目 '+Math.floor(group/10)+'/版本 '+group%10
      await fs.mkdir(path.join(folder,part),{recursive:true})
      await Promise.all(Array.from({length:100},(_,i)=>{
        const j=group*100+i
        const name='docu'+(j+1)+'.doc'
        const relative=part+'/'+name
        const data='Fixture '+j+' · 样本 '+(j*j)
        if(j%140===0){
          names.push(name)
          expected[relative]=data
        }
        return fs.writeFile(path.join(folder,relative),data)
      }))
    }
    browser=await chromium.launch({channel:process.env.CHANNEL||undefined})
    const page=await browser.newPage({offline:true,locale:'en-US',acceptDownloads:true})
    page.setDefaultTimeout(90000)
    await page.goto(pathToFileURL(path.resolve('PackByList.html')).href)
    const start=now()
    await page.locator('#names').fill(names.join('\n'))
    await page.locator('#directory').setInputFiles(folder)
    await page.waitForSelector('#save:enabled')
    assert.equal(await page.locator('#stateTitle').textContent(),'200 files selected')
    const selected=now()
    const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#save').click()])
    const file=path.join(dir,'result.zip')
    await download.saveAs(file)
    const saved=now()
    const verify=[
      'import json,sys,zipfile',
      'e=json.loads(sys.stdin.buffer.read())',
      'with zipfile.ZipFile(sys.argv[1]) as z:',
      '    assert z.testzip() is None and len(z.infolist())==200',
      '    assert {p.filename:z.read(p).decode() for p in z.infolist()}==e'
    ].join('\n')
    execFileSync(process.env.PYTHON||'python',['-c',verify,file],{input:JSON.stringify(expected)})
    const query=Array.from({length:30000},(_,i)=>'docu'+(i+1)+'.doc').join('\n')
    const second=now()
    await page.locator('#names').fill(query)
    await page.waitForFunction(()=>document.getElementById('stateTitle').textContent==='28,000 files selected' &&
      !document.getElementById('save').disabled)
    assert.match(await page.locator('#stateDetail').textContent(),/Not found 2,000/)
    console.log(JSON.stringify({browser:browser.version(),verifiedFiles:200,
      firstMatchMs:selected-start,downloadMs:saved-selected,check30000LinesMs:now()-second}))
  }finally{
    await browser?.close()
    await fs.rm(dir,{recursive:true,force:true})
  }
}
run().catch(error=>{console.error(error);process.exitCode=1})
