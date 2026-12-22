// Marketplaces: only the catalog file is read, and only when its page asks for it.
import { clipboard, ipcMain, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { claudeCommand } from '../core/commands'
import { fetchCatalog, parseSource, STARTERS, type Catalog, type Source } from '../core/marketplace'
import { dataRoot, message, session } from './state'
import { runInTerminal } from './terminal'

const marketFile = () => path.join(dataRoot(), 'marketplaces.json')
const catalogs = new Map<string, Catalog>()
const sourceID = (source: Source) => `${source.owner}/${source.repo}`

function sources(): Source[] {
  try {
    const saved: unknown = JSON.parse(fs.readFileSync(marketFile(), 'utf8'))
    if (Array.isArray(saved)) return saved.flatMap(entry => parseSource(String(entry)) ?? [])
  } catch { /* nothing saved yet */ }
  return STARTERS
}

function saveSources(list: Source[]) {
  fs.mkdirSync(dataRoot(), { recursive: true })
  fs.writeFileSync(marketFile(), JSON.stringify(list.map(sourceID)))
}

/** Installing is Claude Code's job. These are the commands to paste: Global (null) and any projects that were ticked. */
function installCommands(id: unknown, plugin: unknown, destinations: unknown): { title: string; command: string }[] {
  const source = sources().find(entry => sourceID(entry) === id)
  const catalog = catalogs.get(String(id))
  const found = catalog?.plugins.find(entry => entry.name === plugin)
  if (!source || !catalog || !found || !session.account || !Array.isArray(destinations)) return []
  const wanted = [...new Set(destinations.map(entry => (typeof entry === 'string' ? entry : null)))].slice(0, 50)
  return wanted.flatMap(destination => {
    const project = destination === null ? undefined : session.snapshot?.projects.find(entry => entry.path === destination && entry.scanned && entry.exists)
    if (destination !== null && !project) return []
    const scope = project ? 'local' : 'user'
    const label = project ? project.name : 'Global'
    return [
      [`${label}: register the marketplace (skip if you did this before)`, ['plugin', 'marketplace', 'add', sourceID(source), '--scope', scope]] as const,
      [`${label}: install the plugin`, ['plugin', 'install', `${found.name}@${catalog.name}`, '--scope', scope]] as const,
    ].flatMap(([title, args]) => {
      const command = claudeCommand([...args], session.account!, process.platform, project?.path)
      return command ? [{ title, command }] : []
    })
  })
}

/** The commands, one after another, in the person's own terminal so they can watch. Stops at the first one that fails. */
async function runCommands(id: unknown, plugin: unknown, destinations: unknown): Promise<boolean> {
  const commands = installCommands(id, plugin, destinations).map(entry => entry.command)
  if (!commands.length) return false
  const script = `${commands.join(' && ')}; echo; echo 'Finished. Press Enter to close this window.'; read -r _`
  return runInTerminal(script, 'Install plugin')
}

export function register() {
  ipcMain.handle('market-sources', () => sources().map(sourceID))

  ipcMain.handle('market-add', (_event, text: unknown) => {
    const source = parseSource(String(text))
    if (!source) return { error: 'Use a GitHub address like owner/repo or https://github.com/owner/repo.' }
    const list = sources()
    if (!list.some(entry => sourceID(entry).toLowerCase() === sourceID(source).toLowerCase())) saveSources([...list, source])
    return { id: sourceID(source) }
  })

  ipcMain.handle('market-remove', (_event, id: unknown) => {
    saveSources(sources().filter(entry => sourceID(entry) !== id))
    catalogs.delete(String(id))
  })

  ipcMain.handle('market-load', async (_event, id: unknown, force: unknown) => {
    const source = sources().find(entry => sourceID(entry) === id)
    if (!source) return { error: 'That marketplace is no longer in the list.' }
    try {
      const catalog = (force !== true && catalogs.get(sourceID(source))) || await fetchCatalog(source)
      catalogs.set(sourceID(source), catalog)
      return { catalog }
    } catch (error) { return { error: message(error) } }
  })

  ipcMain.handle('market-open', (_event, id: unknown, plugin: unknown) => {
    const source = sources().find(entry => sourceID(entry) === id)
    if (!source) return
    const page = plugin ? catalogs.get(String(id))?.plugins.find(entry => entry.name === plugin)?.homepage : `https://github.com/${sourceID(source)}`
    if (page?.startsWith('https://')) void shell.openExternal(page)
  })

  ipcMain.handle('market-commands', (_event, id: unknown, plugin: unknown, destinations: unknown) => installCommands(id, plugin, destinations))
  ipcMain.handle('market-run', (_event, id: unknown, plugin: unknown, destinations: unknown) => runCommands(id, plugin, destinations))
  ipcMain.handle('market-copy', (_event, id: unknown, plugin: unknown, project: unknown, index: unknown) => {
    const found = typeof index === 'number' ? installCommands(id, plugin, project)[index] : undefined
    if (found) clipboard.writeText(found.command)
    return Boolean(found)
  })
}
