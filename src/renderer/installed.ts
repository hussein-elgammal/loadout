// "Installed": every skill, agent, command, MCP server and plugin in Global and in all projects, and where each one lives.

/** Show only what is found in projects and not in Global. */
let onlyProjects = false
/** Show only what runs commands by itself. */
let onlyRuns = false
/** Show only what is different from when it was last reviewed. */
let onlyChanged = false

interface Found { kind: string; name: string; detail?: string; places: UiItem[] }

function installedEverywhere(): Found[] {
  const found = new Map<string, Found>()
  for (const item of state.items) {
    if (item.scope.level === 'library' || !TITLES[item.kind]) continue
    const key = `${item.kind}\u0000${item.name}`
    const entry = found.get(key) ?? { kind: item.kind, name: item.name, detail: item.detail, places: [] }
    entry.places.push(item)
    found.set(key, entry)
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** The first place where it runs something that is not ordinary for its kind. */
const risky = (entry: Found) => entry.places.find(place => runs(place).some(finding => !finding.usual))
/** The first place where it changed. */
const changedPlace = (entry: Found) => entry.places.find(place => changed[place.id])
const projectsOf = (entry: Found) => [...new Set(entry.places.filter(place => place.scope.project).map(place => place.scope.project!))]
const inGlobal = (entry: Found) => entry.places.some(place => place.scope.level === 'user')
const projectName = (path: string) => state.projects.find(project => project.path === path)?.name ?? short(path)

function whereText(entry: Found) {
  const count = projectsOf(entry).length
  const projects = `${count} project${count === 1 ? '' : 's'}`
  if (inGlobal(entry)) return count ? `Global and ${projects}` : 'Global only'
  return count === 1 ? `Only in ${projectName(projectsOf(entry)[0]!)}` : `Only in ${projects}`
}

/** A dialog with each place the item was found. */
function openWhere(entry: Found) {
  const body = byId('where-body')
  const places = [...entry.places].sort((a, b) => Number(b.scope.level === 'user') - Number(a.scope.level === 'user') || projectName(a.scope.project ?? '').localeCompare(projectName(b.scope.project ?? '')))
  body.replaceChildren(
    el('header', { className: 'sheet-head' }, tile(`k-${entry.kind}`, icon(entry.kind), 'large'),
      el('div', {}, el('h2', {}, entry.name), el('p', { className: 'sub' }, `${NOUNS[entry.kind]} · ${whereText(entry)}`))),
    el('div', { className: 'where-list' }, ...places.map(place => {
      const project = state.projects.find(entry => entry.path === place.scope.project)
      const row = el('div', { className: 'card' },
        project ? avatar(project, 'large') : tile(place.scope.level === 'user' ? 's-user' : 't-gray', icon(place.scope.level === 'user' ? 'globe' : 'folder'), 'large'),
        el('div', { className: 'text' }, el('strong', {}, place.scope.project ? projectName(place.scope.project) : `Global${state.accounts.length > 1 ? ` · ${accountName()}` : ''}`),
          el('p', { title: place.scope.project ?? '' }, place.scope.project ? short(place.scope.project) : 'Every project')),
        chip(SCOPES[place.scope.level] ?? place.scope.level, `s-${place.scope.level}`))
      row.append(...runsChip(place))
      if (!place.enabled) row.append(chip('Off', 't-gray'))
      row.append(action('info', 'Details', () => void openDetails(place)))
      if (place.scope.project && project?.exists) row.append(action('folder', 'Open project', () => {
        dialog('where').close(); showHistory = false; view = null; page = project.path; kind = null; render()
      }))
      return row
    })))
  dialog('where').showModal()
}

function renderInstalled() {
  const everything = installedEverywhere()
  const projectOnly = everything.filter(entry => !inGlobal(entry))
  const flagged = everything.filter(risky)
  const different = everything.filter(changedPlace)
  if (!flagged.length) onlyRuns = false
  if (!different.length) onlyChanged = false
  heading('Installed', 'Everything Claude Code can load, in Global and in each project, and where it was found.', tile('t-indigo', icon('box'), 'hero'))
  const count = (value: string) => everything.filter(entry => entry.kind === value).length
  const present = Object.keys(TITLES).filter(value => count(value) > 0)
  if (kind && !present.includes(kind)) kind = null
  const chips: [string | null, string, string, number][] = [[null, 'All', '', everything.length],
    ...present.map((value): [string, string, string, number] => [value, TITLES[value]!, `k-${value}`, count(value)])]
  const buttons = chips.map(([value, title, tint, size]) => {
    const button = el('button', { className: tint, onclick: () => { kind = value; renderPage() } }, title, el('b', {}, String(size)))
    button.setAttribute('aria-pressed', String(kind === value))
    return button
  })
  const only = el('button', { className: 's-project', title: 'Not in Global: found only inside projects', onclick: () => { onlyProjects = !onlyProjects; renderPage() } },
    'Only in projects', el('b', {}, String(projectOnly.length)))
  only.setAttribute('aria-pressed', String(onlyProjects))
  const danger = el('button', { className: 't-red', title: 'Runs commands by itself, or downloads and runs something', onclick: () => { onlyRuns = !onlyRuns; renderPage() } },
    'Runs code', el('b', {}, String(flagged.length)))
  danger.setAttribute('aria-pressed', String(onlyRuns))
  const news = el('button', { className: 't-amber', title: 'Different from when you last reviewed it, or from when Loadout first saw it', onclick: () => { onlyChanged = !onlyChanged; renderPage() } },
    'Changed', el('b', {}, String(different.length)))
  news.setAttribute('aria-pressed', String(onlyChanged))
  byId('kinds').replaceChildren(...buttons, only, ...(different.length ? [news] : []), ...(flagged.length ? [danger] : []))

  const needle = query.toLowerCase()
  const shown = everything.filter(entry => (!kind || entry.kind === kind) && (!onlyProjects || !inGlobal(entry)) && (!onlyRuns || risky(entry)) && (!onlyChanged || changedPlace(entry)) && `${entry.name} ${entry.detail ?? ''}`.toLowerCase().includes(needle))
  const sections = present.flatMap(value => {
    const rows = shown.filter(entry => entry.kind === value)
    return rows.length ? group(`installed-${value}`, `k-${value}`, TITLES[value]!, rows.length, false, () => rows.map(entry => {
      const place = risky(entry), news = changedPlace(entry)
      const text = el('div', { className: 'text' }, el('strong', {}, entry.name), el('p', {}, whereText(entry)))
      if (place) text.append(el('p', { className: 'danger-text' }, runs(place).find(finding => !finding.usual)!.text))
      const card = el('div', { className: 'card clickable', tabIndex: 0, role: 'button', onclick: event => { if (!(event.target as Element).closest('button')) openWhere(entry) } }, tile(`k-${entry.kind}`, icon(entry.kind), 'large'), text,
        ...(news ? changedChip(news) : []), ...safetyChips(place ?? entry.places.find(item => runs(item).length) ?? entry.places[0]!), chip(inGlobal(entry) ? 'Global' : 'Projects only', inGlobal(entry) ? 's-user' : 'warn'),
        ...(news ? [action('info', 'What changed', () => void openDetails(news))] : []),
        ...(place && place !== news ? [action('info', 'See why', () => void openDetails(place))] : []),
        action('eye', 'Where', () => openWhere(entry)))
      card.addEventListener('keydown', event => { if (event.key === 'Enter' && event.target === card) openWhere(entry) })
      return card
    })) : []
  })
  byId('content').replaceChildren(...(sections.length ? sections : [empty(everything.length ? 'Nothing matches that.' : 'Nothing is installed yet.')]))
}
