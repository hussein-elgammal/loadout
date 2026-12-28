// Looking at an item or a project: opening it, its details, and commands to copy. Nothing here changes one of its files.
import { clipboard, ipcMain, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { claudeCommand } from '../core/commands'
import { details } from '../core/details'
import { mayLaunch } from '../core/paths'
import { findItem, session } from './state'
import { openTerminal } from './terminal'

/** The document a person would edit. MCP servers and plugins live in shared state files, so they have none. */
function editable(id: unknown): string | undefined {
  const note = session.listedNotes.get(String(id)) ?? session.listedToolFiles.get(String(id))
  if (note) return note
  const item = findItem(id)
  if (!item || item.kind === 'mcpServer' || item.kind === 'plugin') return undefined
  return item.kind === 'skill' ? path.join(item.path, 'SKILL.md') : item.path
}

/** Commands the person pastes into a terminal. Loadout never runs them. */
function commandsFor(id: unknown, project: unknown): [string, string][] {
  const item = findItem(id)
  if (!item || !session.account) return []
  const where = item.scope.level === 'user' ? session.snapshot?.projects.find(entry => entry.path === project)?.path : item.scope.project
  const list: [string, string[], string?][] = []
  if (item.kind === 'plugin') {
    const key = item.detail?.split(' · ')[0] ? `${item.name}@${item.detail.split(' · ')[0]}` : item.name
    list.push(['Copy update command', ['plugin', 'update', key]], ['Copy uninstall command', ['plugin', 'uninstall', key]])
  }
  if (item.kind === 'mcpServer') {
    list.push(['Copy command to check the connection', ['mcp', 'get', item.name], where])
    if (item.remote) list.push(['Copy command to sign in', ['mcp', 'login', item.name], where], ['Copy command to sign out', ['mcp', 'logout', item.name], where])
  }
  return list.flatMap(([title, args, dir]) => {
    const command = claudeCommand(args, session.account!, process.platform, dir)
    return command ? [[title, command] as [string, string]] : []
  })
}

function showFolder(folder: string) {
  let real = folder
  try { real = fs.realpathSync(folder) } catch { return }
  if (mayLaunch(real, process.platform)) shell.showItemInFolder(folder)
  else void shell.openPath(real)
}

export function register() {
  ipcMain.handle('reveal', (_event, id: unknown) => {
    const item = findItem(id)
    if (item) shell.showItemInFolder(item.path)
  })

  // Opens in the computer's default app for Markdown.
  ipcMain.handle('open', async (_event, id: unknown): Promise<string> => {
    const file = editable(id)
    if (!file) return 'That file is no longer there. Refresh and try again.'
    let real: string
    try { real = fs.realpathSync(file) } catch { return 'That file is no longer there. Refresh and try again.' }
    // Never hand anything but a Markdown document to the system, even through a link.
    if (path.extname(real).toLowerCase() !== '.md') return 'That is not a Markdown file, so Loadout will not open it.'
    return shell.openPath(real)
  })

  ipcMain.handle('commands', (_event, id: unknown, project: unknown) => commandsFor(id, project).map(([title]) => title))
  ipcMain.handle('copy-command', (_event, id: unknown, project: unknown, title: unknown): boolean => {
    const found = commandsFor(id, project).find(([name]) => name === title)
    if (found) clipboard.writeText(found[1])
    return Boolean(found)
  })

  ipcMain.handle('details', (_event, id: unknown) => {
    const item = findItem(id)
    if (!item) return undefined
    const about = details(item)
    session.listedLinks = about.source?.links.map(link => link.url) ?? []
    return about
  })
  // What changed in an item since it was last reviewed, and the person's word that they have looked at it.
  ipcMain.handle('changes', (_event, id: unknown) => {
    const item = findItem(id)
    return item && session.reviewed.show(item)
  })
  ipcMain.handle('review', (_event, id: unknown) => {
    const item = findItem(id)
    return item ? session.reviewed.accept(item) : { error: 'That item is no longer there. Refresh and try again.' }
  })
  ipcMain.handle('link', (_event, index: unknown) => {
    const url = typeof index === 'number' ? session.listedLinks[index] : undefined
    if (url?.startsWith('https://')) void shell.openExternal(url)
  })

  ipcMain.handle('project-folder', async (_event, project: unknown, what: unknown) => {
    const found = session.snapshot?.projects.find(entry => entry.path === project && entry.exists && entry.scanned)
    if (!found) return false
    if (what === 'copy') clipboard.writeText(found.path)
    else if (what === 'terminal') return openTerminal(found.path)
    else showFolder(found.path)
    return true
  })

  ipcMain.handle('resume', (_event, id: unknown): boolean => {
    const past = session.listedSessions.get(String(id))
    if (!past || !session.account) return false
    const command = claudeCommand(['--resume', past.id], session.account, process.platform, past.cwd)
    if (command) clipboard.writeText(command)
    return Boolean(command)
  })
}
