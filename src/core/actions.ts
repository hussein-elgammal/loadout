import { ACCESS_TITLES, type AccessAction } from './access'
import { canCopy } from './planner'
import type { Item, SkillAccess, Snapshot } from './types'

export type ManageAction = AccessAction | { type: 'remove' }
export interface Choice { title: string; action: ManageAction }

/**
 * The item whose setting a switch on this row changes. A Global skill that a project has an override for is switched
 * in that project; switching it in Global would change every other project and nothing here.
 */
export function switchTarget(item: Item, snapshot: Snapshot, project?: string): Item {
  const access = project && item.kind === 'skill' && item.scope.level === 'user' ? snapshot.skillOverrides[project]?.[item.name] : undefined
  return access && project ? { ...item, access, enabled: access !== 'off', scope: { level: 'project', project } } : item
}

/** Every change the row menu offers for one item. `project` is the project page it is shown on, if any. */
export function choicesFor(item: Item, snapshot: Snapshot, project?: string): Choice[] {
  const out: Choice[] = []
  // Global and project items have a setting of their own; nothing is switched on the Library shelf.
  const switchable = item.scope.level === 'user' || item.scope.level === 'project'
  if (item.kind === 'plugin') out.push({ title: item.enabled ? 'Disable plugin' : 'Enable plugin', action: { type: 'plugin', enabled: !item.enabled } })
  if (item.kind === 'skill' && switchable) {
    const current = item.access ?? 'on'
    for (const level of Object.keys(ACCESS_TITLES) as SkillAccess[]) {
      out.push({ title: `${level === current ? '✓ ' : ''}Who can use it: ${ACCESS_TITLES[level]}`, action: { type: 'skill', level } })
    }
  }
  if (item.kind === 'agent' && switchable) out.push({ title: item.enabled ? 'Block this agent' : 'Allow this agent', action: { type: 'agent', allowed: !item.enabled } })
  if (item.kind === 'mcpServer' && item.scope.level !== 'library' && !item.name.startsWith('plugin:')) {
    if (project) {
      const off = (snapshot.disabledServers[project] ?? []).includes(item.name)
      out.push({ title: off ? 'Enable in this project' : 'Disable in this project', action: { type: 'server', enabled: off, project } })
    }
    out.push({ title: 'Disable in every project', action: { type: 'serverEverywhere', enabled: false } },
      { title: 'Enable in every project', action: { type: 'serverEverywhere', enabled: true } })
  }
  if (canCopy(item)) out.push({ title: 'Remove…', action: { type: 'remove' } })
  return out
}
