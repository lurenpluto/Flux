import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const root = fileURLToPath(new URL('../dist/', import.meta.url))
const mime = {
  '.html': 'text/html',
  '.txt': 'text/plain; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.bin': 'application/octet-stream',
}
export function serve(port = 0) {
  return createServer(async (req, res) => {
    try {
      const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
      const file = resolve(root, path === '/' ? 'index.html' : '.' + path)
      if (!file.startsWith(root) || !mime[extname(file)] || file.split(sep).includes('..')) throw Error()
      const data = await readFile(file)
      res.writeHead(200, { 'Content-Type': mime[extname(file)], 'Cache-Control': 'no-store' })
      res.end(data)
    } catch {
      res.writeHead(404)
      res.end()
    }
  }).listen(port, '127.0.0.1')
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const server = serve(Number(process.env.PORT || 5178))
  server.on('listening', () => console.log('http://127.0.0.1:' + server.address().port))
}
