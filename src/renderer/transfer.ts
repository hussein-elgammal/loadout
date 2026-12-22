// Copying, moving or linking an item to another place.

let copying: { item: UiItem; places: UiDestination[]; key?: string; operation: string; policy: string; planId?: number } | undefined

async function openCopy(item: UiItem) {
  closeMenu()
  copying = { item, places: await loadout.destinations(item.id), operation: 'copy', policy: 'fail' }
  const fromLibrary = item.scope.level === 'library'
  byId('copy-title').textContent = item.name
  byId('copy-sub').textContent = `${NOUNS[item.kind]} · ${fromLibrary ? 'in the Library' : `now in ${SCOPES[item.scope.level]}`}`
  byId('copy-icon').className = `tile large k-${item.kind}`
  byId('copy-icon').replaceChildren(icon(item.kind))
  dialog('copy').className = `sheet k-${item.kind}`
  input('copy-search').value = ''
  input('copy-allow').checked = false
  renderPlaces()
  renderOperations()
  renderPolicy()
  void preview()
  dialog('copy').showModal()
  input('copy-search').focus() // otherwise the scrolling body takes the focus ring
}

function renderPolicy() {
  if (!copying) return
  segmented('copy-policy', [['fail', 'Stop'], ['keepBoth', 'Keep both'], ['overwrite', 'Replace']], copying.policy,
    value => { copying!.policy = value; renderPolicy(); void preview() })
  byId('copy-policy-note').textContent = copying.policy === 'overwrite' ? 'The replaced version is saved and can be restored from History.' : ''
}

function renderOperations() {
  if (!copying) return
  const fromLibrary = copying.item.scope.level === 'library'
  const allowed = copying.places.find(place => place.key === copying!.key)?.operations
    ?? ['copy', ...(fromLibrary ? [] : ['move']), ...(copying.item.kind === 'skill' ? ['link'] : [])]
  if (!allowed.includes(copying.operation)) copying.operation = 'copy'
  const names: Record<string, string> = fromLibrary ? { copy: 'Install a copy', link: 'Install as link' } : { copy: 'Copy', move: 'Move', link: 'Link' }
  const symbols: Record<string, string> = { copy: 'note', move: 'move', link: 'link' }
  segmented('copy-operations', allowed.map(value => [value, names[value]!, symbols[value]]), copying.operation,
    value => { copying!.operation = value; renderOperations(); void preview() })
  byId('copy-note').textContent = copying.operation === 'link' ? 'A link keeps one real copy. Edits show up everywhere it is linked, and removing the original breaks the links.' : ''
  byId('copy-apply').textContent = copying.operation === 'move' ? 'Move' : copying.operation === 'link' ? 'Link' : fromLibrary ? 'Install' : 'Copy'
}

const PLACES: Record<string, [string, string]> = { user: ['globe', 's-user'], project: ['folder', 's-project'], local: ['lock', 's-local'], library: ['box', 's-library'] }

function renderPlaces() {
  if (!copying) return
  const needle = input('copy-search').value.toLowerCase()
  const shown = copying.places.filter(place => `${place.title} ${place.detail}`.toLowerCase().includes(needle))
  const nodes: Node[] = []
  let group = ''
  for (const place of shown) {
    if (place.group !== group) nodes.push(el('h4', {}, (group = place.group)))
    const [symbol, tint] = place.work ? ['briefcase', 't-teal'] : PLACES[place.level]!
    const on = copying.key === place.key
    const button = el('button', { className: tint, title: short(place.detail), onclick: () => { copying!.key = place.key; input('copy-allow').checked = false; renderPlaces(); renderOperations(); void preview() } },
      tile(tint!, icon(symbol!)), el('span', { className: 'label' }, el('b', {}, place.level === 'local' ? `${place.title} · private` : place.title), el('small', {}, place.hint)),
      el('span', { className: 'radio' }, ...(on ? [icon('check')] : [])))
    button.setAttribute('aria-pressed', String(on))
    nodes.push(button)
  }
  byId('copy-list').replaceChildren(...(nodes.length ? nodes : [el('p', { className: 'sub' }, 'Nothing matches that search.')]))
}

let asked = 0
async function preview() {
  const apply = byId('copy-apply') as HTMLButtonElement
  apply.disabled = true
  byId('copy-secrets').hidden = !input('copy-allow').checked
  const turn = ++asked // before anything returns: an answer that is still on its way is out of date now
  const mine = copying
  if (!mine?.key) return byId('copy-preview').replaceChildren(el('p', { className: 'sub' }, 'Pick a destination to see exactly which files change.'))
  const result = await loadout.preview(mine.item.id, mine.key, mine.operation, mine.policy, input('copy-allow').checked)
  if (turn !== asked || copying !== mine) return // a newer choice was made meanwhile
  copying.planId = result.planId
  if (result.needsSecrets) byId('copy-secrets').hidden = false
  byId('copy-preview').replaceChildren(...planNodes(result))
  apply.disabled = result.planId === undefined
}

async function applyCopy() {
  if (copying?.planId === undefined) return
  ;(byId('copy-apply') as HTMLButtonElement).disabled = true
  const result = await loadout.apply(copying.planId)
  notice(result.done ?? result.error ?? '')
  if (result.done) dialog('copy').close()
  await reload(state.current)
}
