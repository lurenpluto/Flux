const paths = {
  settings: 'M3 7h3m4 0h11M3 17h11m4 0h3M6 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M14 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  studio:
    'M15 5l4 4M8 16l-1 4 4-1L21 7q2-2 0-4t-4 0ZM10 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-5',
  gallery:
    'M4 3h5q1 0 1 1v5q0 1-1 1H4q-1 0-1-1V4q0-1 1-1ZM15 3h5q1 0 1 1v5q0 1-1 1h-5q-1 0-1-1V4q0-1 1-1ZM4 14h5q1 0 1 1v5q0 1-1 1H4q-1 0-1-1v-5q0-1 1-1ZM15 14h5q1 0 1 1v5q0 1-1 1h-5q-1 0-1-1v-5q0-1 1-1Z',
  object: 'M12 2 3 7v10l9 5 9-5V7ZM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5',
  book: 'M4 4v16m5-16v16m4-16 6 16M3 7h7M3 17h7M14 7l3-1M17 17l3-1',
  history: 'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l3 2',
  image:
    'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM3 17l5-5 4 4 4-5 5 5M13 8a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
  paste: 'M9 5H6a2 2 0 0 0-2 2v13a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V7a2 2 0 0 0-2-2h-3M9 3h6v4H9ZM8 12h8m-8 4h5',
  upload: 'M12 16V3M7 8l5-5 5 5M4 15v4q0 2 2 2h12q2 0 2-2v-4',
  out: 'M12 3v13m-5-5 5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4',
  type: 'M4 7V4h16v3m-8-3v16m-4 0h8',
  undo: 'M8 5l-5 5 5 5M3 10h11q7 0 7 8',
  redo: 'M16 5l5 5-5 5m5-5H10q-7 0-7 8',
  bookmark: 'M7 3h10q2 0 2 2v16l-7-5-7 5V5q0-2 2-2Z',
  star: 'M12 2l3 6.4 7 .9-5.1 5 1.3 7L12 18l-6.2 3.3 1.3-7L2 9.3l7-.9Z',
  spark: 'M10 3c1 7 2 8 9 9-7 1-8 2-9 9-1-7-2-8-9-9 7-1 8-2 9-9ZM19 2v6m-3-3h6M19 17v4m-2-2h4',
  dice:
    'M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4ZM8 8h.3m7.7 0h.3M12 12h.3M8 16h.3m7.7 0h.3',
  copy: 'M10 8h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2ZM4 15q-1 0-1-2V5q0-2 2-2h8q2 0 2 1',
  external: 'M13 3h8v8m0-8L10 14M8 5H5q-2 0-2 2v12q0 2 2 2h12q2 0 2-2v-3',
  edit: 'M16 4q2-2 4 0t0 4L8 20l-5 1 1-5Zm-2 2 4 4',
  x: 'M6 6l12 12M18 6 6 18',
  down: 'M6 9l6 6 6-6',
  next: 'M9 6l6 6-6 6',
  expand: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  lock: 'M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2Zm1 0V7a5 5 0 0 1 10 0v3m-5 5v1',
  unlock: 'M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2Zm1 0V7a5 5 0 0 1 10-2m-5 10v1',
  roll: 'M3 10a9 9 0 0 1 15-5l3 4m0-6v6h-6m6 5a9 9 0 0 1-15 5l-3-4m0 6v-6h6',
  loop: 'M4 12c0-5 4-6 8 0s8 5 8 0-4-6-8 0-8 5-8 0Z',
  director: 'M3 10h18v10H3zM3 10l-1-5 18-3 1 5zM7 5l3 3m3-4 3 3M10 13l5 2-5 2z',
  video: 'M5 5h10q2 0 2 2v10q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM17 10l5-3v10l-5-3',
  style: 'M14 21a9.5 9.5 0 1 1 7-10q1 5-4 4t-2 4q1 2-1 2ZM7 12v.3m1-4.5v.3m4-2v.3m4 1.5v.3',
  scene: 'M2 19l7-13 5 9 3-6 5 10ZM6 12l3 2 3-2m3-7a1.8 1.8 0 1 0 3.6 0 1.8 1.8 0 1 0-3.6 0',
  composition: 'M4 9V5q0-1 1-1h4m6 0h4q1 0 1 1v4m0 6v4q0 1-1 1h-4m-6 0H5q-1 0-1-1v-4M9 9h6v6H9Z',
  light:
    'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  mood: 'M7 18a4 4 0 0 1 0-8 6 6 0 1 1 11 2 3 3 0 1 1 0 6ZM4 4l2 2M14 4l1-2M2 8h2',
  story: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  motion: 'M2 12h5l3-8 4 16 3-8h5',
  bin: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  check: 'M4 12l5 5L20 6',
  plus: 'M12 4v16M4 12h16',
  share: 'M12 15V3m-5 5 5-5 5 5M5 11H3v8a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-8h-2',
  back: 'M20 12H4m7-7-7 7 7 7',
}
export const icon = (name) =>
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + paths[name] + '"/></svg>'
export function initIcons() {
  for (const el of document.querySelectorAll('[data-i]')) el.outerHTML = icon(el.dataset.i)
}
