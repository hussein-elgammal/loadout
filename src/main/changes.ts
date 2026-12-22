// Everything that changes files goes through here: a plan is previewed, then applied, and can be undone.
import { ipcMain } from 'electron'
import path from 'node:path'
import { planAccess } from '../core/access'
import { isAccountFolder } from '../core/accounts'
import { choicesFor, switchTarget } from '../core/actions'
import { canCopy, canLive, changeLines, operationsFor, planRemove, planTransfer, SharedSecrets, type Destination, type Operation, type Plan } from '../core/planner'
import type { Item, Scope } from '../core/types'
import { asPolicy, findItem, library, message, session, shownAccounts } from './state'

/** The one preview waiting to be applied. It can hold server settings, so it stays in this process. */
let pending: { id: number; plan: Plan; onApplied?: () => void } | undefined
let previews = 0

/** Forgets the waiting preview, so that Apply cannot run it any more. */
export function withdraw() { pending = undefined }

/** Keeps the plan here and gives the window only its description. `onApplied` runs once it has been applied. */
export function offer(plan: Plan, onApplied?: () => void) {
  pending = { id: ++previews, plan, onApplied }
  return { planId: pending.id, summary: plan.summary, lines: changeLines(plan), warnings: plan.warnings }
}

/** Everywhere an item can go: each account's Global, the projects of the account on screen, and the Library. */
function destinations(item: Item): (Destination & { key: string; group: string; title: string; detail: string })[] {
  if (!session.snapshot || !session.account) return []
  const all = shownAccounts().map(entry => ({
    key: `global:${entry.folder ?? ''}`, group: 'Global · every project', title: `Global · ${entry.name}`,
    detail: entry.folder ?? '~/.claude', account: entry, scope: { level: 'user' } as Scope,
  }))
  const projects = session.snapshot.projects.filter(entry => entry.scanned && entry.exists)
  for (const [level, group] of [['project', 'One project · shared with its repository'], ['local', 'One project · only you']] as const) {
    all.push(...projects.map(entry => ({ key: `${level}:${entry.path}`, group, title: entry.name, detail: entry.path, account: session.account!, scope: { level, project: entry.path } as Scope })))
  }
  all.push({ key: 'library', group: 'Library · kept aside, not loaded', title: 'Library', detail: library, account: session.account, scope: { level: 'library' } })
  return all.filter(entry => {
    if (!canLive(item, entry.scope)) return false
    // Not offered for the home folder: its .claude is an account's Global.
    if (entry.scope.level === 'project' && item.kind !== 'mcpServer' && isAccountFolder(path.join(entry.scope.project, '.claude'), session.accounts)) return false
    if (entry.scope.level === 'user') return !(item.scope.level === 'user' && entry.account.configDirectory === session.account!.configDirectory)
    return !(item.scope.level === entry.scope.level && item.scope.project === entry.scope.project)
  })
}

/** The row menu's changes, by position. The list is rebuilt from what was just read, so nothing comes from the window. */
function choices(id: unknown, project: unknown) {
  const item = findItem(id)
  if (!item || !session.snapshot) return { item: undefined, list: [] }
  const where = session.snapshot.projects.find(entry => entry.path === project && entry.scanned)?.path
  const target = switchTarget(item, session.snapshot, where)
  return { item, target, list: choicesFor({ ...item, access: target.access }, session.snapshot, where) }
}

export function register() {
  ipcMain.handle('destinations', (_event, id: unknown) => {
    const item = findItem(id)
    if (!item || !canCopy(item)) return []
    return destinations(item).map(({ key, group, title, detail, scope, account: owner }) => ({
      key, group, title, detail, operations: operationsFor(item, scope), level: scope.level, work: scope.level === 'user' && Boolean(owner.folder),
      hint: { user: 'Every project of that account', project: 'Shared with this project\'s repository', local: 'Only you, only this project', library: 'A reusable shelf. Takes effect nowhere until installed' }[scope.level],
    }))
  })

  ipcMain.handle('preview', (_event, id: unknown, key: unknown, operation: unknown, policy: unknown, allowSecrets: unknown) => {
    pending = undefined
    const item = findItem(id)
    const destination = item && destinations(item).find(entry => entry.key === key)
    if (!item || !destination || !session.account) return { error: 'That item or place is no longer there. Refresh and try again.' }
    const wanted: Operation = operation === 'move' || operation === 'link' ? operation : 'copy'
    try {
      return offer(planTransfer({ operation: wanted, source: session.account, item, destination, policy: asPolicy(policy), allowSharedSecrets: allowSecrets === true, accounts: session.accounts, library }))
    } catch (error) {
      return { error: message(error), needsSecrets: error instanceof SharedSecrets }
    }
  })

  ipcMain.handle('choices', (_event, id: unknown, project: unknown) => {
    return choices(id, project).list.map(entry => entry.title)
  })

  ipcMain.handle('manage', (_event, id: unknown, project: unknown, title: unknown) => {
    pending = undefined
    const { item, target, list } = choices(id, project)
    const found = list.find(entry => entry.title === title)
    if (!item || !target || !found || !session.account || !session.snapshot) return { error: 'That item is no longer there. Refresh and try again.' }
    const projects = session.snapshot.projects.map(entry => entry.path)
    try {
      if (found.action.type !== 'remove') return offer(planAccess(session.account, found.action.type === 'skill' ? target : item, found.action, session.accounts, projects))
      const folders = [path.join(session.account.configDirectory, 'skills'), ...session.snapshot.projects.filter(entry => entry.scanned && entry.exists).map(entry => path.join(entry.path, '.claude', 'skills'))]
      return offer(planRemove(session.account, item, library, folders))
    } catch (error) {
      return { error: message(error) }
    }
  })

  ipcMain.handle('apply', (_event, planId: unknown) => {
    if (!pending || pending.id !== planId) return { error: 'Preview the change again.' }
    const { plan, onApplied } = pending
    pending = undefined
    try {
      session.history.apply(plan)
      onApplied?.()
      return { done: `${plan.summary}. Undo in History.` }
    } catch (error) { return { error: message(error) } }
  })

  ipcMain.handle('undo', (_event, id: unknown) => {
    try { session.history.undo(String(id)); return { done: 'Undone.' } } catch (error) { return { error: message(error) } }
  })
}
