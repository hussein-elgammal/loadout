// Small line icons drawn for this app, on a 24-unit grid. A plain script, loaded before app.js.
const ICONS: Record<string, string> = {
  globe: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  briefcase: 'M4 8h16v11H4zM9 8V5h6v3M4 13h16',
  note: 'M6 3h9l3 3v15H6zM9 10h6M9 14h6M9 18h4',
  chat: 'M4 5h16v11H11l-5 4v-4H4z',
  clock: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 7v5l4 2',
  tool: 'M14 4a5 5 0 0 0-4 7l-6 6l3 3l6-6a5 5 0 0 0 7-6l-3 3l-3-3l3-3z',
  skill: 'M11 3l2 6l6 2l-6 2l-2 6l-2-6l-6-2l6-2zM18 15l1 3l3 1l-3 1l-1 3',
  agent: 'M4 4h16v16H4zM12 8a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5M7 20c1-6 9-6 10 0',
  command: 'M3 5h18v14H3zM7 9l3 3l-3 3M13 15h4',
  mcpServer: 'M4 4h16v7H4zM4 13h16v7H4zM7 7.5h.1M7 16.5h.1',
  plugin: 'M5 8h4a2.5 2.5 0 1 1 5 0h4v4a2.5 2.5 0 1 1 0 5v3H5z',
  memory: 'M6 3h9l3 3v15H6zM9 10h6M9 14h6',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13M15.5 15.5L20 20',
  refresh: 'M20 12a8 8 0 1 1-3-6M20 4v5h-5',
  copy: 'M4 8h13M14 5l3 3l-3 3M20 16H7M10 13l-3 3l3 3',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  move: 'M5 12h14M13 6l6 6l-6 6',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  folder: 'M3 6h6l2 2h10v11H3z',
  lock: 'M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3',
  eye: 'M2 12c3-7 17-7 20 0c-3 7-17 7-20 0M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6',
  check: 'M5 13l4 4l10-10',
  pause: 'M9 6v12M15 6v12',
  info: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 11v6M12 7h.01',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  link: 'M10 14l4-4M9 7l2-2a4 4 0 0 1 6 6l-2 2M15 17l-2 2a4 4 0 0 1-6-6l2-2',
  bolt: 'M13 3L5 13h6l-1 8l8-10h-6z',
  pin: 'M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11M12 8a2 2 0 1 0 0 4a2 2 0 1 0 0-4',
  key: 'M9 9a4 4 0 1 0 0 6a4 4 0 1 0 0-6M13 12h8M18 12v4',
  chevron: 'M8 10l4 4l4-4',
  play: 'M8 5l11 7l-11 7z',
  box: 'M4 8l8-4l8 4v9l-8 4l-8-4zM4 8l8 4l8-4M12 12v9',
  store: 'M4 10V7l2-3h12l2 3v3M4 10h16M6 10v10h12V10M10 20v-6h4v6',
  monitor: 'M3 5h18v11H3zM9 20h6M12 16v4',
  sun: 'M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4',
  moon: 'M20 14A8 8 0 0 1 10 4a8 8 0 1 0 10 10z',
}

function icon(name: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const shape = document.createElementNS(ns, 'path')
  shape.setAttribute('d', ICONS[name] ?? ICONS.note!)
  svg.append(shape)
  return svg
}
