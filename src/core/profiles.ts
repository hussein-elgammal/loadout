import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { AGENTS, type Tool } from './agents'
import { isDirectory } from './fsutil'

/**
 * A named way of starting Claude Code: which config folder, which provider and models, which kind of credential.
 * A profile never contains a secret. The file is shared with the Mac app, so the shape here is that app's shape.
 */
export interface Profile {
  id: string
  name: string
  command: string
  configDirectory?: string
  baseURL?: string
  model?: string
  opusModel?: string
  sonnetModel?: string
  haikuModel?: string
  timeoutMilliseconds?: number
  tokenKind?: 'authToken' | 'apiKey'
  extraEnvironment: Record<string, string>
}

const TEXT_FIELDS = ['configDirectory', 'baseURL', 'model', 'opusModel', 'sonnetModel', 'haikuModel'] as const
const RESERVED = new Set(['CLAUDE_CONFIG_DIR', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL'])
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/

/** Builds a profile from untrusted input, keeping only known fields. Empty optional fields are left out. */
export function readProfile(input: unknown): Profile {
  const raw = (input ?? {}) as Record<string, unknown>
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
  const profile: Profile = { id: text(raw.id) || randomUUID().toUpperCase(), name: text(raw.name), command: text(raw.command), extraEnvironment: {} }
  for (const key of TEXT_FIELDS) if (text(raw[key])) profile[key] = text(raw[key])
  if (raw.timeoutMilliseconds !== undefined && raw.timeoutMilliseconds !== null && raw.timeoutMilliseconds !== '') profile.timeoutMilliseconds = Number(raw.timeoutMilliseconds)
  if (raw.tokenKind === 'authToken' || raw.tokenKind === 'apiKey') profile.tokenKind = raw.tokenKind
  if (raw.extraEnvironment && typeof raw.extraEnvironment === 'object') {
    profile.extraEnvironment = Object.fromEntries(Object.entries(raw.extraEnvironment).map(([key, value]) => [key, String(value)]))
  }
  return profile
}

function webAddress(value: string): URL | undefined {
  try {
    const url = new URL(value)
    return url.host && !url.username && !url.password && !url.search ? url : undefined
  } catch { return undefined }
}

/** A plain-language reason why the profile cannot be turned into a safe command, or undefined when it can. */
export function problemWith(profile: Profile, home: string, tool: Tool = 'claude'): string | undefined {
  if (!/^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i.test(profile.id)) return 'This profile has an invalid id.'
  if (!profile.name || profile.name.length > 60 || CONTROL.test(profile.name)) return 'Give the profile a name of up to 60 characters.'
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(profile.command)) return 'The command name can use letters, digits, - and _, and must start with a letter.'
  const folder = profile.configDirectory
  if (folder !== undefined) {
    if (CONTROL.test(folder)) return 'The config folder cannot contain line breaks or control characters.'
    if (!path.isAbsolute(folder) || folder.split(/[\\/]/).includes('..')) return 'The config folder must be a full path without .. parts.'
    if (path.resolve(folder) === path.resolve(home, `.${tool}`)) return `That folder belongs to your default profile. Pick another one, like ~/.${tool}-acme.`
  }
  if (profile.baseURL !== undefined) {
    const url = CONTROL.test(profile.baseURL) ? undefined : webAddress(profile.baseURL)
    if (!url) return 'The base URL must be a plain web address, with no password or query in it.'
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if (!(url.protocol === 'https:' || (url.protocol === 'http:' && local))) return 'The base URL must use https (plain http is only allowed for localhost).'
  }
  if ([profile.model, profile.opusModel, profile.sonnetModel, profile.haikuModel].some(value => value !== undefined && CONTROL.test(value))) return 'A model name cannot contain line breaks or control characters.'
  const timeout = profile.timeoutMilliseconds
  if (timeout !== undefined && !(Number.isInteger(timeout) && timeout >= 1 && timeout <= 2147483647)) return 'The timeout must be a positive number of milliseconds.'
  for (const [key, value] of Object.entries(profile.extraEnvironment)) {
    if (!/^[A-Z_][A-Z0-9_]*$/.test(key)) return `${key} is not a valid variable name. Use capital letters, digits and _.`
    if (RESERVED.has(key)) return `${key} has its own field.`
    if (/TOKEN|KEY|SECRET|PASSWORD|CREDENTIAL|AUTH/.test(key)) return `${key} looks like a credential. Credentials are never saved in a profile.`
    if (CONTROL.test(value)) return `${key} cannot contain line breaks or control characters.`
    if (/^([a-z][a-z0-9+.-]*:\/\/)?[^/@\s:]+:[^/@\s]+@/i.test(value)) return `${key} has a password in it. Credentials are never saved in a profile.`
  }
  return undefined
}

const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

/** The folder offered for a new profile with this name. */
export const suggestedFolder = (name: string, tool: Tool) => `~/.${tool}-${slugOf(name) || 'acme'}`

export function suggestedCommand(name: string, tool: Tool = 'claude'): string {
  const slug = slugOf(name)
  return `${tool}-${slug}`.slice(0, 40).replace(/-+$/, '') + (slug ? '' : '-new')
}

/** Saved profiles, in the file the Mac app also uses. */
export class ProfileStore {
  readonly file: string
  constructor(home: string, tool: Tool = 'claude') { this.file = path.join(home, '.loadout', AGENTS[tool].file) }

  /** Throws when the file exists but cannot be understood, so that nobody saves over it. */
  load(): Profile[] {
    let data: string
    try { data = fs.readFileSync(this.file, 'utf8') } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw new Error(`Could not read ${this.file}.`)
    }
    try {
      const saved = JSON.parse(data) as { version?: unknown; profiles?: unknown }
      if (saved.version === 1 && Array.isArray(saved.profiles)) return saved.profiles.map(readProfile)
    } catch { /* reported below */ }
    throw new Error(`${this.file} is not a profiles file Loadout understands, so it was left alone.`)
  }

  private write(profiles: Profile[]) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 })
    const temporary = `${this.file}.${process.pid}.tmp`
    fs.writeFileSync(temporary, JSON.stringify({ profiles, version: 1 }, null, 2), { mode: 0o600 })
    fs.renameSync(temporary, this.file)
  }

  /** Adds the profile, or replaces the one with the same id. */
  save(profile: Profile) {
    const all = this.load()
    if (all.some(other => other.id !== profile.id && other.command === profile.command)) throw new Error(`Another profile already uses the command ${profile.command}.`)
    const index = all.findIndex(other => other.id === profile.id)
    if (index < 0) all.push(profile); else all[index] = profile
    this.write(all)
  }

  remove(id: string) { this.write(this.load().filter(profile => profile.id !== id)) }
}

export interface FoundSetup { folder: string; name: string; projects: number }

/** `~/.claude-*` folders holding a Claude account that is not in the list yet. Folders pointed at another provider are skipped. Read-only. */
export function findSetups(home: string, saved: Profile[], tool: Tool = 'claude'): FoundSetup[] {
  let names: string[] = []
  try { names = fs.readdirSync(home) } catch { return [] }
  const used = new Set(saved.flatMap(profile => (profile.configDirectory ? [path.resolve(profile.configDirectory)] : [])))
  return names.filter(name => name.startsWith(`.${tool}-`)).sort().flatMap((entry): FoundSetup[] => {
    const folder = path.join(home, entry)
    if (!isDirectory(folder) || used.has(path.resolve(folder))) return []
    if (!AGENTS[tool].markers.some(name => fs.existsSync(path.join(folder, name)))) return []
    try {
      const env = (JSON.parse(fs.readFileSync(path.join(folder, 'settings.json'), 'utf8')) as { env?: Record<string, unknown> }).env ?? {}
      if ('ANTHROPIC_BASE_URL' in env) return []
    } catch { /* no settings, or not JSON */ }
    let projects = 0
    try { projects = fs.readdirSync(path.join(folder, 'projects'), { withFileTypes: true }).filter(item => item.isDirectory()).length } catch { /* none yet */ }
    const suffix = entry.slice(tool.length + 2)
    return [{ folder, projects, name: suffix.charAt(0).toUpperCase() + suffix.slice(1) }]
  })
}

/**
 * Profile folders the person removed from Loadout. The folders stay on disk, where they would otherwise be found
 * again and put back in the switcher.
 */
export class HiddenFolders {
  private readonly file: string
  constructor(home: string) { this.file = path.join(home, '.loadout', 'hidden-profiles.json') }

  list(): Set<string> {
    try {
      const saved: unknown = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      return new Set(Array.isArray(saved) ? saved.filter((entry): entry is string => typeof entry === 'string') : [])
    } catch { return new Set() }
  }

  set(folder: string, hidden: boolean) {
    const all = this.list()
    if (hidden) all.add(path.resolve(folder)); else if (!all.delete(path.resolve(folder))) return
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 })
    fs.writeFileSync(this.file, JSON.stringify([...all], null, 2), { mode: 0o600 })
  }
}
