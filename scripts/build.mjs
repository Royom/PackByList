// A self-contained, deterministic page. No bundler, package install or server.
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'

const source = name => new URL('../src/' + name, import.meta.url)
const dest = new URL('../PackByList.html', import.meta.url)
const read = async file => (await readFile(file, 'utf8')).replaceAll('\r\n', '\n')
const code = []
for (const name of ['match.mjs', 'zip.mjs', 'words.mjs', 'app.mjs']) {
  const module = await read(source(name))
  const plain = module.replace(/^import [^\n]+ from '\.\/[^']+\.mjs'\s*$/gm, '')
    .replace(/^export (?=(?:async )?(?:function|const|class) )/gm, '')
  if (/^\s*(?:import|export)\b/m.test(plain) || /<\/script/i.test(plain)) {
    throw Error('Unsupported source form in ' + name)
  }
  code.push(plain.trim())
}
const script = "\n(() => {\n'use strict'\n" + code.join('\n\n') + '\n})()\n'
const css = '\n' + (await read(source('style.css'))).trim() + '\n'
const sha = text => createHash('sha256').update(text).digest('base64')
const license = (await read(new URL('../LICENSE', import.meta.url))).trim()
const {version} = JSON.parse(await read(new URL('../package.json', import.meta.url)))
const page = (await read(source('shell.html')))
  .replace('</html>', () => '</html>\n<!-- PackByList v' + version + '\n' + license + '\n-->')
  .replace('__SCRIPT_HASH__', sha(script)).replace('__STYLE_HASH__', sha(css))
  .replace('/* STYLE */', () => css).replace('/* SCRIPT */', () => script)
if (process.argv.includes('--check')) {
  if ((await read(dest)) !== page) throw Error('Run npm run build to update PackByList.html')
} else {
  await writeFile(dest, page)
}
console.log('PackByList.html · ' + Buffer.byteLength(page) + ' bytes')
