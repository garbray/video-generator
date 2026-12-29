type Child = Node | string | null | false
type Props = Record<string, unknown>

/** Small element builder: attributes, `on…` handlers and children. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  for (const [name, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value as EventListener)
    else if (name === 'hidden') node.hidden = true
    else node.setAttribute(name, value === true ? '' : String(value))
  }
  node.append(...children.filter((c): c is Node | string => c !== null && c !== false))
  return node
}

const ICONS = {
  camera: 'M4 8h3l1.6-2.5h6.8L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1ZM12 16.5a3.4 3.4 0 1 0 0-6.8 3.4 3.4 0 0 0 0 6.8Z',
  expand: 'M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5',
  chevron: 'm6 9 6 6 6-6',
  steps: 'M8 4c1.7 0 2.5 1.6 2.5 3.6 0 1.700-.7 2.900-2.300 2.900S5.500 9.300 5.500 7.600C5.500 5.600 6.300 4 8 4ZM6.200 12.500h3.600v1.300a1.800 1.800 0 0 1-3.600 0ZM16 9c1.700 0 2.500 1.600 2.500 3.600 0 1.700-.7 2.900-2.300 2.900s-2.700-1.200-2.700-2.900C13.500 10.600 14.300 9 16 9ZM14.200 17.500h3.600v1.300a1.800 1.800 0 0 1-3.600 0Z',
  help: 'M9.200 9.200a2.900 2.900 0 1 1 4.300 2.500c-1 .6-1.500 1.200-1.500 2.300M12 17.200v.1',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4',
  sunset: 'M3 18h18M7 18a5 5 0 0 1 10 0M12 5v4M5 11l1.500 1.500M19 11l-1.500 1.500M8 21.500h8',
  close: 'M6 6l12 12M18 6 6 18',
  undo: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  redo: 'm15 14 5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13',
  reset: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5',
  turnLeft: 'M2.5 2v6h6M2.66 15.57a10 10 0 1 0 .57-8.38',
  turnRight: 'M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38',
  trash: 'M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6',
  swap: 'M16 3l4 4-4 4M20 7H4M8 21l-4-4 4-4M4 17h16',
  edit: 'M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4',
  compare: 'M12 3v18M4 6h5v12H4ZM15 6h5v12h-5Z',
  photo: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM3 16l5-5 4 4 3-3 6 6M15.5 9.5h.01',
} as const
export type Icon = keyof typeof ICONS

export function icon(name: Icon): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('class', 'icon')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  path.setAttribute('d', ICONS[name])
  svg.append(path)
  return svg
}

export function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  el('a', { href: url, download: name }).click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
