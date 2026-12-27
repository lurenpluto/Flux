import assert from 'node:assert/strict'
import { imaging } from '../.local/script/service/imaging.js'
import { layouts, cardSize } from '../.local/script/web/card.js'
import { poemCard, selectionTask } from '../.local/script/web/daily-poem.js'
import { poems } from '../.local/script/web/poems.js'

const image = new Blob([await Deno.readFile('.local/script/web/scenes/canal.webp')], { type: 'image/webp' })
const examples = {
  moon: ['2027-09-15', '水调歌头·明月几时有'],
  album: ['2027-01-15', '十二月八日步至西村'],
  scroll: ['2027-02-20', '青玉案·元夕'],
  full: ['2027-09-08', '诗经·蒹葭'],
}
for (const layout of Object.keys(layouts)) {
  const [day, expected] = examples[layout]
  const poem = selectionTask({ poetry: { selection: 'rotate', seasonal: true } }, day, []).read()
  assert.equal(poem.title, expected)
  assert.equal(poem.text, poems.find((p) => p.title === expected).text)
  const card = poemCard(poem, day, {
    layout, ratio: layout === 'album' ? '4:3' : '3:4', signature: '听雨斋题', dated: true, seal: '诗中有画',
    sealStyle: layout === 'album' ? 'red' : 'white', shape: layout === 'album' ? 'round' : 'square',
    placement: layout === 'scroll' ? 'left' : layout === 'full' ? 'right' : 'signed',
  })
  const result = await imaging.imprint(image, card)
  assert.deepEqual([result.width, result.height], cardSize(card))
  assert.equal(result.original.type, 'image/png')
  assert.match(result.cover, /^data:image\/jpeg;base64,/)
  const png = new Uint8Array(await result.original.arrayBuffer())
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
  await Deno.writeFile('test-results/daily-poem-' + layout + '.png', png)
}
console.log('PASS 打包的 Deno 后台 · 四种诗卡版式、横竖画幅、印章和 PNG 原件')
