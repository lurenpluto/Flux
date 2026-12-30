const types = {
  html: 'text/html; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  js: 'text/javascript',
  mjs: 'text/javascript',
  css: 'text/css',
  webp: 'image/webp',
  svg: 'image/svg+xml',
}

export function website(status) {
  return async (request) => {
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 })
    const path = new URL(request.url).pathname
    const headers = {
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    }
    if (path === '/runtime.json') return Response.json({ version: '__FLUX_VERSION__', scheduler: status() }, { headers })
    const file = path === '/' ? 'index.html' : path.slice(1)
    const type = file === 'flux-song.bin' ? 'application/octet-stream' : types[file.split('.').pop()]
    if (type && /^(?:scenes\/|sdk\/)?[a-zA-Z0-9_-]+\.[a-z]+$/.test(file)) {
      try {
        const data = await Deno.readFile(new URL('../web/' + file, import.meta.url))
        return new Response(request.method === 'HEAD' ? null : data, {
          headers: { ...headers, 'content-type': type },
        })
      } catch (e) {
        if (!(e instanceof Deno.errors.NotFound)) throw e
      }
    }
    return new Response(null, { status: 404 })
  }
}
