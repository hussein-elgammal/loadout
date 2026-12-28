// A skill, agent, server or plugin: its row, its menu, its details, and switching or removing it.

const CHOICE_ICONS: Record<string, string> = {
  'Disable plugin': 'pause', 'Enable plugin': 'play', 'Block this agent': 'lock', 'Allow this agent': 'play', 'Enable in this project': 'play',
  'Disable in this project': 'pause', 'Disable in every project': 'pause', 'Enable in every project': 'play',
}

/** The "…" menu, in the Mac app's order: switches, the file, commands to paste, then Remove on its own. */
async function openItemMenu(item: UiItem, anchor: HTMLElement) {
  const [changes, commands] = await Promise.all([loadout.choices(item.id, page), loadout.commands(item.id, page)])
  const entries: MenuEntry[] = [{ title: 'Details…', icon: 'info', run: () => void openDetails(item) }]
  if (item.copyable) entries.push({ title: item.scope.level === 'library' ? 'Install…' : 'Copy, Move or Link…', icon: 'copy', run: () => void openCopy(item) })
  let skillHeading = false
  for (const title of changes.filter(entry => entry !== 'Remove…')) {
    const level = /^(✓ )?Who can use it: (.+)$/.exec(title)
    if (level && !skillHeading) entries.push({ title: 'Who can use this skill', heading: true, separated: true })
    const first = level ? false : !entries.some(entry => entry.icon === 'pause' || entry.icon === 'play' || entry.icon === 'lock')
    skillHeading ||= Boolean(level)
    entries.push({ title: level ? level[2]! : title, checked: Boolean(level?.[1]), icon: level ? undefined : CHOICE_ICONS[title], separated: first, run: () => void openManage(item, title) })
  }
  const files: MenuEntry[] = []
  if (item.kind !== 'mcpServer' && item.kind !== 'plugin') files.push({ title: 'Open in editor', icon: 'edit', run: () => void openFile(item.id) })
  if (item.kind !== 'plugin') files.push({ title: state.mac ? 'Show in Finder' : 'Show in folder', icon: 'folder', run: () => void loadout.reveal(item.id) })
  if (files[0]) files[0].separated = true
  entries.push(...files, ...commands.map((title, index): MenuEntry => ({ title, icon: 'command', separated: index === 0, run: async () => {
    if (await loadout.copyCommand(item.id, page, title)) notice(`Command copied for the ${accountName()} account. Paste it in a terminal.`)
  } })))
  if (changes.includes('Remove…')) entries.push({ title: 'Remove…', icon: 'trash', danger: true, separated: true, run: () => void openManage(item, 'Remove…') })
  openMenu(anchor, entries)
}

const runs = (item: UiItem) => (checks[item.id] ?? []).filter(finding => finding.runsCode)

const plural = (count: number, noun: string) => `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}`
/** "since you reviewed it on …", or since Loadout first saw it when nobody has. */
const sinceText = (change: UiChanged) => `since ${change.reviewed ? 'you reviewed it' : 'Loadout first saw it'}${change.since ? ` on ${new Date(change.since).toLocaleDateString()}` : ''}`

function changedChip(item: UiItem): HTMLElement[] {
  const change = changed[item.id]
  if (!change) return []
  const node = chip('Changed', 't-amber')
  node.title = change.lost ? 'Loadout cannot tell what changed' : `${plural(change.files, 'file')} changed ${sinceText(change)}`
  return [node]
}

/** What changed, file by file. Every changed file is named, also when its lines are not shown. */
function changeNodes(item: UiItem, change: UiChanges): Node[] {
  const words = { new: 'New file', changed: 'Changed', removed: 'Removed', unread: 'Could not read' }
  const nodes: Node[] = change.lost
    ? [el('p', {}, 'Loadout\'s own record of this item is damaged, so it cannot tell what changed. Read the item, then mark it as reviewed.')]
    : [el('p', {}, `${plural(change.files, 'file')} changed ${sinceText(change)}.`)]
  for (const file of change.list) {
    const hidden = file.added - file.lines.length
    nodes.push(el('div', { className: 'changed-file' }, el('b', {}, file.name), el('span', {}, `${words[file.what]}${file.added ? `, ${plural(file.added, 'new line')}` : ''}`)),
      ...file.lines.map(line => el('div', { className: 'code-line' }, el('small', {}, `line ${line.line}`), el('code', {}, line.text))),
      ...(hidden ? [el('p', { className: 'danger-text' }, `${plural(hidden, 'more new line')} not shown here. Open the file to read them.`)] : []))
  }
  const accept = action('eye', 'Mark as reviewed', async () => {
    const result = await loadout.review(item.id)
    notice(result.done ?? result.error ?? '')
    // Another item may have been opened, or the window closed, while this was saved.
    const here = accept.isConnected && dialog('details').open
    if (here) dialog('details').close()
    await recheck()
    if (here && result.error) await openDetails(item)
  })
  if (change.partly) nodes.push(el('p', { className: 'sub' }, 'Not every file could be compared.'))
  nodes.push(el('p', { className: 'sub' }, 'Loadout keeps fingerprints and not the old text, so lines that were taken out are not shown.'),
    accept)
  return nodes
}

/** Red for something that runs by itself or hides what it runs, quieter for what is ordinary for that kind of item. */
function safetyChips(item: UiItem): HTMLElement[] {
  const found = runs(item)
  const partly = (checks[item.id] ?? []).filter(finding => finding.partly)
  const titled = (node: HTMLElement, findings: UiFinding[]) => { node.title = findings.map(finding => finding.text).join('\n'); return node }
  return [
    ...(found.length ? [titled(found.some(finding => !finding.usual) ? chip('Runs code', 't-red') : chip(item.kind === 'mcpServer' ? 'Runs a program' : 'Has scripts', 't-gray'), found)] : []),
    ...(partly.length ? [titled(chip('Not fully checked', 't-gray'), partly)] : []),
  ]
}

const runsChip = (item: UiItem) => [...changedChip(item), ...safetyChips(item)]

/** What was found, each with the lines that say so. */
const findingNodes = (findings: UiFinding[]) => findings.flatMap(finding => [
  el('p', { className: finding.runsCode && !finding.usual ? 'danger-text' : 'sub' }, finding.text),
  ...(finding.lines ?? []).map(line => el('div', { className: 'code-line' },
    ...(line.file || line.line ? [el('small', {}, [line.file, line.line ? `line ${line.line}` : ''].filter(Boolean).join(', '))] : []), el('code', {}, line.text))),
])

function card(row: UiRow) {
  const { item } = row
  const text = el('div', { className: 'text' }, el('strong', {}, item.name))
  if (row.reason) text.append(el('p', { className: 'why' }, row.reason))
  else if (item.detail) text.append(el('p', { title: item.detail }, item.detail))
  const node = el('div', { className: `card${row.status !== 'active' ? ' off' : ''}${row.status === 'overridden' ? ' shadowed' : ''}` },
    tile(`k-${item.kind}`, icon(item.kind), 'large'), text)
  if (row.status !== 'active') node.append(chip(row.status[0]!.toUpperCase() + row.status.slice(1), row.status === 'disabled' ? 't-gray' : row.status === 'conflict' ? 't-red' : 'warn'))
  node.append(...runsChip(item), chip(SCOPES[item.scope.level] ?? item.scope.level, `s-${item.scope.level}`))
  if (item.access && item.access !== 'on' && item.access !== 'off') node.append(chip(item.access === 'name-only' ? 'Name only' : 'You only', 't-amber'))
  // Anything switched off gets a button that switches it back on.
  if (row.status === 'disabled' && !row.reason) {
    const turnOn = item.kind === 'plugin' ? 'Enable plugin' : item.kind === 'agent' ? 'Allow this agent'
      : item.kind === 'skill' ? 'Who can use it: On' : item.kind === 'mcpServer' && page ? 'Enable in this project' : undefined
    if (turnOn) node.append(action('play', 'Enable', () => void openManage(item, turnOn)))
  }
  if (item.copyable) node.append(iconButton('copy', item.scope.level === 'library' ? `Install ${item.name}` : `Copy, move or link ${item.name}`, () => void openCopy(item)))
  if (item.copyable && item.scope.level === 'library') {
    const bin = iconButton('trash', `Remove ${item.name} from the Library`, () => void openManage(item, 'Remove…'))
    bin.classList.add('danger')
    node.append(bin)
  }
  const more = iconButton('more', `Manage ${item.name}`, button => void openItemMenu(item, button))
  node.append(more)
  node.addEventListener('contextmenu', event => { event.preventDefault(); void openItemMenu(item, more) })
  // The whole row opens the details; its buttons keep doing their own job.
  node.classList.add('clickable')
  node.addEventListener('click', event => { if (!(event.target as Element).closest('button')) void openDetails(item) })
  return node
}

async function openDetails(item: UiItem) {
  const [about, change] = await Promise.all([loadout.details(item.id), loadout.changes(item.id)])
  if (!about) return notice('That item is no longer there. Refresh and try again.')
  const block = (title: string, ...nodes: Node[]) => el('section', {}, el('h3', {}, title), ...nodes)
  const row = (label: string, value: string) => el('div', { className: 'fact' }, el('span', {}, label), el('b', {}, value))
  const nodes: Node[] = [el('div', { className: 'about' }, tile(`k-${item.kind}`, icon(item.kind), 'large'),
    el('div', {}, el('h2', {}, item.name), el('p', { className: 'sub' }, `${NOUNS[item.kind]} · ${SCOPES[item.scope.level]}`)))]
  if (change) nodes.push(block('What changed', ...changeNodes(item, change)))
  const found = checks[item.id] ?? []
  if (found.length) {
    nodes.push(block('What it can run', ...findingNodes(found),
      el('p', { className: 'sub' }, 'Loadout read the files and ran nothing. It looks for known patterns, so it can miss things.')))
  }
  const says = block('What it says', el('p', {}, about.description))
  if (about.path && item.kind !== 'plugin') says.append(el('p', { className: 'sub' }, short(about.path)), action('note', 'Show file', () => void loadout.reveal(item.id)))
  nodes.push(says)
  const from = about.source
  if (from) {
    nodes.push(block('Source', el('p', {}, from.origin), ...from.facts.map(([label, value]) => row(label, value)),
      ...from.links.map((link, index) => el('button', { className: 'link', onclick: () => void loadout.link(index) }, `${link.title}: ${link.url.replace('https://', '')}`))))
  }
  const size = about.footprint
  nodes.push(block('Room in the context window', ...(size ? [
    row('Always loaded', `about ${size.always.toLocaleString()} tokens`),
    ...(size.whenUsed ? [row('When used', `about ${size.whenUsed.toLocaleString()} tokens`)] : []),
    el('p', { className: 'sub' }, `${size.note ? `${size.note} ` : ''}Estimated from the size of the text.`),
  ] : [el('p', { className: 'sub' }, 'Not counted for this item.')])))
  byId('details-body').replaceChildren(...nodes)
  ;(byId('details') as HTMLDialogElement).showModal()
  byId('details-done').focus()
}

/** The window every switch and removal goes through: what will change, then apply. */
let confirming: number | undefined
async function openManage(item: UiItem, title: string) {
  closeMenu()
  const result = await loadout.manage(item.id, page, title)
  if (result.planId === undefined) return notice(result.error ?? 'Nothing to change.')
  confirming = result.planId
  const removing = title === 'Remove…'
  const level = /Who can use it: (.+)$/.exec(title)?.[1]
  const questions: Record<string, string> = {
    'Disable plugin': `Turn off ${item.name}?`, 'Enable plugin': `Turn on ${item.name}?`,
    'Block this agent': `Block the ${item.name} agent?`, 'Allow this agent': `Allow the ${item.name} agent?`,
    'Disable in this project': `Turn off ${item.name} for this project?`, 'Enable in this project': `Turn on ${item.name} for this project?`,
    'Disable in every project': `Turn off ${item.name} in every project?`, 'Enable in every project': `Turn on ${item.name} in every project?`,
  }
  byId('confirm-title').textContent = removing ? `Remove ${item.name}?` : level ? `Set ${item.name} to “${level}”?` : questions[title] ?? result.summary!
  byId('confirm-icon').className = `tile large ${removing ? 't-red' : 't-indigo'}`
  byId('confirm-icon').replaceChildren(icon(removing ? 'trash' : 'bolt'))
  byId('confirm-body').replaceChildren(...planNodes(result))
  const apply = byId('confirm-apply') as HTMLButtonElement
  apply.textContent = removing ? 'Remove' : 'Apply'
  apply.className = removing ? 'button danger' : 'button primary'
  apply.disabled = false
  dialog('confirm').showModal()
}

async function applyConfirm() {
  if (confirming === undefined) return
  ;(byId('confirm-apply') as HTMLButtonElement).disabled = true
  const result = await loadout.apply(confirming)
  notice(result.done ?? result.error ?? '')
  dialog('confirm').close()
  await reload(state.current)
}
