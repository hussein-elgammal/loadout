// Memories and sessions.

const recordsOf = (project: string) => state.notes.some(note => note.projects.includes(project)) || state.sessions.some(session => session.projects.includes(project))

/** What belongs to no listed project, so that nothing becomes unreachable. */
const unfiled = () => ({ notes: state.notes.filter(note => !note.projects.length), sessions: state.sessions.filter(session => !session.projects.length) })

function noteCard(note: UiNote) {
  return el('div', { className: 'card' }, tile('k-memory', icon('memory'), 'large'),
    el('div', { className: 'text' }, el('strong', {}, note.name), el('p', {}, note.detail ?? '')), action('note', 'Open', () => void openFile(note.id)))
}

function sessionCard(session: UiSession) {
  const text = el('div', { className: 'text' }, el('strong', {}, session.title),
    el('p', {}, `${new Date(session.updatedAt).toLocaleString()} · ${(session.bytes / 1_048_576).toFixed(1)} MB`))
  const summary = el('details', { open: openSummaries.has(session.id) }, el('summary', {}, 'Summary'))
  summary.addEventListener('toggle', () => { if (summary.open) openSummaries.add(session.id); else openSummaries.delete(session.id) })
  if (session.firstPrompt) summary.append(el('p', {}, `Started with: ${session.firstPrompt}`))
  if (session.lastPrompt) summary.append(el('p', {}, `Last asked: ${session.lastPrompt}`))
  text.append(summary)
  return el('div', { className: 'card' }, tile('t-blue', icon('chat'), 'large'), text, action('play', 'Resume', async () => notice(await loadout.resume(session.id)
    ? `Resume command copied for the ${accountName()} account. Paste it in a terminal.`
    : 'This folder name cannot be put in a command safely.')))
}

/** A heading that opens and closes its rows. */
function group(key: string, tint: string, title: string, count: number, closedAtFirst: boolean, rows: () => HTMLElement[]): HTMLElement[] {
  const open = closedAtFirst === toggled.has(key)
  const toggle = el('button', { onclick: () => { if (toggled.has(key)) toggled.delete(key); else toggled.add(key); renderPage() } },
    icon('chevron'), title, el('b', {}, String(count)))
  toggle.setAttribute('aria-expanded', String(open))
  return [el('h2', { className: `group ${tint}` }, toggle), ...(open ? rows() : [])]
}

const noteText = (note: UiNote) => `${note.name} ${note.detail ?? ''}`
const sessionText = (session: UiSession) => `${session.title} ${session.firstPrompt ?? ''} ${session.lastPrompt ?? ''}`

function renderOther() {
  heading('Other folders', 'Memories and sessions from folders that are not in this account\'s project list.', tile('t-gray', icon('note'), 'hero'))
  byId('kinds').replaceChildren()
  const needle = query.toLowerCase()
  const { notes, sessions } = unfiled()
  const shownNotes = notes.filter(note => `${noteText(note)} ${note.folder}`.toLowerCase().includes(needle))
  const shownSessions = sessions.filter(session => `${sessionText(session)} ${session.folder}`.toLowerCase().includes(needle))
  const nodes = [...new Set([...shownNotes, ...shownSessions].map(entry => entry.folder))].flatMap(folder => [
    el('h2', {}, short(folder)),
    ...shownNotes.filter(note => note.folder === folder).map(noteCard),
    ...shownSessions.filter(session => session.folder === folder).map(sessionCard),
  ])
  byId('content').replaceChildren(...(nodes.length ? nodes : [empty('Nothing matches that search.')]))
}
