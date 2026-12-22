// The Library page, and importing into it.

function renderLibrary() {
  heading('Library', 'Kept aside. Claude Code does not load anything here until you install it.', tile('t-violet', icon('box'), 'hero'))
  byId('kinds').replaceChildren()
  const needle = query.toLowerCase()
  const all = libraryItems()
  const shown = all.filter(item => `${item.name} ${item.detail ?? ''}`.toLowerCase().includes(needle))
  const bring = el('button', { className: 'button primary', title: 'Import skills, agents, commands or MCP servers from a folder or zip', onclick: () => {
    // The Mac picks a folder or a zip in one window. Windows and Linux cannot, so they are asked which.
    if (state.mac) void openImport('any')
    else openMenu(bring, [['From a folder…', () => void openImport('folder')], ['From a zip file…', () => void openImport('zip')]])
  } }, icon('box'), 'Import')
  byId('content').replaceChildren(
    el('div', { className: 'stats' }, bring),
    ...(shown.length ? shown.map(item => card({ item, status: 'active' }))
      : [empty(all.length ? 'Nothing matches that search.'
        : 'Your Library is empty. Press Import to add a folder or zip, or use the arrows on any item to save it here. Then install it into any project.')]))
}

let importing: { found: UiImport; chosen: Set<string>; open: Set<string>; policy: string; planId?: number } | undefined

async function openImport(kind: 'any' | 'folder' | 'zip') {
  const found = await loadout.importPick(kind)
  if (!found) return
  if (found.error || !found.candidates) return notice(found.error ?? 'Nothing to import.')
  importing = { found, open: new Set(), policy: 'fail', chosen: new Set(found.candidates.filter(candidate => !candidate.runsCode).map(candidate => candidate.id)) }
  byId('import-title').textContent = `Import from ${found.source}`
  byId('import-icon').replaceChildren(icon('box'))
  byId('import-found').textContent = `Found ${found.candidates.length} item${found.candidates.length === 1 ? '' : 's'}`
  byId('import-ignored').hidden = !found.ignored!.length
  byId('import-ignored-list').replaceChildren(...found.ignored!.map(line => el('li', {}, line)))
  input('import-ack').checked = false
  renderImportList()
  renderImportPolicy()
  dialog('import').showModal()
  byId('import-cancel').focus()
  await previewImport()
}

function renderImportPolicy() {
  segmented('import-policy', [['fail', 'Stop'], ['keepBoth', 'Keep both'], ['overwrite', 'Replace']], importing!.policy,
    value => { importing!.policy = value; renderImportPolicy(); void previewImport() })
}

/** One row per thing found: a tick, what it is, what it would run, and the text Claude would be given. */
function renderImportList() {
  if (!importing) return
  const { found, chosen, open } = importing
  const flip = (set: Set<string>, id: string) => { if (set.has(id)) set.delete(id); else set.add(id) }
  byId('import-list').replaceChildren(...found.candidates!.map(candidate => {
    const on = chosen.has(candidate.id)
    const tick = el('button', { className: 'radio', onclick: () => { flip(chosen, candidate.id); renderImportList(); void previewImport() } }, ...(on ? [icon('check')] : []))
    tick.setAttribute('aria-pressed', String(on))
    tick.setAttribute('aria-label', `Import ${candidate.name}`)
    const head = el('div', { className: 'candidate-head' }, tick, tile(`k-${candidate.kind}`, icon(candidate.kind), 'large'),
      el('span', { className: 'label' }, el('b', {}, candidate.name),
        el('small', {}, `${NOUNS[candidate.kind]}${candidate.fileCount > 1 ? ` · ${candidate.fileCount} files` : ''}`)))
    if (candidate.runsCode) head.append(chip('Runs code', 't-red'))
    if (candidate.preview) head.append(el('button', { className: 'button', onclick: () => { flip(open, candidate.id); renderImportList() } }, open.has(candidate.id) ? 'Hide' : 'Read'))
    return el('div', { className: `candidate k-${candidate.kind}${on ? ' on' : ''}` }, head,
      ...candidate.findings.map(finding => el('p', { className: finding.runsCode ? 'danger-text' : 'sub' }, finding.text)),
      ...(open.has(candidate.id) ? [el('pre', {}, candidate.preview)] : []))
  }))
}

let askedImport = 0
async function previewImport() {
  if (!importing) return
  const apply = byId('import-apply') as HTMLButtonElement
  apply.disabled = true
  apply.textContent = `Import ${importing.chosen.size} item${importing.chosen.size === 1 ? '' : 's'}`
  byId('import-confirm').hidden = !importing.found.candidates!.some(candidate => candidate.runsCode && importing!.chosen.has(candidate.id))
  const turn = ++askedImport
  if (!importing.chosen.size) {
    importing.planId = undefined
    return byId('import-preview').replaceChildren(el('p', { className: 'sub' }, 'Tick the items you want to bring in.'))
  }
  const result = await loadout.importPreview([...importing.chosen], importing.policy, input('import-ack').checked)
  if (turn !== askedImport || !importing) return
  importing.planId = result.planId
  byId('import-preview').replaceChildren(...planNodes(result))
  apply.disabled = result.planId === undefined
}

async function applyImport() {
  if (importing?.planId === undefined) return
  ;(byId('import-apply') as HTMLButtonElement).disabled = true
  const result = await loadout.apply(importing.planId)
  notice(result.done ?? result.error ?? '')
  if (result.done) dialog('import').close()
  await reload(state.current)
}
