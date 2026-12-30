export const APP = 'flux.lurenpluto.bns.did'

export function dailyLink(imageId) {
  return '/app/' + APP + '?daily=' + encodeURIComponent(imageId)
}

export function matchesDailyLink(link, imageId, zone) {
  if (link === dailyLink(imageId)) return true
  const path = '/?daily=' + encodeURIComponent(imageId)
  return link === 'https://flux.' + zone + path ||
    link === 'https://' + zone + '/?' + new URLSearchParams({ 'open-app': APP, path })
}
