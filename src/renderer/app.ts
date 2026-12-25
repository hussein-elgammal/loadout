// Loaded last, and the only file that does anything on load: wires up the window and starts it.

byId('refresh').append(icon('refresh'))
byId('search-icon').append(icon('search'))
document.addEventListener('pointerdown', event => { const target = event.target as Element; if (!target.closest('.menu') && !menuAnchor?.contains(target)) closeMenu() })
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeMenu() })
window.addEventListener('blur', closeMenu)
byId('search').addEventListener('input', event => { query = (event.target as HTMLInputElement).value; renderPage() })
byId('refresh').addEventListener('click', () => void reload(state.current))
byId('notice').addEventListener('click', () => (byId('notice').hidden = true))
byId('copy-search').addEventListener('input', renderPlaces)
byId('copy-allow').addEventListener('change', () => void preview())
byId('details-done').addEventListener('click', () => dialog('details').close())
byId('copy-cancel').addEventListener('click', () => dialog('copy').close())
byId('copy-apply').addEventListener('click', () => void applyCopy())
byId('where-done').addEventListener('click', () => dialog('where').close())
byId('confirm-cancel').addEventListener('click', () => dialog('confirm').close())
byId('confirm-apply').addEventListener('click', () => void applyConfirm())
byId('import-cancel').addEventListener('click', () => dialog('import').close())
byId('import-apply').addEventListener('click', () => void applyImport())
byId('import-ack').addEventListener('change', () => void previewImport())
// Escape closes it too: the staged copy is dropped either way.
dialog('import').addEventListener('close', () => { importing = undefined; void loadout.importClose() })
byId('profile-form').addEventListener('submit', event => void saveProfile(event))
byId('profile-form').addEventListener('input', event => { if ((event.target as HTMLInputElement).name === 'folder') folderTouched = true; refreshAccountForm() })
byId('profile-choose').addEventListener('click', async () => {
  const folder = await loadout.accountFolder()
  if (!folder) return
  profileField('folder').value = short(folder)
  folderTouched = true
  refreshAccountForm()
})
byId('profile-cancel').addEventListener('click', () => dialog('profile').close())
byId('launch-done').addEventListener('click', () => dialog('launch').close())
byId('install-done').addEventListener('click', () => dialog('install').close())
byId('add-cancel').addEventListener('click', () => dialog('add').close())
byId('add-form').addEventListener('submit', async event => {
  event.preventDefault()
  const result = await loadout.marketAdd(input('add-text').value)
  if (!result.id) { byId('add-error').textContent = result.error ?? ''; return }
  dialog('add').close()
  market.selected = result.id
  market.states.delete(result.id)
  await openMarket()
})

const APPEARANCES: Record<string, [string, string]> = { system: ['Match the system', 'monitor'], light: ['Light', 'sun'], dark: ['Dark', 'moon'] }
let appearance = 'system'
function showAppearance(value: string) {
  appearance = value
  byId('appearance').replaceChildren(icon(APPEARANCES[value]![1]))
}
byId('appearance').addEventListener('click', () => openMenu(byId('appearance'), Object.entries(APPEARANCES).map(([value, [title]]): [string, () => void] =>
  [`${value === appearance ? '✓ ' : ''}${title}`, async () => showAppearance(await loadout.appearance(value))])))
void loadout.appearance(null).then(showAppearance)

/** Re-reads and redraws only when something shown is different, so the page does not jump while you use it. */
async function refreshQuietly() {
  if (!state || document.querySelector('dialog[open], .menu')) return
  // Tools too: a profile folder can be made or deleted outside the app.
  const [next, nextTools] = await Promise.all([loadout.load(state.current), loadout.tools()])
  if (JSON.stringify([next, nextTools]) === JSON.stringify([state, tools])) return recheck()
  state = next
  tools = nextTools
  if (page && !state.projects.some(project => project.path === page)) page = null
  render()
  await recheck()
}
loadout.onChanged(() => void refreshQuietly())
window.addEventListener('focus', () => void refreshQuietly())
void loadout.agents().then(list => { agents = list; return reload(null) })
