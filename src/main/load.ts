// Reading what an account loads, and watching those folders for changes.
import { app, BrowserWindow, ipcMain } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { discoverAccounts } from '../core/accounts'
import { contextBudget } from '../core/budget'
import { checkAll } from '../core/checks'
import { SETTLED } from '../core/reviewed'
import { pluginCategories } from '../core/details'
import { canCopy } from '../core/planner'
import { resolve } from '../core/resolver'
import { scan } from '../core/scanner'
import { memoryNotes, ownersOf, sessions } from '../core/sessions'
import type { Account, Row, Snapshot } from '../core/types'
import { home, library, session, shownAccounts } from './state'
import { watcher, type Watched } from './watcher'

const allowedFile = () => path.join(app.getPath('userData'), 'allowed-folders.json')

function allowedFolders(): Set<string> {
  try { return new Set(JSON.parse(fs.readFileSync(allowedFile(), 'utf8')) as string[]) } catch { return new Set() }
}

const tellWindows = () => { for (const window of BrowserWindow.getAllWindows()) window.webContents.send('changed') }
const watch = watcher(tellWindows)
/** Looks once more at something that was still being installed. */
let settling: NodeJS.Timeout | undefined

/** What the screen is built from. Folders that were not loaded are not watched either. */
function watched(current: Account, projects: Snapshot['projects']): Watched[] {
  const kinds = (base: string) => ['', 'skills', 'agents', 'commands'].map(name => ({ folder: path.join(base, name) }))
  return [
    ...['', 'skills', 'agents', 'commands', 'plugins'].map(name => ({ folder: path.join(current.configDirectory, name), only: name ? undefined : ['settings.json', 'CLAUDE.md', 'skills', 'agents', 'commands'] })),
    { folder: path.dirname(current.globalFile), only: [path.basename(current.globalFile)] },
    ...kinds(library),
    ...projects.filter(project => project.scanned && project.exists).flatMap(project => [
      { folder: project.path, only: ['.mcp.json', 'CLAUDE.md', '.claude'] },
      ...kinds(path.join(project.path, '.claude')),
    ]),
  ]
}

/** Memory notes and past sessions of one account, each with the projects it belongs to. */
function records(current: Account, projects: string[]) {
  const notes = memoryNotes(current, projects), found = sessions(current)
  session.listedNotes = new Map(notes.map((note, index) => [`note:${index}`, note.file]))
  session.listedSessions = new Map(found.map(session => [session.id, session]))
  return {
    notes: notes.map((note, index) => ({ id: `note:${index}`, name: note.name, detail: note.description, folder: note.folder, projects: ownersOf(note.folder, undefined, projects) })),
    sessions: found.map(({ id, title, firstPrompt, lastPrompt, cwd, folder, updatedAt, bytes }) =>
      ({ id, title, firstPrompt, lastPrompt, updatedAt, bytes, folder: cwd ?? folder, projects: ownersOf(folder, cwd, projects) })),
  }
}

function load(folder: string | null) {
  session.accounts = discoverAccounts(home)
  session.account = shownAccounts().find(entry => (entry.folder ?? null) === folder) ?? session.accounts[0]!
  session.snapshot = scan({ home, account: session.account, protect: process.platform === 'darwin', allowed: allowedFolders() })
  const effective: Record<string, Row[]> = {}
  for (const project of session.snapshot.projects) {
    effective[project.path] = resolve(session.snapshot, project.path).map(row => ({ ...row, item: { ...row.item, copyable: canCopy(row.item) } }))
  }
  const current = session.account, found = session.snapshot
  const globalRows: Row[] = found.items.filter(item => item.scope.level === 'user').map(item => ({ item, status: item.enabled ? 'active' : 'disabled' }))
  const budgets: Record<string, ReturnType<typeof contextBudget>> = { '': contextBudget(current, globalRows) }
  // Folders that are not loaded or missing are not read.
  for (const project of found.projects) if (project.scanned && project.exists) budgets[project.path] = contextBudget(current, effective[project.path]!, project.path)
  watch(watched(current, found.projects))
  return {
    ...records(current, found.projects.map(project => project.path)),
    accounts: shownAccounts().map(entry => ({ name: entry.name, folder: entry.folder ?? null })),
    current: session.account.folder ?? null,
    home,
    mac: process.platform === 'darwin',
    items: session.snapshot.items.map(item => ({ ...item, copyable: canCopy(item) })),
    categories: Object.fromEntries(pluginCategories(path.join(session.account.configDirectory, 'plugins'))),
    history: session.history.list().map(({ id, summary, createdAt }) => ({ id, summary, createdAt })),
    projects: session.snapshot.projects,
    issues: session.snapshot.issues,
    effective,
    budgets,
  }
}

export function register() {
  // The window only ever passes ids and known paths; anything it sends is looked up in what was just read.
  ipcMain.handle('load', (_event, folder: unknown) => load(typeof folder === 'string' ? folder : null))

  // Asked for after the page is drawn, because it opens many more files.
  ipcMain.handle('checks', async () => {
    const items = session.snapshot?.items ?? []
    const findings = await checkAll(items), { changed, again } = await session.reviewed.check(items)
    clearTimeout(settling)
    if (again) settling = setTimeout(tellWindows, SETTLED + 1000)
    return { findings, changed }
  })

  ipcMain.handle('allow', (_event, project: unknown) => {
    if (!session.snapshot?.projects.some(entry => entry.path === project)) return
    fs.mkdirSync(path.dirname(allowedFile()), { recursive: true })
    fs.writeFileSync(allowedFile(), JSON.stringify([...allowedFolders().add(project as string)]))
  })
}
