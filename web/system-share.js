import { timed } from './aicc.js'

const unavailable = () => Error('当前系统窗口不支持图片分享，请刷新 BuckyOS 桌面后再试。也可以在作品详情下载原图。')

function probeEmbed(origin, path, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const frame = document.createElement('iframe')
    const nonce = crypto.randomUUID()
    function receive(event) {
      const m = event.data
      if (event.source === frame.contentWindow && event.origin === origin &&
          m?.protocol === 'buckyos.sysdlg-embed' && m.version === 1 &&
          m.type === 'embed.hello' && m.payload?.nonce === nonce) finish(true)
    }
    const fail = () => finish(false)
    const timer = setTimeout(fail, 10000)
    function finish(ok) {
      clearTimeout(timer)
      window.removeEventListener('message', receive)
      signal.removeEventListener('abort', fail)
      frame.remove()
      if (ok) resolve()
      else reject(unavailable())
    }
    frame.hidden = true
    frame.referrerPolicy = 'no-referrer'
    frame.src = origin + path + '#bse=' + nonce + '&po=' + encodeURIComponent(location.origin)
    frame.onerror = fail
    window.addEventListener('message', receive)
    signal.addEventListener('abort', fail, { once: true })
    document.body.append(frame)
  })
}

async function overlay(open) {
  const modals = Array.from(document.querySelectorAll('dialog:modal')).sort((a, b) =>
    Number(a.id === 'share') - Number(b.id === 'share'))
  const focus = document.activeElement
  for (const dialog of modals.slice().reverse()) {
    dialog.addEventListener('close', (event) => event.stopImmediatePropagation(), { once: true, capture: true })
    dialog.close()
  }
  try {
    return await open()
  } finally {
    for (const dialog of modals) {
      if (dialog.isConnected && !dialog.open) dialog.showModal()
    }
    focus?.focus({ preventScroll: true })
  }
}

export function connectFrame(sdk, zone, appId) {
  if (!sdk?.AppFrameClient || !zone || location.protocol !== 'https:' ||
      !/^[a-z0-9.-]+(?::\d+)?$/i.test(zone)) return
  const systemOrigin = 'https://' + zone
  const desktop = 'https://sys.' + zone
  const shellOrigin = sdk.embedderOrigin((origin) => origin === systemOrigin || origin === desktop)
  const standalone = window.parent === window && !window.BuckyApi
  if (!standalone && !shellOrigin && window.parent !== window && window.location.ancestorOrigins?.length) return
  const frame = new sdk.AppFrameClient({ shellOrigin: shellOrigin || desktop, systemOrigin, appId })
  window.addEventListener('pagehide', (e) => { if (!e.persisted) frame.dispose() })
  return async (signal) => {
    const ready = () => Array.isArray(frame.init?.shellCapabilities) && frame.init.shellCapabilities.includes('sysdlg/share')
    if (typeof frame.shareContent !== 'function') throw unavailable()
    if (standalone && !frame.init && sdk.SHARE_EMBED_PATH === '/embed/sysdlg/share') {
      await probeEmbed(systemOrigin, sdk.SHARE_EMBED_PATH, signal)
    } else if (!ready()) throw unavailable()
    const init = frame.init
    return (params) => {
      signal.throwIfAborted()
      if (frame.init !== init || (init && !ready())) throw unavailable()
      if (!standalone) return timed(frame.shareContent(params, { signal }), 300000)
      const timeout = AbortSignal.timeout(300000)
      return overlay(() => frame.shareContent(params, { signal: AbortSignal.any([signal, timeout]), locale: 'zh-CN' }))
    }
  }
}
