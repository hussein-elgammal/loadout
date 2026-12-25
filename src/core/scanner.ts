import fs from 'node:fs'
import path from 'node:path'
import { discoverAccounts, isAccountFolder } from './accounts'
import type { SkillAccess, Account, Item, Kind, Project, Scope, Snapshot } from './types'
import { openRegular, isDirectory, isObject, object, readJson, type Json } from './fsutil'
import { safeDetail } from './mcp'

export interface ScanOptions {
  home: string
  account: Account
  /** Set on macOS: these folders make the system ask for permission, so they wait until the user loads them. */
  protect?: boolean
  allowed?: ReadonlySet<string>
}

const scopeKey = (scope: Scope) => (scope.project === undefined ? scope.level : `${scope.level}:${scope.project}`)

/** The same folder the Mac app uses, so both show one Library. */
export const libraryRoot = (home: string) => path.join(home, '.loadout', 'library')

export function isProtected(project: string, home: string): boolean {
  return ['Desktop', 'Documents', 'Downloads', 'Library/Mobile Documents', 'Library/CloudStorage']
    .some(folder => project === path.join(home, folder) || project.startsWith(path.join(home, folder) + path.sep))
}

function list(dir: string): string[] {
  try { return fs.readdirSync(dir).filter(name => !name.startsWith('.')).sort() } catch { return [] }
}

/** The `description:` line of the leading front-matter block. Only the first 4 KB are read. */
function description(file: string): string | undefined {
  let handle: number | undefined
  try {
    handle = openRegular(file)
    const buffer = Buffer.alloc(4096)
    const text = buffer.toString('utf8', 0, fs.readSync(handle, buffer, 0, buffer.length, 0))
    if (!text.startsWith('---')) return undefined
    for (const line of text.split(/\r?\n/).slice(1)) {
      if (line.startsWith('---')) break
      if (line.startsWith('description:')) return line.slice('description:'.length).trim().slice(0, 160) || undefined
    }
  } catch { /* unreadable: no description */ } finally {
    if (handle !== undefined) fs.closeSync(handle)
  }
  return undefined
}

export function scan({ home, account, protect = false, allowed = new Set<string>() }: ScanOptions): Snapshot {
  const snapshot: Snapshot = { items: [], projects: [], issues: [], disabledServers: {}, skillOverrides: {} }
  const seen = new Set<string>()
  const read = (file: string) => readJson(file, message => {
    if (!snapshot.issues.some(issue => issue.path === file)) snapshot.issues.push({ path: file, message })
  })
  const add = (kind: Kind, name: string, scope: Scope, file: string, extra: Partial<Item> = {}) => {
    const id = `${kind}|${scopeKey(scope)}|${name}`
    if (seen.has(id)) return
    seen.add(id)
    snapshot.items.push({ id, kind, name, scope, path: file, enabled: true, ...extra })
  }

  const addServers = (servers: unknown, scope: Scope, file: string) => {
    for (const [name, config] of Object.entries(object(servers)).sort(([a], [b]) => a.localeCompare(b))) {
      if (isObject(config)) add('mcpServer', name, scope, file, { detail: safeDetail(config), remote: typeof config.url === 'string' })
    }
  }

  const addFolder = (dir: string, scope: Scope, settings: Json) => {
    const overrides = object(settings.skillOverrides)
    const deny = object(settings.permissions).deny
    const denied = new Set(Array.isArray(deny) ? deny : [])
    for (const name of list(path.join(dir, 'skills'))) {
      const folder = path.join(dir, 'skills', name)
      const manifest = path.join(folder, 'SKILL.md')
      const value = overrides[name]
      const access = value === 'name-only' || value === 'user-invocable-only' || value === 'off' ? value : 'on'
      if (fs.existsSync(manifest)) add('skill', name, scope, folder, { detail: description(manifest), enabled: access !== 'off', access })
    }
    for (const [sub, kind] of [['agents', 'agent'], ['commands', 'command']] as const) {
      for (const file of list(path.join(dir, sub)).filter(entry => entry.endsWith('.md'))) {
        const name = file.slice(0, -3)
        const full = path.join(dir, sub, file)
        add(kind, name, scope, full, { detail: description(full), enabled: !(kind === 'agent' && denied.has(`Agent(${name})`)) })
      }
    }
  }

  const addMemory = (file: string, scope: Scope, name: string) => {
    if (fs.existsSync(file)) add('memory', name, scope, file)
  }

  /** Settings read in order; later files win per key, except skill overrides (merged) and deny rules (added up). */
  const settingsFrom = (...files: string[]): Json => {
    const merged: Json = {}
    for (const file of files) {
      for (const [key, value] of Object.entries(read(file) ?? {})) {
        if (key === 'skillOverrides') merged[key] = { ...object(merged[key]), ...object(value) }
        else if (key === 'permissions') {
          const before = object(merged[key]).deny, after = object(value).deny
          merged[key] = { ...object(merged[key]), ...object(value), deny: [...(Array.isArray(before) ? before : []), ...(Array.isArray(after) ? after : [])] }
        } else merged[key] = value
      }
    }
    return merged
  }

  // Global
  const config = account.configDirectory
  const user: Scope = { level: 'user' }
  const state = read(account.globalFile) ?? {}
  const userSettings = settingsFrom(path.join(config, 'settings.json'))
  addFolder(config, user, userSettings)
  addMemory(path.join(config, 'CLAUDE.md'), user, 'CLAUDE.md')
  addServers(state.mcpServers, user, account.globalFile)

  // Plugins
  const pluginsDir = path.join(config, 'plugins')
  const installed = object(read(path.join(pluginsDir, 'installed_plugins.json'))?.plugins)
  const enabled = object(userSettings.enabledPlugins)
  const keys = new Set([...Object.keys(installed), ...Object.keys(enabled).filter(key => enabled[key] === true)])
  for (const key of [...keys].sort()) {
    const [name = key, market] = key.split('@')
    const detail = installed[key] === undefined ? [market, 'not installed'].filter(Boolean).join(' · ') : market
    add('plugin', name, user, pluginsDir, { detail, enabled: enabled[key] === true })
  }
  for (const [key, entries] of Object.entries(installed).sort(([a], [b]) => a.localeCompare(b))) {
    const installPath = Array.isArray(entries) ? object(entries[0]).installPath : undefined
    if (enabled[key] !== true || typeof installPath !== 'string') continue
    addPluginServers(installPath, key.split('@')[0] ?? key)
  }

  function addPluginServers(installPath: string, plugin: string) {
    for (const { name, value, file } of pluginServers(installPath)) {
      add('mcpServer', `plugin:${plugin}:${name}`, user, file, { detail: `${safeDetail(value)} · from plugin ${plugin}`, remote: typeof value.url === 'string' })
    }
  }

  const library = libraryRoot(home)
  addFolder(library, { level: 'library' }, {})
  addServers(read(path.join(library, 'mcp.json'))?.mcpServers, { level: 'library' }, path.join(library, 'mcp.json'))

  // Projects known to this account
  const projects = object(state.projects)
  const accountFolders = discoverAccounts(home)
  for (const projectPath of Object.keys(projects).sort()) {
    const entry = object(projects[projectPath])
    const off = entry.disabledMcpServers
    if (Array.isArray(off) && off.length) snapshot.disabledServers[projectPath] = off.filter(name => typeof name === 'string')
    const local: Scope = { level: 'local', project: projectPath }
    const shared: Scope = { level: 'project', project: projectPath }
    const name = projectPath.split(/[\\/]/).filter(Boolean).pop() ?? projectPath
    const info: Project = { path: projectPath, name, exists: true, scanned: true, hasOwnFiles: false }
    snapshot.projects.push(info)

    if (protect && isProtected(projectPath, home) && !allowed.has(projectPath)) {
      info.scanned = false // not even an existence check: that would already read a guarded folder
      addServers(entry.mcpServers, local, account.globalFile)
      continue
    }
    info.exists = isDirectory(projectPath)
    info.hasOwnFiles = ['.claude', 'CLAUDE.md', 'CLAUDE.local.md', '.mcp.json'].some(file => fs.existsSync(path.join(projectPath, file)))
    if (!info.exists) continue

    const dot = path.join(projectPath, '.claude')
    // When the home folder is itself a project, its .claude is an account's Global folder, not project files.
    if (!isAccountFolder(dot, accountFolders)) {
      const settings = settingsFrom(path.join(dot, 'settings.json'), path.join(dot, 'settings.local.json'))
      const own = object(settings.skillOverrides)
      snapshot.skillOverrides[projectPath] = Object.fromEntries(Object.entries(own)
        .filter((entry): entry is [string, SkillAccess] => ['on', 'name-only', 'user-invocable-only', 'off'].includes(entry[1] as string)))
      addFolder(dot, shared, { ...settings, skillOverrides: { ...object(userSettings.skillOverrides), ...own } })
      addMemory(path.join(dot, 'CLAUDE.md'), shared, '.claude/CLAUDE.md')
    }
    addMemory(path.join(projectPath, 'CLAUDE.md'), shared, 'CLAUDE.md')
    addMemory(path.join(projectPath, 'CLAUDE.local.md'), local, 'CLAUDE.local.md')
    const mcpFile = path.join(projectPath, '.mcp.json')
    addServers(read(mcpFile)?.mcpServers, shared, mcpFile)
    addServers(entry.mcpServers, local, account.globalFile)
  }
  return snapshot
}

/** The servers a plugin brings, from its manifest and the files that names. Never from outside the plugin's own folder. */
export function pluginServers(installPath: string): { name: string; value: Json; file: string }[] {
  let root: string
  try { root = fs.realpathSync(installPath) } catch { return [] }
  const small = (file: string) => {
    try { return fs.statSync(file).size <= 2_000_000 ? readJson(file) : undefined } catch { return undefined }
  }
  const manifest = path.join(root, '.claude-plugin', 'plugin.json')
  const declared = small(manifest)?.mcpServers
  const named = (servers: Json, file: string) => Object.entries(servers).flatMap(([name, value]) => (isObject(value) ? [{ name, value, file }] : []))
  const found = isObject(declared) ? named(declared, manifest) : []
  const extra = typeof declared === 'string' ? [declared] : Array.isArray(declared) ? declared.filter(entry => typeof entry === 'string') : []
  for (const relative of ['.mcp.json', ...extra]) {
    let file: string
    try { file = fs.realpathSync(path.resolve(root, relative)) } catch { continue }
    if (!file.startsWith(root + path.sep)) continue
    const json = small(file)
    if (json) found.push(...named(json.mcpServers === undefined ? json : object(json.mcpServers), file))
  }
  return found
}
