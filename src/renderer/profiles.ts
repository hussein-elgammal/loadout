// The Profiles page and the Add profile form.

let profileData: UiProfiles = { profiles: [], found: [] }

async function loadProfiles() {
  profileData = await loadout.profiles()
  if (view === 'profiles') renderPage()
}

function renderProfiles() {
  heading('Profiles', 'Keep personal and work apart. Each profile has its own login, sessions and history.', tile('t-amber', icon('briefcase'), 'hero'))
  byId('kinds').replaceChildren()
  const needle = query.toLowerCase()
  const fits = (...texts: (string | undefined)[]) => texts.join(' ').toLowerCase().includes(needle)
  if (profileData.error) return byId('content').replaceChildren(el('p', { className: 'empty issue' }, profileData.error))
  const account = (profile: UiProfile) => {
    const text = el('div', { className: 'text' }, el('strong', {}, profile.name), el('p', {}, `${profile.command} · ${profile.configDirectory ? short(profile.configDirectory) : `~/.${profile.tool}`}`))
    if (profile.problem) text.append(el('p', { className: 'why' }, profile.problem))
    const node = el('div', { className: 'card' }, tile('t-amber', icon('briefcase'), 'large'), text)
    if (profile.commands.length) node.append(action('play', 'Get command…', () => openLaunch(profile)))
    node.append(action('note', 'Edit', () => openProfileForm(profile)))
    let armed = false
    const remove = action('tool', 'Remove', async () => {
      if (!armed) { armed = true; remove.classList.add('danger'); remove.lastChild!.textContent = 'Remove from Loadout?'; return }
      const result = await loadout.profileRemove(profile.tool, profile.id)
      notice(result.done ?? result.error ?? '')
      await reload(state.current)
      await loadProfiles()
    })
    node.append(remove)
    return node
  }
  const sections = agents.flatMap(({ id: tool, title }) => {
    const usual = fits('default', tool) ? [el('div', { className: 'card' }, tile('t-amber', icon('briefcase'), 'large'),
      el('div', { className: 'text' }, el('strong', {}, 'Default'), el('p', {}, `${tool} · ~/.${tool}`)))] : []
    const saved = profileData.profiles.filter(profile => profile.tool === tool && fits(profile.name, profile.command)).map(account)
    return usual.length || saved.length ? [el('h3', { className: 'category' }, title), ...usual, ...saved] : []
  })
  const found = profileData.found.filter(setup => fits(setup.name, setup.folder)).map(setup => {
    const detail = setup.tool !== 'claude' ? `${agentOf(setup.tool).title} folder` : setup.projects ? `Sessions in ${setup.projects} ${setup.projects === 1 ? 'project' : 'projects'}` : 'No sessions yet'
    return el('div', { className: 'card' }, tile('t-gray', icon('briefcase'), 'large'),
      el('div', { className: 'text' }, el('strong', {}, short(setup.folder)), el('p', {}, detail)),
      action('box', 'Add', async () => {
        const result = await loadout.accountAdd({ tool: setup.tool, name: setup.name, folder: setup.folder })
        notice(result.done ?? result.error ?? '')
        await reload(state.current)
        await loadProfiles()
      }))
  })
  byId('content').replaceChildren(el('div', { className: 'stats' }, action('box', 'Add profile', () => openProfileForm())),
    ...sections,
    ...(!sections.length && !found.length ? [empty('No profile matches that search.')] : []),
    ...(found.length ? [el('h3', { className: 'category' }, 'Found on this computer'), ...found] : []))
  for (const button of byId('content').querySelectorAll('.button')) button.classList.add('profile-button')
}

function openLaunch(profile: UiProfile) {
  byId('launch-title').textContent = `Start ${profile.name}`
  byId('launch-commands').replaceChildren(...profile.commands.map((entry, index) => el('section', {}, el('h3', {}, entry.title), el('pre', {}, entry.command),
    ...(entry.note ? [el('p', { className: 'sub' }, entry.note)] : []),
    action('copy', 'Copy', async () => { if (await loadout.profileCopy(profile.tool, profile.id, index)) notice('Command copied.') }))))
  dialog('launch').showModal()
}

let editing: string | undefined
let accountTool: UiAccountTool = 'claude', signInMethod = 'plan', folderTouched = false

/** The agents that can have profiles, as main describes them. */
let agents: UiAgent[] = []
const agentOf = (id: UiAccountTool) => agents.find(agent => agent.id === id)!

const profileField = (name: string) => (byId('profile-form') as HTMLFormElement).elements.namedItem(name) as HTMLInputElement

function refreshAccountForm() {
  const agent = agentOf(accountTool)
  const choices = (entries: { id: string; title: string }[], selected: string, pick: (value: string) => void) => entries.map(({ id, title }) => {
    const button = el('button', { type: 'button', className: 'button', onclick: () => { pick(id); refreshAccountForm() } }, title)
    button.setAttribute('aria-pressed', String(id === selected))
    return button
  })
  byId('profile-tools').replaceChildren(...choices(agents, accountTool, value => {
    accountTool = value
    signInMethod = agentOf(value).methods[0]!.id
  }))
  byId('profile-tools-box').hidden = agents.length < 2 // one agent: nothing to choose
  byId('profile-methods').replaceChildren(...choices(agent.methods, signInMethod, value => { signInMethod = value }))
  if (!editing) byId('profile-title').textContent = `Add a ${agent.title} profile`
  byId('profile-sub').textContent = `A profile is its own ${agent.title} folder, so its login, sessions and history stay apart from the others.`
  byId('profile-method-note').textContent = agent.methods.find(method => method.id === signInMethod)!.note
  void showDraft()
}

let askedDraft = 0
/** Fills in the suggested folder and the command that will run. */
async function showDraft() {
  const turn = ++askedDraft
  const draft = await loadout.profileDraft(accountTool, profileField('name').value, editing || folderTouched ? profileField('folder').value : null, signInMethod)
  if (turn !== askedDraft) return
  if (!editing && !folderTouched) profileField('folder').value = draft.folder
  profileField('folder').placeholder = draft.placeholder
  byId('profile-runs').textContent = draft.command
}

function openProfileForm(account?: UiProfile) {
  editing = account?.id
  folderTouched = false
  accountTool = account?.tool ?? 'claude'
  signInMethod = agentOf(accountTool).methods[0]!.id
  byId('profile-icon').replaceChildren(icon('briefcase'))
  profileField('name').value = account?.name ?? ''
  profileField('folder').value = ''
  if (account) byId('profile-title').textContent = `Edit ${account.name}`
  byId('profile-submit').textContent = account ? 'Save' : 'Sign in with browser'
  for (const id of ['profile-tools-box', 'profile-folder', 'profile-methods-box', 'profile-runs-box']) byId(id).hidden = Boolean(account)
  byId('profile-error').textContent = ''
  refreshAccountForm()
  dialog('profile').showModal()
}

async function saveProfile(event: Event) {
  event.preventDefault()
  if (!editing) await showDraft() // Enter can arrive before the suggested folder for the last keystroke has
  const name = profileField('name').value
  const result = editing ? await loadout.profileEdit(accountTool, editing, name)
    : await loadout.accountAdd({ tool: accountTool, name, folder: profileField('folder').value, method: signInMethod })
  if (!result.done) { byId('profile-error').textContent = result.error ?? ''; return }
  dialog('profile').close()
  notice(result.done)
  await reload(state.current)
  await loadProfiles()
}
