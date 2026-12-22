import type { Item, Kind, Row, Snapshot } from './types'
import { KINDS } from './types'

/**
 * What Claude Code will use in one project. Each kind has its own documented rule:
 * skills: Global beats project. Agents: project beats Global. MCP: local, then project, then Global.
 * Commands: no documented winner between scopes; a skill of the same name beats a command.
 * Memory: every file is loaded. Plugins: active when enabled.
 */
const PRIORITY: Partial<Record<Kind, { order: string[]; reason: string }>> = {
  skill: { order: ['user', 'project'], reason: 'Personal skills take priority over project skills' },
  agent: { order: ['project', 'user'], reason: 'Project agents take priority over user agents' },
  mcpServer: { order: ['local', 'project', 'user'], reason: 'Narrower scope wins: local, then project, then user' },
}

const key = (item: Item) => item.name.trim().toLowerCase()
const own = (item: Item): Row => ({ item, status: item.enabled ? 'active' : 'disabled' })

export function resolve(snapshot: Snapshot, project: string): Row[] {
  const candidates = snapshot.items.filter(item => item.scope.level === 'user' || item.scope.project === project)
  const rows = KINDS.flatMap(kind => {
    const ofKind = candidates.filter(item => item.kind === kind)
    const rule = PRIORITY[kind]
    return ofKind.map((item): Row => {
      const same = ofKind.filter(other => key(other) === key(item))
      if (rule) {
        const rank = (other: Item) => rule.order.indexOf(other.scope.level)
        const winner = [...same].sort((a, b) => rank(a) - rank(b))[0]
        return winner && winner.id !== item.id ? { item, status: 'overridden', reason: rule.reason } : own(item)
      }
      if (kind === 'command') {
        if (candidates.some(other => other.kind === 'skill' && key(other) === key(item)))
          return { item, status: 'overridden', reason: 'A skill with the same name takes priority over a command' }
        if (same.length > 1) return { item, status: 'conflict', reason: 'Defined in more than one scope; Claude Code documents no winner' }
      }
      return own(item)
    })
  })
  const overrides = snapshot.skillOverrides[project] ?? {}
  const off = new Set(snapshot.disabledServers[project] ?? [])
  return rows.map((row): Row => {
    const access = overrides[row.item.name]
    if (row.item.kind !== 'skill' || row.item.scope.level !== 'user' || row.status === 'overridden' || !access) return row
    const item = { ...row.item, access, enabled: access !== 'off' }
    return item.enabled ? { item, status: 'active' } : { item, status: 'disabled', reason: "Switched off in this project's settings" }
  }).map(row => (row.item.kind === 'mcpServer' && row.status === 'active' && off.has(row.item.name) ? { item: row.item, status: 'disabled' } : row))
}
