// Run from the repository root. BROWSERS accepts chromium, chrome, msedge, firefox, webkit.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const {pathToFileURL} = require('node:url')
const {execFileSync} = require('node:child_process')
const playwright = require('playwright')

const browsers=(process.env.BROWSERS || 'chromium').split(',')
const app=path.resolve('PackByList.html')
async function launch(name) {
  return ['chrome','msedge'].includes(name) ?
    playwright.chromium.launch({channel:name}) : playwright[name].launch()
}

async function openApp(page, url) {
  await page.goto(url)
  // Wait for two frames so the page is actually visible. On Windows WebKit,
  // the load event can precede the first painted frame by several seconds.
  await page.waitForFunction(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() =>
      resolve(document.getElementById('sample').getBoundingClientRect().width > 0)))))
}
async function download(page, button, destination) {
  const [file] = await Promise.all([page.waitForEvent('download'),button.click()])
  await file.saveAs(destination)
  return file.suggestedFilename()
}
function checkZip(filename, expected) {
  const script=[
    'import json, sys, zipfile',
    'expected=json.loads(sys.stdin.buffer.read().decode())',
    'with zipfile.ZipFile(sys.argv[1]) as z:',
    '    assert z.testzip() is None',
    '    assert sorted(z.namelist()) == sorted(expected), z.namelist()',
    '    for n, text in expected.items():',
    '        assert z.read(n) == text.encode(), n'
  ].join('\n')
  execFileSync(process.env.PYTHON || 'python', ['-c',script,filename], {input: JSON.stringify(expected)})
}
for(const name of browsers) test(name+' · local file from a fresh folder', {timeout:120000},async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'PackByList 空格 '))
  t.after(()=>fs.rm(dir,{recursive:true,force:true}))
  const source=path.join(dir,'材料 01')
  const items={'北/0004.pdf':'N','南/0004.pdf':'S','北/甲 001.PDF':'only',
    '南/Delivery.HTM':'hit','其他/Delivery.HTML':'no','其他/蓝图.tif':'tif'}
  for(const [rel,content] of Object.entries(items)){
    const p=path.join(source,rel)
    await fs.mkdir(path.dirname(p),{recursive:true})
    await fs.writeFile(p,content)
  }
  const standalone=path.join(dir,'单页 app.html')
  await fs.copyFile(app,standalone)
  const browser=await launch(name)
  t.after(()=>browser.close())
  const context=await browser.newContext({offline:true,locale:'en-US',acceptDownloads:true})
  const page=await context.newPage()
  page.setDefaultTimeout(5500)
  const errors=[], traffic=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',req=>{if(/^https?:/.test(req.url()))traffic.push(req.url())})
  const get=id=>page.locator('#'+id)
  await openApp(page,pathToFileURL(standalone).href)
  assert.equal(await get('save').isDisabled(),true)
  await get('names').fill('甲 001\n蓝图\ndelivery.htm\n0004.pdf\n未找到.doc')
  await get('directory').setInputFiles(source)
  await get('review').waitFor()
  assert.equal(await get('save').isDisabled(),true)
  await page.locator('[data-kind=ambiguous] button').first().click()
  await page.getByRole('button',{name:'北/0004.pdf',exact:true}).click()
  await page.waitForSelector('#save:enabled')
  assert.ok((await get('save').innerText()).toLowerCase().includes('only'))
  await get('save').click()
  const target=path.join(dir,'partial.zip')
  const fname=await download(page,page.locator('#modalButtons .primary'),target)
  assert.match(fname,/partial/)
  checkZip(target,{'北/甲 001.PDF':'only','其他/蓝图.tif':'tif','南/Delivery.HTM':'hit','北/0004.pdf':'N'})
  await get('names').fill('北/0004.pdf\n南/0004.pdf\n甲 001.PDF\nDelivery.HTM\n蓝图.tif')
  await page.waitForFunction(()=>document.querySelectorAll('[data-kind=matched]').length===5)
  await get('language').click()
  assert.equal(await page.locator('html').getAttribute('lang'),'zh-CN')
  const second=path.join(dir,'complete.zip')
  await download(page,get('save'),second)
  checkZip(second,{'北/0004.pdf':'N','南/0004.pdf':'S','北/甲 001.PDF':'only','南/Delivery.HTM':'hit','其他/蓝图.tif':'tif'})
  await get('reset').click()
  assert.equal(await get('names').inputValue(),'')
  assert.equal(await get('review').isVisible(),false)
  await page.setViewportSize({width:1366,height:768})
  await get('sample').click()
  assert.ok(await get('demoNotice').isVisible())
  assert.ok(await page.locator('.choose').first().evaluate(el =>
    el.getBoundingClientRect().bottom <= innerHeight), 'first decision visible at laptop size')
  assert.equal((await get('numbers').textContent()).split('\n').length,4,'only real line numbers')
  await get('reset').click()
  await get('directory').setInputFiles(source)
  await get('names').fill('甲 001.PDF\t蓝图.tif')
  await page.locator('[data-kind=invalid]').waitFor()
  assert.equal(await get('save').isDisabled(),true)
  await get('names').fill('Delivery.HTM\nDelivery.HTM')
  await page.locator('[data-kind=duplicate]').waitFor()
  assert.equal(await get('save').isEnabled(),true)
  for(const [width,height] of [[1440,900],[1024,720],[768,800],[375,760],[320,680]]){
    await page.setViewportSize({width,height})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth), 'layout at '+width)
  }
  for(const [rel,content] of Object.entries(items)){
    assert.equal(await fs.readFile(path.join(source,rel),'utf8'),content)
  }
  await require('./regression.cjs')(t,page,pathToFileURL(standalone).href,dir,download,checkZip,errors,traffic,openApp)
  if (['chromium','chrome','msedge'].includes(name)) {
    await require('./desktop.cjs')(t,page,dir,download,checkZip)
  }
  assert.deepEqual(errors,[])
  assert.deepEqual(traffic,[])
})
