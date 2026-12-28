// Shared state and the small pieces every screen is built from: elements, tiles, menus, dialogs, notices.

// All text goes in through textContent.
let state: UiState
let page: string | null = null // a project path, or null for Global
let kind: string | null = null
let showHistory = false
/** A page that is not Global or a project: Library, Marketplace, other folders or another tool. */
let view: string | null = null
let tools: UiTool[] = []
/** By item id: what it could run, for the items that could run something. */
let checks: Record<string, UiFinding[]> = {}
/** By item id: only the items that are different from when they were last reviewed, or first seen. */
let changed: Record<string, UiChanged> = {}
/** Groups that were opened or closed by hand. Sessions start closed in the full list: there can be hundreds. */
const toggled = new Set<string>()
const openSummaries = new Set<string>()
const NOUNS: Record<string, string> = { skill: 'Skill', agent: 'Agent', command: 'Command', mcpServer: 'MCP server', plugin: 'Plugin', memory: 'Memory file' }
const TOOL_KINDS: Record<string, string> = { Instructions: 'memory', Skills: 'skill', Agents: 'agent', Commands: 'command', 'MCP Servers': 'mcpServer', Memories: 'memory', Settings: 'command', Profiles: 'agent' }
let query = ''
let timer: number | undefined

const byId = (id: string) => document.getElementById(id)!

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children)
  return node
}

function notice(text: string) {
  const box = byId('notice')
  box.textContent = text
  box.hidden = false
  clearTimeout(timer)
  timer = window.setTimeout(() => (box.hidden = true), 3000)
}

async function reload(folder: string | null) {
  state = await loadout.load(folder)
  if (page && !state.projects.some(project => project.path === page)) page = null
  tools = await loadout.tools()
  render()
  await recheck()
}

let checking = 0
async function recheck() {
  const mine = ++checking, from = state
  const next = await loadout.checks()
  // Another setup was opened, or a newer check began, while this one ran.
  if (mine !== checking || from !== state) return
  if (JSON.stringify([next.findings, next.changed]) === JSON.stringify([checks, changed])) return
  checks = next.findings
  changed = next.changed
  renderPage()
}

async function openView(next: string) {
  showHistory = false
  page = null
  kind = null
  view = next
  render()
  if (next === 'marketplace') await openMarket()
  if (next === 'profiles') await loadProfiles()
}

const accountName = () => state.accounts.find(entry => entry.folder === state.current)?.name ?? 'Default'

const short = (text: string) => (state.home && (text === state.home || text.startsWith(`${state.home}/`) || text.startsWith(`${state.home}\\`)) ? `~${text.slice(state.home.length)}` : text)

const tile = (tint: string, content: string | Node, size = '') => el('span', { className: `tile ${tint} ${size}`.trim() }, content)
const chip = (text: string, tint: string) => el('span', { className: `chip ${tint}` }, text)

const AVATARS = ['t-indigo', 't-green', 't-amber', 't-pink', 't-cyan', 't-violet', 't-red', 't-teal']
/** The same name keeps the same color. */
const avatarTint = (name: string) => AVATARS[[...name].reduce((hash, letter) => (Math.imul(hash, 33) + letter.charCodeAt(0)) >>> 0, 5381) % AVATARS.length]!
const avatar = (project: UiProject, size = '') => tile(project.exists ? avatarTint(project.name) : 't-gray', project.name.slice(0, 1).toUpperCase(), size)

function navButton(title: string, detail: string, leading: Node, selected: boolean, open: () => void, badge = 0) {
  const button = el('button', { onclick: open, title: detail }, leading, el('span', { className: 'label' }, el('span', {}, title), el('small', {}, detail)))
  if (badge) button.append(el('span', { className: 'badge' }, String(badge)))
  if (selected) button.setAttribute('aria-current', 'page')
  return button
}

/** The button the open menu belongs to, so that pressing it again closes the menu. */
let menuAnchor: HTMLElement | null = null
function closeMenu() { document.querySelector('.menu')?.remove(); menuAnchor = null }

interface MenuEntry { title: string; run?: () => void; icon?: string; danger?: boolean; checked?: boolean; heading?: boolean; separated?: boolean }

/** A small menu under its button. Escape or a click elsewhere closes it. A plain pair is an entry without a symbol. */
function openMenu(anchor: HTMLElement, choices: (MenuEntry | [string, () => void])[]) {
  if (menuAnchor === anchor && document.querySelector('.menu')) return closeMenu()
  closeMenu()
  menuAnchor = anchor
  const nodes = choices.flatMap<HTMLElement>(choice => {
    const entry: MenuEntry = Array.isArray(choice) ? { title: choice[0], run: choice[1] } : choice
    const line = entry.separated ? [el('hr')] : []
    if (entry.heading) return [...line, el('h4', {}, entry.title)]
    const mark = entry.checked ? icon('check') : entry.icon ? icon(entry.icon) : el('span', { className: 'blank' })
    return [...line, el('button', { className: entry.danger ? 'danger' : '', role: 'menuitem', onclick: () => { closeMenu(); entry.run?.() } }, mark, entry.title)]
  })
  const menu = el('div', { className: 'menu', role: 'menu' }, ...nodes)
  document.body.append(menu)
  const at = anchor.getBoundingClientRect()
  menu.style.left = `${Math.max(8, at.right - menu.offsetWidth)}px`
  menu.style.top = `${Math.max(8, at.bottom + menu.offsetHeight + 8 > window.innerHeight ? at.top - menu.offsetHeight - 4 : at.bottom + 4)}px`
  menu.querySelector('button')?.focus()
}

function iconButton(name: string, label: string, run: (button: HTMLElement) => void) {
  const button = el('button', { className: 'icon-button', title: label }, icon(name))
  button.setAttribute('aria-label', label)
  button.onclick = event => { event.stopPropagation(); run(button) }
  return button
}

const action = (name: string, title: string, run: () => void) => el('button', { className: 'button', onclick: run }, icon(name), title)

async function openFile(id: string) {
  const problem = await loadout.open(id)
  if (problem) notice(problem)
}

const dialog = (id: string) => byId(id) as HTMLDialogElement

function heading(title: string, subtitle: string, leading: HTMLSpanElement) {
  byId('title').textContent = title
  byId('subtitle').textContent = subtitle
  const hero = byId('hero')
  hero.className = leading.className
  hero.replaceChildren(...leading.childNodes)
}

const empty = (text: string) => el('p', { className: 'empty' }, text)

/** A row of pills where one is picked. */
function segmented(box: string, options: [string, string, string?][], picked: string, pick: (value: string) => void) {
  byId(box).replaceChildren(...options.map(([value, title, symbol]) => {
    const button = el('button', { onclick: () => pick(value) }, ...(symbol ? [icon(symbol)] : []), title)
    button.setAttribute('aria-pressed', String(picked === value))
    return button
  }))
}

/** What will happen: the summary, anything to watch out for, and each file with what is done to it. */
const planNodes = (result: UiPreview): Node[] => result.error ? [el('p', { className: 'inline warn' }, result.error)] : [
  el('p', { className: 'summary' }, result.summary!),
  ...result.warnings!.map(text => el('p', { className: 'inline warn' }, text)),
  el('ul', { className: 'lines' }, ...result.lines!.map(line => el('li', { className: line.mark === '+' ? 't-green' : line.mark === '~' ? 't-amber' : 't-red' },
    el('b', {}, line.mark), el('span', {}, short(line.text))))),
]

const input = (id: string) => byId(id) as HTMLInputElement
