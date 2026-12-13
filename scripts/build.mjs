import { copyFile, cp, mkdir, readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const sdk = process.env.BUCKYOS_SDK_TOOL || '/opt/buckyos/libexec/buckyos-tool'
const out = join(root, 'dist')
await mkdir(join(out, 'sdk'), { recursive: true })
await cp(join(root, 'web'), out, { recursive: true })
const done = new Set()
async function include(name) {
  if (done.has(name)) return
  if (!/^[\w.-]+\.mjs$/.test(name)) throw Error('SDK module: ' + name)
  done.add(name)
  const src = join(sdk, 'dist', name)
  const text = await readFile(src, 'utf8')
  await copyFile(src, join(out, 'sdk', name))
  for (const [, dep] of text.matchAll(/(?:from\s*|import\s*\(?\s*)['"]\.\/([^'"]+\.mjs)['"]/g)) {
    await include(dep)
  }
}
await include('browser.mjs')
for (const name of ['NOTICE', 'LICENSE']) await copyFile(join(sdk, name), join(out, 'sdk', name + '.txt'))
console.log('Flux · ' + done.size + ' BuckyOS SDK modules · ' + out)
