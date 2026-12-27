import { Buffer } from 'node:buffer'
import { checkImprint, renderPoem } from './poem-render.js'

async function fit(blob, edge) {
  let image = await createImageBitmap(blob)
  const { width, height } = image
  try {
    const scale = Math.min(1, edge / Math.max(width, height))
    if (scale < 1) {
      const small = await createImageBitmap(image, {
        resizeWidth: Math.max(1, Math.round(width * scale)),
        resizeHeight: Math.max(1, Math.round(height * scale)),
        resizeQuality: 'high',
      })
      image.close()
      image = small
    }
    const canvas = new OffscreenCanvas(image.width, image.height)
    canvas.getContext('bitmaprenderer').transferFromImageBitmap(image)
    const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: .87 })
    if (jpeg.type !== 'image/jpeg') throw Error('后台无法生成 JPEG 预览')
    return { width, height, data: Buffer.from(await jpeg.arrayBuffer()).toString('base64') }
  } finally {
    image.close()
  }
}

export const imaging = {
  async preview(original) {
    const { width, height, data } = await fit(original, 512)
    return { original, width, height, cover: 'data:image/jpeg;base64,' + data }
  },
  checkImprint,
  async imprint(source, card) {
    return imaging.preview(await renderPoem(source, card))
  },
  async reference(path, edge) {
    if (/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(path)) {
      return fit(new Blob([Buffer.from(path.split(',')[1], 'base64')], { type: 'image/jpeg' }), edge)
    }
    if (!/^\.\/scenes\/[a-z0-9_-]+\.webp$/.test(path)) throw Error('无效的参考图')
    const file = await Deno.readFile(new URL('../web/' + path, import.meta.url))
    return fit(new Blob([file], { type: 'image/webp' }), edge)
  },
}
