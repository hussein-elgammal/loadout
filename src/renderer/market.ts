// The Marketplace page.

const market = {
  sources: [] as string[],
  selected: undefined as string | undefined,
  states: new Map<string, { catalog?: UiCatalog; error?: string }>(),
  type: 'all', category: '', page: 0,
}
const PAGE = 20

async function openMarket() {
  market.sources = await loadout.marketSources()
  if (!market.selected || !market.sources.includes(market.selected)) market.selected = market.sources[0]
  renderPage()
  await loadMarket(false)
}

async function loadMarket(force: boolean) {
  const id = market.selected
  if (!id || (!force && market.states.get(id)?.catalog)) return
  market.states.delete(id)
  renderPage()
  market.states.set(id, await loadout.marketLoad(id, force))
  renderPage()
}

async function selectMarket(id: string) {
  Object.assign(market, { selected: id, type: 'all', category: '', page: 0 })
  renderPage()
  await loadMarket(false)
}

const matchesType = (plugin: UiListing, type: string) => type === 'all' || (type === 'mcp' ? plugin.mentionsMCP : plugin.mentionsSkills)

function renderMarket() {
  heading('Marketplace', 'Plugins and skills listed by GitHub marketplaces. Loadout only reads the list; Claude Code installs.', tile('t-pink', icon('store'), 'hero'))
  byId('kinds').replaceChildren()
  const nodes: Node[] = [el('div', { className: 'stats' },
    ...market.sources.map(id => {
      const button = el('button', { className: 'button', onclick: () => void selectMarket(id) }, id)
      button.setAttribute('aria-pressed', String(id === market.selected))
      return button
    }),
    action('store', 'Add marketplace…', () => { input('add-text').value = ''; byId('add-error').textContent = ''; dialog('add').showModal() }))]
  const id = market.selected
  const loaded = id ? market.states.get(id) : undefined
  if (!id) nodes.push(empty('No marketplaces yet. Add one with its GitHub address, like owner/repo.'))
  else if (!loaded) nodes.push(empty(`Reading ${id}…`))
  else if (loaded.error) {
    nodes.push(el('p', { className: 'empty issue' }, loaded.error), el('div', { className: 'stats center' },
      action('refresh', 'Try again', () => void loadMarket(true)), action('tool', 'Remove', () => void removeMarket(id))))
  } else nodes.push(...catalogNodes(id, loaded.catalog!))
  nodes.push(el('p', { className: 'sub' }, 'Loadout connects to GitHub only while this page is open, to read each list. Nothing about you or your setup is sent, and nothing is downloaded or run. Plugins are other people\'s code: read what one does before installing it.'))
  byId('content').replaceChildren(...nodes)
}

async function removeMarket(id: string) {
  await loadout.marketRemove(id)
  market.states.delete(id)
  market.selected = undefined
  await openMarket()
}

function catalogNodes(id: string, catalog: UiCatalog): Node[] {
  const needle = query.toLowerCase()
  const inCategory = catalog.plugins.filter(plugin => !market.category || plugin.category === market.category)
  const shown = inCategory.filter(plugin => matchesType(plugin, market.type) && `${plugin.name} ${plugin.description} ${plugin.category ?? ''}`.toLowerCase().includes(needle))
  const counts = new Map<string, number>()
  for (const plugin of catalog.plugins) if (plugin.category) counts.set(plugin.category, (counts.get(plugin.category) ?? 0) + 1)
  const select = el('select', {}, el('option', { value: '' }, 'All categories'),
    ...[...counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).map(([name, count]) => el('option', { value: name }, `${name} (${count})`)))
  select.value = market.category
  select.addEventListener('change', () => { market.category = select.value; market.page = 0; renderPage() })
  const types = [['all', 'All'], ['mcp', 'MCP servers'], ['skills', 'Skills']].map(([value, title]) => {
    const button = el('button', { className: 'button', onclick: () => { market.type = value!; market.page = 0; renderPage() } },
      `${title} ${inCategory.filter(plugin => matchesType(plugin, value!)).length}`)
    button.setAttribute('aria-pressed', String(market.type === value))
    return button
  })
  const pages = Math.max(1, Math.ceil(shown.length / PAGE))
  market.page = Math.min(market.page, pages - 1)
  const pager = () => {
    const back = el('button', { className: 'button', disabled: market.page === 0, onclick: () => { market.page--; renderPage() } }, 'Previous')
    const next = el('button', { className: 'button', disabled: market.page >= pages - 1, onclick: () => { market.page++; renderPage() } }, 'Next')
    return el('div', { className: 'pager' }, el('span', { className: 'sub' }, `${shown.length ? market.page * PAGE + 1 : 0}–${Math.min(shown.length, (market.page + 1) * PAGE)} of ${shown.length}`),
      back, el('span', {}, `Page ${market.page + 1} of ${pages}`), next)
  }
  const installed = (name: string) => state.items.some(item => item.kind === 'plugin' && item.name === name && (item.detail ?? '').startsWith(catalog.name))
  const listing = (plugin: UiListing) => {
    const title = el('strong', {}, plugin.name)
    const text = el('div', { className: 'text' }, title, el('p', { title: plugin.description }, plugin.description),
      el('p', {}, [plugin.version && `v${plugin.version}`, plugin.category, plugin.author && `by ${plugin.author}`].filter(Boolean).join(' · ')))
    const node = el('div', { className: 'card' }, tile('k-plugin', icon(plugin.mentionsMCP ? 'mcpServer' : 'plugin'), 'large'), text)
    if (installed(plugin.name)) node.append(chip('Installed', 't-green'))
    node.append(action('play', 'Install…', () => void openInstall(id, plugin.name)))
    if (plugin.homepage) node.append(iconButton('note', `Open the page of ${plugin.name}`, () => void loadout.marketOpen(id, plugin.name)))
    return node
  }
  return [
    el('div', { className: 'card' }, el('div', { className: 'text' }, el('strong', {}, `${catalog.name}: ${catalog.plugins.length} plugins`), el('p', {}, catalog.description ?? '')),
      iconButton('refresh', 'Read the list again', () => void loadMarket(true)), action('globe', 'GitHub', () => void loadout.marketOpen(id, null)),
      action('tool', 'Remove', () => void removeMarket(id))),
    el('div', { className: 'stats' }, ...types, select),
    ...(shown.length ? [pager(), ...shown.slice(market.page * PAGE, (market.page + 1) * PAGE).map(listing), pager()] : [empty('No matches.')]),
  ]
}

let askedInstall = 0
async function openInstall(id: string, plugin: string) {
  const where = byId('install-where')
  const picked = new Set<string | null>([null])
  const find = el('input', { className: 'search', placeholder: 'Search your projects', type: 'search' }) as HTMLInputElement
  find.setAttribute('aria-label', 'Search projects')
  const choice = (key: string | null, title: string, detail: string) => {
    const box = el('input', { type: 'checkbox', checked: picked.has(key) }) as HTMLInputElement
    box.addEventListener('change', () => { box.checked ? picked.add(key) : picked.delete(key); void show() })
    const row = el('label', { className: 'dest' }, box, el('span', {}, el('b', {}, title), el('small', {}, detail)))
    return row
  }
  const projects = state.projects.filter(project => project.exists && project.scanned)
  const global = choice(null, `Global${state.accounts.length > 1 ? ` · ${accountName()}` : ''}`, 'Every project')
  const rows = projects.map(project => ({ project, row: choice(project.path, project.name, short(project.path)) }))
  const count = el('p', { className: 'sub' })
  const list = el('div', { className: 'dest-list' }, ...rows.map(entry => entry.row))
  const refresh = () => {
    const query = find.value.trim().toLowerCase()
    rows.forEach(({ project, row }) => { row.hidden = Boolean(query) && !`${project.name} ${project.path}`.toLowerCase().includes(query) })
    count.textContent = `${picked.size} selected`
  }
  find.addEventListener('input', refresh)
  where.replaceChildren(el('span', { className: 'sub' }, 'Where should it be on? Pick one or more.'), global,
    ...(projects.length ? [find, list] : [el('p', { className: 'sub' }, 'No scanned projects yet.')]), count)
  const show = async () => {
    refresh()
    const turn = ++askedInstall
    const destinations = [...picked]
    const commands = destinations.length ? await loadout.marketCommands(id, plugin, destinations) : []
    if (turn !== askedInstall) return // another destination or plugin was picked meanwhile
    const run = el('button', { className: 'button primary', type: 'button' }, 'Run in Terminal') as HTMLButtonElement
    let armed = false
    run.addEventListener('click', async () => {
      if (!armed) { armed = true; run.textContent = `Confirm: run ${commands.length} command${commands.length === 1 ? '' : 's'}`; return }
      run.disabled = true
      if (await loadout.marketRun(id, plugin, destinations)) notice('Opened your terminal. Watch it there.')
      else { await loadout.marketCopy(id, plugin, destinations, -1); notice('Could not open a terminal here. The commands are copied, paste them into one.') }
      run.disabled = false; armed = false; run.textContent = 'Run in Terminal'
    })
    const copyAll = commands.length > 1 ? [action('copy', 'Copy all', async () => { if (await loadout.marketCopy(id, plugin, destinations, -1)) notice('Commands copied.') })] : []
    byId('install-commands').replaceChildren(...commands.map((entry, index) => el('section', {}, el('h3', {}, entry.title), el('pre', {}, entry.command),
      action('copy', 'Copy', async () => { if (await loadout.marketCopy(id, plugin, destinations, index)) notice('Command copied.') }))),
      ...(commands.length ? [el('div', { className: 'install-actions' }, run, ...copyAll)] : []),
      el('p', { className: 'sub' }, !destinations.length ? 'Pick at least one place.' : commands.length ? 'Run them in your terminal (the button opens it for you), or paste each one yourself. Loadout never downloads or runs the plugin itself.' : 'These names cannot be put in a command safely.'))
  }
  byId('install-title').textContent = `Install ${plugin}`
  await show()
  dialog('install').showModal()
}
