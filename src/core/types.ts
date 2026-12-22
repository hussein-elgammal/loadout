export const KINDS = ['skill', 'agent', 'command', 'mcpServer', 'plugin', 'memory'] as const
export type Kind = (typeof KINDS)[number]

/**
 * `user` is Global, `project` is shared with the repository, `local` is private to this machine for one project,
 * `library` is Loadout's own shelf, which Claude Code never loads.
 */
export type Scope = { level: 'user' | 'library'; project?: undefined } | { level: 'project' | 'local'; project: string }

export type SkillAccess = 'on' | 'name-only' | 'user-invocable-only' | 'off'

export interface Item {
  id: string
  kind: Kind
  name: string
  scope: Scope
  /** File or folder behind the item. */
  path: string
  /** Safe to display: never env values, headers or arguments. */
  detail?: string
  enabled: boolean
  /** Skills only: the `skillOverrides` value in effect. */
  access?: SkillAccess
  /** MCP servers only: reached by URL, so it may need a sign-in. */
  remote?: boolean
}

export interface Project {
  path: string
  name: string
  exists: boolean
  /** False for a macOS-protected folder that has not been loaded. */
  scanned: boolean
  hasOwnFiles: boolean
}

export interface Snapshot {
  items: Item[]
  projects: Project[]
  issues: { path: string; message: string }[]
  /** Project path to the MCP servers switched off there. */
  disabledServers: Record<string, string[]>
  /** Project path to the `skillOverrides` its own settings set. They apply to a Global skill of that name too. */
  skillOverrides: Record<string, Record<string, SkillAccess>>
}

export interface Row {
  item: Item
  status: 'active' | 'disabled' | 'overridden' | 'conflict'
  reason?: string
}

/** One Claude Code setup: the standard `~/.claude`, or a `~/.claude-*` folder used with CLAUDE_CONFIG_DIR. */
export interface Account {
  name: string
  /** undefined for the standard setup. */
  folder?: string
  configDirectory: string
  globalFile: string
}
