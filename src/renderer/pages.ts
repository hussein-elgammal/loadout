// The main area: a project or Global, History, another agent's setup, and choosing between them.

function renderHistory() {
  heading('History', 'Undo puts files back as they were.', tile('t-teal', icon('clock'), 'hero'))
  byId('content').replaceChildren(...(state.history.length ? state.history.map(entry =>
    el('div', { className: 'card' }, tile('t-teal', icon('clock'), 'large'),
      el('div', { className: 'text' }, el('strong', {}, entry.summary), el('p', {}, new Date(entry.createdAt).toLocaleString())),
      el('button', {
        className: 'button',
        onclick: async () => {
          const result = await loadout.undo(entry.id)
          notice(result.done ?? result.error ?? '')
          await reload(state.current)
        },
      }, 'Undo'))) : [empty('No changes yet.')]))
}

function renderTool(tool: UiTool) {
  heading(`${tool.name} · ${tool.profile}`, 'Global setup, read only', tile('t-gray', icon('tool'), 'hero'))
  byId('kinds').replaceChildren()
  const needle = query.toLowerCase()
  const shown = tool.items.filter(item => `${item.name} ${item.detail}`.toLowerCase().includes(needle))
  const sections = [...new Set(shown.map(item => item.kind))].flatMap(group => {
    const rows = shown.filter(item => item.kind === group)
    return [el('h2', {}, `${group} ${rows.length}`), ...rows.map(item => {
      const look = TOOL_KINDS[item.kind] ?? 'memory'
      const node = el('div', { className: 'card' }, tile(`k-${look}`, icon(look), 'large'),
        el('div', { className: 'text' }, el('strong', {}, item.name), el('p', { title: item.detail }, short(item.detail))))
      if (item.openable) node.append(action('note', 'Open', () => void openFile(item.id)))
      return node
    })]
  })
  byId('content').replaceChildren(...tool.issues.map(text => el('p', { className: 'issue' }, text)),
    ...(sections.length ? sections : [el('p', { className: 'empty' }, tool.items.length ? 'Nothing matches that search.' : 'Nothing set up here.')]))
}

function renderView(): void {
  if (view === 'installed') return renderInstalled()
  if (view === 'library') return renderLibrary()
  if (view === 'marketplace') return renderMarket()
  if (view === 'other') return renderOther()
  if (view === 'profiles') return renderProfiles()
  const tool = tools.find(entry => entry.id === view)
  if (tool) return renderTool(tool)
  view = null
  renderPage()
}

/** Plugins under the category their marketplace gives them, biggest first, the rest last as "Other". */
function byCategory(rows: UiRow[]): HTMLElement[] {
  const groups = new Map<string, UiRow[]>()
  for (const row of rows) {
    const name = state.categories[`${row.item.name}@${row.item.detail?.split(' · ')[0] ?? ''}`] ?? 'Other'
    groups.set(name, [...(groups.get(name) ?? []), row])
  }
  if (groups.size < 2) return rows.map(card)
  return [...groups].sort(([a, x], [b, y]) => Number(a === 'Other') - Number(b === 'Other') || y.length - x.length || a.localeCompare(b))
    .flatMap(([name, list]) => [el('h3', { className: 'category' }, `${name} ${list.length}`), ...list.map(card)])
}

function renderPage(): void {
  byId('filters').hidden = showHistory
  if (showHistory) return renderHistory()
  if (view) return renderView()
  const project = state.projects.find(entry => entry.path === page)
  const several = state.accounts.length > 1
  if (project) heading(project.name, `What Claude Code will actually use in ${short(project.path)}`, avatar(project, 'hero'))
  else heading(several ? `Global · ${accountName()}` : 'Global', `Applies to every project${several ? ' for this profile' : ''}`,
    tile(state.current ? 't-teal' : 's-user', icon(state.current ? 'briefcase' : 'globe'), 'hero'))

  const all: UiRow[] = project ? state.effective[project.path] ?? []
    : state.items.filter(item => item.scope.level === 'user').map(item => ({ item, status: item.enabled ? 'active' : 'disabled' }))
  const count = (value: string) => all.filter(row => row.item.kind === value).length
  const present = Object.keys(TITLES).filter(value => count(value) > 0)
  // Memories and sessions belong to a project, as in Claude Code, so only project pages show them.
  const notes = project ? state.notes.filter(note => note.projects.includes(project.path)) : []
  const past = project ? state.sessions.filter(session => session.projects.includes(project.path)) : []
  const records: [string, string, number][] = [['notes', 'Memories', notes.length], ['sessions', 'Sessions', past.length]]
  if (kind && !present.includes(kind) && !records.some(([value, , size]) => value === kind && size)) kind = null

  const chips: [string | null, string, string, number][] = [
    [null, 'All', '', all.length],
    ...present.map((value): [string, string, string, number] => [value, TITLES[value]!, `k-${value}`, count(value)]),
    ...records.filter(([, , size]) => size).map(([value, title, size]): [string, string, string, number] => [value, title, value === 'notes' ? 'k-memory' : 't-blue', size]),
  ]
  byId('kinds').replaceChildren(...chips.map(([value, title, tint, size]) => {
    const button = el('button', { className: tint, onclick: () => { kind = value; renderPage() } }, title, el('b', {}, String(size)))
    button.setAttribute('aria-pressed', String(kind === value))
    return button
  }))

  const needle = query.toLowerCase()
  const shown = all.filter(row => (!kind || row.item.kind === kind) && `${row.item.name} ${row.item.detail ?? ''}`.toLowerCase().includes(needle))
  const sections = present.flatMap(value => {
    const rows = shown.filter(row => row.item.kind === value)
    return rows.length ? group(value, `k-${value}`, TITLES[value]!, rows.length, false, () => (value === 'plugin' ? byCategory(rows) : rows.map(card))) : []
  })
  const shownNotes = !kind || kind === 'notes' ? notes.filter(note => noteText(note).toLowerCase().includes(needle)) : []
  const shownPast = !kind || kind === 'sessions' ? past.filter(session => sessionText(session).toLowerCase().includes(needle)) : []
  if (shownNotes.length) sections.push(...group('notes', 'k-memory', 'Memories', shownNotes.length, false, () => shownNotes.map(noteCard)))
  // Picking the Sessions chip, or searching, shows them straight away.
  if (shownPast.length) sections.push(...group(kind === 'sessions' || needle ? 'sessions-shown' : 'sessions', 't-blue', 'Sessions', shownPast.length, !(kind === 'sessions' || needle), () => shownPast.map(sessionCard)))

  const top: Node[] = []
  if (project && project.exists && project.scanned) {
    top.push(el('div', { className: 'stats' },
      action('note', 'Open folder', () => void loadout.projectFolder(project.path, 'open')),
      action('command', 'Open in terminal', () => void openInTerminal(project.path)),
      action('copy', 'Copy path', async () => { await loadout.projectFolder(project.path, 'copy'); notice('Path copied.') })))
  }
  const overridden = all.filter(row => row.status === 'overridden').length
  const conflicts = all.filter(row => row.status === 'conflict').length
  const running = all.filter(row => runs(row.item).some(finding => !finding.usual)).length
  if (overridden || conflicts || running) {
    top.push(el('div', { className: 'stats' },
      ...(running ? [chip(`${running} run${running === 1 ? 's' : ''} code`, 't-red')] : []),
      ...(overridden ? [chip(`${overridden} overridden`, 'warn')] : []),
      ...(conflicts ? [chip(`${conflicts} conflict${conflicts === 1 ? '' : 's'}`, 't-red')] : [])))
  }
  const budget = state.budgets[project?.path ?? '']
  if (budget && budget.tokens) {
    top.push(el('div', { className: 'card budget', title: 'Estimated from file sizes. Run /context in Claude Code for the real figure.' },
      el('strong', {}, `About ${budget.tokens.toLocaleString()} tokens loaded at the start of every session`),
      el('p', {}, `${budget.parts.map(part => `${part.label}: ${part.tokens.toLocaleString()}`).join(', ')}. An estimate that leaves out MCP tools and plugins.`)))
  }
  byId('content').replaceChildren(
    ...top,
    ...state.issues.map(issue => el('p', { className: 'issue' }, `${short(issue.path)}: ${issue.message}`)),
    ...(sections.length ? sections : [empty(all.length || notes.length || past.length ? 'Nothing matches that search.' : 'Nothing set up here.')]),
  )
}

function render() {
  closeMenu()
  document.body.classList.toggle('mac', state.mac)
  renderSidebar()
  renderPage()
}
