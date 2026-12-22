// The sidebar: the profile switcher, the pages, and the list of projects.

/** The other tool's profile that is picked in the switcher, or null while a Claude Code profile is. */
let activeTool: string | null = null

/** One menu with every profile of every tool. */
function profileSwitcher() {
  const tool = tools.find(entry => entry.id === activeTool)
  const account = state.accounts.find(entry => entry.folder === state.current) ?? state.accounts[0]
  const button = el('button', { className: 'switcher', title: 'Switch profile' },
    tile(tool || state.current ? 't-teal' : 't-amber', icon('briefcase')),
    el('span', { className: 'label' }, el('span', {}, tool ? tool.profile : accountName()),
      el('small', {}, `${tool ? tool.name : 'Claude Code'} · ${short(tool ? tool.folder : account?.folder ?? '~/.claude')}`)), icon('chevron'))
  button.setAttribute('aria-haspopup', 'menu')
  button.onclick = event => {
    event.stopPropagation()
    const names = [...new Set(tools.map(entry => entry.name))]
    openMenu(button, [
      { title: 'Claude Code', heading: true },
      ...state.accounts.map(entry => ({ title: entry.name, checked: !tool && entry.folder === state.current, run: () => {
        activeTool = null; showHistory = false; view = null; page = null; kind = null
        void reload(entry.folder)
      } })),
      ...names.flatMap(name => [{ title: name, heading: true, separated: true },
        ...tools.filter(entry => entry.name === name).map(entry => ({ title: entry.profile, checked: entry.id === activeTool, run: () => {
          activeTool = entry.id; void openView(entry.id)
        } }))]),
      { title: 'Manage profiles…', icon: 'briefcase', separated: true, run: () => void openView('profiles') },
    ])
  }
  return button
}

function renderSidebar() {
  if (activeTool && !tools.some(tool => tool.id === activeTool)) { if (view === activeTool) view = null; activeTool = null }
  // A folder with memories or sessions is listed even without setup files of its own, or gone from disk.
  const listed = state.projects.filter(project => !project.scanned || project.path === page || recordsOf(project.path) ||
    (project.exists && (project.hasOwnFiles || state.items.some(item => item.scope.project === project.path))))
  byId('sidebar').replaceChildren(
    el('h2', {}, 'Profile'),
    profileSwitcher(),
    navButton('Global', 'Every project of this profile', tile('s-user', icon('globe')),
      !showHistory && (activeTool ? view === activeTool : !view && page === null), () => {
        if (activeTool) return void openView(activeTool)
        showHistory = false; view = null; page = null; kind = null; void reload(state.current)
      }),
    navButton('Installed', 'Everything, and where it is', tile('t-indigo', icon('box')), view === 'installed', () => void openView('installed'), installedEverywhere().length),
    navButton('Library', 'Kept aside, not loaded', tile('t-violet', icon('box')), view === 'library', () => void openView('library'), libraryItems().length),
    navButton('Profiles', 'Personal, work, and more', tile('t-amber', icon('briefcase')), view === 'profiles', () => void openView('profiles')),
    navButton('Marketplace', 'Find plugins', tile('t-pink', icon('store')), view === 'marketplace', () => void openView('marketplace')),
    navButton('History', 'Undo changes', tile('t-teal', icon('clock')), showHistory, () => { showHistory = true; view = null; render() }, state.history.length),
    // Projects are read for Claude Code only.
    ...(activeTool ? [] : [el('h2', {}, 'Projects'),
    ...listed.map(project => withProjectMenu(project, navButton(project.name, !project.scanned ? 'In a protected folder. Click to load' : project.exists ? short(project.path) : 'Folder not found',
      avatar(project), !showHistory && page === project.path, async () => {
        showHistory = false
        view = null
        page = project.path
        kind = null
        if (project.scanned) return render()
        await loadout.allow(project.path)
        await reload(state.current)
      }, project.exists && project.scanned ? state.items.filter(item => item.scope.project === project.path).length : 0))),
    ...(unfiled().notes.length + unfiled().sessions.length
      ? [navButton('Other folders', 'Memories and sessions', tile('t-gray', icon('note')), view === 'other', () => void openView('other'))] : [])]),
  )
}

const libraryItems = () => state.items.filter(item => item.scope.level === 'library')

async function openInTerminal(path: string) {
  if (!await loadout.projectFolder(path, 'terminal')) notice('No terminal could be opened.')
}

function withProjectMenu(project: UiProject, button: HTMLButtonElement) {
  if (project.exists && project.scanned) {
    button.addEventListener('contextmenu', event => {
      event.preventDefault()
      openMenu(button, [
        ['Show in file manager', () => void loadout.projectFolder(project.path, 'open')],
        ['Open in terminal', () => void openInTerminal(project.path)],
        ['Copy path', async () => { await loadout.projectFolder(project.path, 'copy'); notice('Path copied.') }],
      ])
    })
  }
  return button
}
