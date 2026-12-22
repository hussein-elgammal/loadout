// Switching a plugin, skill, agent or server on or off. planner.ts is copying, moving and removing them.
import fs from 'node:fs'
import path from 'node:path'
import { isAccountFolder } from './accounts'
import { hashJson } from './hash'
import { memberText } from './json-edit'
import type { Change, Plan } from './planner'
import type { Account, Item, SkillAccess } from './types'

export type AccessAction =
  | { type: 'plugin'; enabled: boolean }
  | { type: 'skill'; level: SkillAccess }
  | { type: 'agent'; allowed: boolean }
  | { type: 'server'; enabled: boolean; project: string }
  | { type: 'serverEverywhere'; enabled: boolean }

export const ACCESS_TITLES: Record<SkillAccess, string> = { on: 'On', 'name-only': 'Name only', 'user-invocable-only': 'You only', off: 'Off' }

function current(file: string, objectPath: string[], key: string): string | undefined {
  if (!fs.existsSync(file)) return undefined
  return memberText(fs.readFileSync(file, 'utf8'), objectPath, key)
}

/** Adds or removes one string in a JSON array, writing the whole array back. An emptied array is removed. */
function arrayChange(file: string, root: string | undefined, objectPath: string[], key: string, entry: string, present: boolean): Change | undefined {
  const raw = current(file, objectPath, key)
  const list: unknown = raw === undefined ? [] : JSON.parse(raw)
  if (!Array.isArray(list) || !list.every(value => typeof value === 'string')) throw new Error(`${file} has something unexpected under "${key}", so it is left alone.`)
  if (list.includes(entry) === present) return undefined
  const next = present ? [...list, entry] : list.filter(value => value !== entry)
  return { type: 'member', file, root, objectPath, key, raw: next.length ? JSON.stringify(next) : undefined, previousHash: hashJson(raw) }
}

/** Switches something on or off using the setting Claude Code itself reads. */
export function planAccess(account: Account, item: Item, action: AccessAction, accounts: Account[], projects: string[]): Plan {
  /** Global: the account's settings.json. A project: its settings.local.json, which is not committed. */
  const settings = () => {
    if (item.scope.level === 'user') return { file: path.join(account.configDirectory, 'settings.json'), root: undefined }
    if (item.scope.level !== 'project') throw new Error('That setting does not exist for this place.')
    const folder = path.join(item.scope.project, '.claude')
    if (isAccountFolder(folder, accounts)) throw new Error('For this folder, that is an account\'s Global setup. Change it from its Global page.')
    return { file: path.join(folder, 'settings.local.json'), root: item.scope.project }
  }
  const plan = (summary: string, changes: (Change | undefined)[]): Plan => {
    const real = changes.filter((change): change is Change => change !== undefined)
    if (!real.length) throw new Error('Nothing to change: it is already that way.')
    const files = [...new Set(real.map(change => (change.type === 'member' ? change.file : '')))]
    return { summary, describes: `Change ${files.join(', ')}`, warnings: [], changes: real }
  }

  if (action.type === 'plugin' && item.kind === 'plugin') {
    const market = item.detail?.split(' · ')[0]
    if (!market) throw new Error('This plugin has no marketplace name, so it cannot be switched.')
    const file = path.join(account.configDirectory, 'settings.json'), key = `${item.name}@${market}`
    return plan(`${action.enabled ? 'Enable' : 'Disable'} plugin "${item.name}"`, [{
      type: 'member', file, objectPath: ['enabledPlugins'], key, raw: String(action.enabled), previousHash: hashJson(current(file, ['enabledPlugins'], key)),
    }])
  }
  if (action.type === 'skill' && item.kind === 'skill') {
    const { file, root } = settings()
    const previous = current(file, ['skillOverrides'], item.name)
    // "On" is normally the absence of an entry. When a file below this one says otherwise, it has to be said out loud.
    const below = item.scope.level === 'project'
      ? current(path.join(item.scope.project, '.claude', 'settings.json'), ['skillOverrides'], item.name)
        ?? current(path.join(account.configDirectory, 'settings.json'), ['skillOverrides'], item.name)
      : undefined
    const on = below === undefined || JSON.parse(below) === 'on' ? undefined : JSON.stringify('on')
    const raw = action.level === 'on' ? on : JSON.stringify(action.level)
    if (raw === undefined ? previous === undefined : previous !== undefined && hashJson(previous) === hashJson(raw)) throw new Error(`Nothing to change: it is already ${ACCESS_TITLES[action.level].toLowerCase()}.`)
    return plan(`Set skill "${item.name}" to ${ACCESS_TITLES[action.level].toLowerCase()}`, [{
      type: 'member', file, root, objectPath: ['skillOverrides'], key: item.name,
      raw, previousHash: hashJson(previous),
    }])
  }
  if (action.type === 'agent' && item.kind === 'agent') {
    const { file, root } = settings()
    return plan(`${action.allowed ? 'Allow' : 'Block'} agent "${item.name}"`, [arrayChange(file, root, ['permissions'], 'deny', `Agent(${item.name})`, !action.allowed)])
  }
  if (item.kind === 'mcpServer' && (action.type === 'server' || action.type === 'serverEverywhere')) {
    const one = (project: string) => arrayChange(account.globalFile, undefined, ['projects', project], 'disabledMcpServers', item.name, !action.enabled)
    const verb = action.enabled ? 'Enable' : 'Disable'
    if (action.type === 'server') return plan(`${verb} server "${item.name}" in ${path.basename(action.project)}`, [one(action.project)])
    const changes = [...new Set(projects)].sort().map(one)
    const count = changes.filter(Boolean).length
    return plan(`${verb} server "${item.name}" in ${count} project${count === 1 ? '' : 's'}. New projects are not covered.`, changes)
  }
  throw new Error('That cannot be changed for this item.')
}
