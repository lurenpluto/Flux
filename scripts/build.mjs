import { execFileSync } from 'node:child_process'
import { copyFile, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const sdk = process.env.BUCKYOS_SDK_TOOL || '/opt/buckyos/libexec/buckyos-tool'
const out = join(root, 'dist')
await rm(out, { recursive: true, force: true })
await mkdir(join(out, 'sdk'), { recursive: true })
await cp(join(root, 'web'), out, { recursive: true })
const { version } = JSON.parse(await readFile(join(root, 'dapp_meta/app.json'), 'utf8'))
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('无效的 Flux 版本号')
async function stampVersion(path) {
  const template = await readFile(path, 'utf8')
  if (!template.includes('__FLUX_VERSION__')) throw Error('缺少版本标记 ' + path)
  await writeFile(path, template.replaceAll('__FLUX_VERSION__', version))
}
await stampVersion(join(out, 'index.html'))
await copyFile(join(root, 'service/fonts/coverage.bin'), join(out, 'flux-song.bin'))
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
await include('app-frame.mjs')
for (const name of ['NOTICE', 'LICENSE']) await copyFile(join(sdk, name), join(out, 'sdk', name + '.txt'))
console.log('Flux · ' + done.size + ' BuckyOS SDK modules · ' + out)

const bundle = join(root, '.local/script')
await rm(bundle, { recursive: true, force: true })
await mkdir(join(bundle, 'vendor'), { recursive: true })
for (const name of ['index.mjs', 'index_bg.wasm']) {
  await copyFile(join(root, 'node_modules/@resvg/resvg-wasm', name), join(bundle, 'vendor', name))
}
await mkdir(join(bundle, 'sdk'), { recursive: true })
await cp(out, join(bundle, 'web'), { recursive: true })
await cp(join(root, 'service'), join(bundle, 'service'), { recursive: true })
await stampVersion(join(bundle, 'service/site.js'))
await copyFile(join(root, 'main.ts'), join(bundle, 'main.ts'))
await writeFile(join(bundle, 'deno.json'), '{"lock":false}\n')
const dist = join(sdk, 'dist')
const graph = JSON.parse(execFileSync(join(sdk, 'runtime/deno'), [
  'info',
  '--no-config',
  '--json',
  join(dist, 'node.mjs'),
], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }))
for (const mod of graph.modules) {
  if (mod.specifier.startsWith('node:')) continue
  if (mod.error) throw Error(mod.error)
  const file = fileURLToPath(mod.specifier)
  if (dirname(file) !== dist || !file.endsWith('.mjs')) throw Error('不支持的 SDK 路径 ' + file)
  await copyFile(file, join(bundle, 'sdk', file.slice(dist.length + 1)))
}
console.log('Flux · Deno Script App · ' + bundle)
