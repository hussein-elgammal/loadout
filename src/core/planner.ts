import fs from 'node:fs'
import path from 'node:path'
import { isAccountFolder } from './accounts'
import { isObject, isDirectory } from './fsutil'
import { hashJson, hashPath } from './hash'
import { removeMember, memberText } from './json-edit'
import { checkTree, isInside, isSafeName, realLocation } from './paths'
import { safeDetail } from './mcp'
import { redact, secretWarnings, variablesIn } from './secrets'
import type { Account, Item, Scope, SkillAccess } from './types'

export type Policy = 'fail' | 'keepBoth' | 'overwrite'
export type Operation = 'copy' | 'move' | 'link'
export interface Destination { account: Account; scope: Scope }

/** One thing on disk that will change. `root` limits where the path may lead. */
export type Change =
  | { type: 'path'; from: string; to: string; root: string; sourceHash: string; previousHash?: string }
  | { type: 'link'; target: string; to: string; root: string; previousHash?: string }
  | { type: 'remove'; path: string; root: string; hash: string }
  | { type: 'member'; file: string; root?: string; objectPath: string[]; key: string; raw?: string; previousHash?: string }

export interface Plan {
  summary: string
  /** What will happen, in words. Never contains values from a server entry. */
  describes: string
  warnings: string[]
  changes: Change[]
}

export class SharedSecrets extends Error {}

export interface Line { mark: '+' | '~' | '−'; text: string }

/** The files a plan adds (+), changes (~) or removes (−). Names and places only, never values. */
export const changeLines = (plan: Plan): Line[] => plan.changes.map(change => {
  if (change.type === 'remove') return { mark: '−', text: change.path }
  if (change.type === 'member') {
    return { mark: change.raw === undefined ? '−' : change.previousHash ? '~' : '+', text: `${change.file} · ${[...change.objectPath, change.key].join(' › ')}` }
  }
  return { mark: change.previousHash ? '~' : '+', text: change.type === 'link' ? `${change.to} → ${change.target}` : change.to }
})

export const canCopy = (item: Item) =>
  item.kind === 'skill' || item.kind === 'agent' || item.kind === 'command' || (item.kind === 'mcpServer' && !item.name.startsWith('plugin:'))

/** Local scope has no folder of its own, so only MCP servers can live there. */
export const canLive = (item: Item, scope: Scope) => canCopy(item) && (scope.level !== 'local' || item.kind === 'mcpServer')

export const operationsFor = (item: Item, scope?: Scope): Operation[] => [
  'copy',
  ...(item.scope.level !== 'library' ? ['move' as const] : []),
  ...(item.kind === 'skill' && scope?.level !== 'library' ? ['link' as const] : []),
]

const noun = (item: Item) => (item.kind === 'mcpServer' ? 'MCP server' : item.kind)
const placeName = (scope: Scope) => scope.level === 'library' ? 'the Library' : scope.project === undefined ? 'Global' : `${scope.level} ${path.basename(scope.project)}`

/** Where one scope keeps its MCP servers. */
export function serverFile(account: Account, scope: Scope, library: string): { file: string; root?: string; objectPath: string[] } {
  if (scope.level === 'library') return { file: path.join(library, 'mcp.json'), root: library, objectPath: ['mcpServers'] }
  if (scope.level === 'project') return { file: path.join(scope.project, '.mcp.json'), root: scope.project, objectPath: ['mcpServers'] }
  return { file: account.globalFile, objectPath: scope.project === undefined ? ['mcpServers'] : ['projects', scope.project, 'mcpServers'] }
}

/** The folder a scope keeps skills, agents and commands in, and the folder writes must stay inside. */
function folderFor(account: Account, scope: Scope, accounts: Account[], library: string): { base: string; root: string } {
  if (scope.level === 'library') return { base: library, root: library }
  if (scope.project === undefined) return { base: account.configDirectory, root: account.configDirectory }
  if (scope.level === 'local') throw new Error('That place cannot hold this kind of item.')
  const base = path.join(scope.project, '.claude')
  // The home folder as a project would otherwise write into an account's Global, possibly a different account's.
  if (isAccountFolder(base, accounts)) throw new Error('For this folder, that is an account\'s Global setup. Choose its Global instead.')
  return { base, root: scope.project }
}

/**
 * The folder an item being removed must really be inside, so a linked `skills` folder cannot lead a removal
 * somewhere else. Unlike `folderFor`, the home folder listed as a project is left to the scanner.
 */
function ownFolder(account: Account, scope: Scope, library: string): string {
  if (scope.level === 'library') return library
  if (scope.project === undefined) return account.configDirectory
  const base = path.join(scope.project, '.claude')
  if (!isInside(base, scope.project)) throw new Error(`${base} leads outside the project, so nothing there is removed.`)
  return base
}

function removal(account: Account, item: Item, library: string): Change {
  const root = ownFolder(account, item.scope, library)
  if (!isInside(path.dirname(item.path), root)) throw new Error(`${path.dirname(item.path)} leads outside its folder, so nothing there is removed.`)
  const hash = hashPath(item.path)
  if (hash === undefined) throw new Error('It is no longer there.')
  return { type: 'remove', path: item.path, root, hash }
}

function freeName(name: string, policy: Policy, taken: (candidate: string) => boolean, label: string): string {
  if (!taken(name) || policy === 'overwrite') return name
  if (policy === 'fail') throw new Error(`${label} already has something called "${name}". Choose "Keep both" or "Replace".`)
  for (let suffix = 1; suffix < 100; suffix++) {
    const candidate = suffix === 1 ? `${name}-copy` : `${name}-copy-${suffix}`
    if (!taken(candidate)) return candidate
  }
  throw new Error('No free name found.')
}

/** The entry of one server in its file, as written there. */
function serverEntry(file: string, objectPath: string[], name: string): { raw: string; config: Record<string, unknown> } {
  const raw = memberText(fs.readFileSync(file, 'utf8'), objectPath, name)
  const config: unknown = raw === undefined ? undefined : JSON.parse(raw)
  if (raw === undefined || !isObject(config)) throw new Error('The server is no longer in its file.')
  return { raw, config }
}

const linkTarget = (file: string): string | undefined => {
  try { return fs.lstatSync(file).isSymbolicLink() ? fs.realpathSync(file) : undefined } catch { return undefined }
}

export interface TransferRequest {
  operation: Operation
  source: Account
  item: Item
  destination: Destination
  policy: Policy
  allowSharedSecrets?: boolean
  accounts: Account[]
  library: string
}

/** Copy, move or link. Building a plan writes nothing. */
export function planTransfer({ operation, source, item, destination, policy, allowSharedSecrets = false, accounts, library }: TransferRequest): Plan {
  const { scope, account } = destination
  if (!canLive(item, scope)) throw new Error('That place cannot hold this kind of item.')
  if (!operationsFor(item, scope).includes(operation)) throw new Error(`That cannot be ${operation === 'move' ? 'moved' : 'linked'}.`)
  if (scope.project !== undefined && !isDirectory(scope.project)) throw new Error('That project folder no longer exists.')
  const label = scope.level === 'user' ? `Global of ${account.name}` : placeName(scope)
  const verb = { copy: 'Copy', move: 'Move', link: 'Link' }[operation]
  const summary = (name: string, replacing: boolean) => `${verb} ${noun(item)} "${item.name}" from ${placeName(item.scope)} to ${label}`
    + (name === item.name ? '' : ` as "${name}"`) + (replacing ? ' (replaces the existing one)' : '')

  if (item.kind === 'mcpServer') {
    const from = serverFile(source, item.scope, library), to = serverFile(account, scope, library)
    if (from.file === to.file && from.objectPath.join('\0') === to.objectPath.join('\0')) throw new Error('It is already there.')
    const found = serverEntry(from.file, from.objectPath, item.name)
    let raw = found.raw
    const warnings: string[] = []
    if (scope.level === 'library') {
      const safe = redact(raw)
      if (!safe) throw new Error('Could not safely remove the secrets from this server, so it was not saved.')
      if (safe.replaced) {
        if (operation === 'move') throw new Error('The Library keeps a template without secrets, so moving would lose them. Copy instead.')
        raw = safe.text
        warnings.push(`${safe.replaced} secret value${safe.replaced === 1 ? '' : 's'} will not be saved. The Library keeps references instead.`)
      }
    }
    if (to.root && fs.existsSync(to.file) && !isInside(to.file, to.root)) throw new Error('.mcp.json leads outside the folder.')
    if (scope.level === 'project') {
      const reasons = secretWarnings(found.config)
      if (reasons.length && !allowSharedSecrets) {
        throw new SharedSecrets(`This server has ${reasons.join(', ')}. .mcp.json is usually committed to git, so everyone with the repository could read them.`)
      }
      if (reasons.length) warnings.push(`Contains ${reasons.join(', ')}. .mcp.json is usually committed to git.`)
    }
    const variables = variablesIn(raw)
    if (variables.length) warnings.push(`Needs these environment variables: ${variables.join(', ')}.`)
    const current = fs.existsSync(to.file) ? fs.readFileSync(to.file, 'utf8') : undefined
    const entry = (name: string) => (current === undefined ? undefined : memberText(current, to.objectPath, name))
    const key = freeName(item.name, policy, name => entry(name) !== undefined, label)
    const previousHash = hashJson(entry(key))
    const changes: Change[] = [{ type: 'member', file: to.file, root: to.root, objectPath: to.objectPath, key, raw, previousHash }]
    if (operation === 'move') changes.push({ type: 'member', file: from.file, root: from.root, objectPath: from.objectPath, key: item.name, previousHash: hashJson(found.raw) })
    return {
      summary: summary(key, previousHash !== undefined),
      describes: `${previousHash ? 'Replace' : 'Add'} "${key}" (${safeDetail(found.config)}) in ${to.file}${operation === 'move' ? `, then take it out of ${from.file}` : ''}`,
      warnings,
      changes,
    }
  }

  if (!isSafeName(item.name)) throw new Error('This name cannot be used as a file name.')
  const { base, root } = folderFor(account, scope, accounts, library)
  const file = (name: string) => path.join(base, `${item.kind}s`, item.kind === 'skill' ? name : `${name}.md`)
  // A skill may itself be a link to a folder elsewhere. A copy holds what it points to; a move keeps the link.
  const origin = fs.realpathSync(item.path)
  const isLink = linkTarget(item.path) !== undefined
  // A cloned project can ship "reviewer.md" as a link to any file on this computer, and copying it would publish that file.
  if (item.kind !== 'skill' && item.scope.project !== undefined) {
    if (!isInside(origin, item.scope.project)) throw new Error(`This ${item.kind} is a link to a file outside its project (${origin}), so Loadout will not copy or move it.`)
    if (path.extname(origin).toLowerCase() !== '.md') throw new Error(`This ${item.kind} is a link to a file that is not a Markdown file (${origin}), so Loadout will not copy or move it.`)
  }
  const name = freeName(item.name, policy, candidate => hashPath(file(candidate)) !== undefined, label)
  const to = file(name)
  if (!isInside(path.dirname(to), root)) throw new Error(`${path.dirname(to)} leads outside the folders Loadout manages.`)
  if (realLocation(path.dirname(to)) === realLocation(path.dirname(item.path)) && path.basename(to) === path.basename(item.path)) throw new Error('It is already there.')
  const previousHash = hashPath(to)
  const asLink = operation === 'link' || (operation === 'move' && isLink)
  if (!asLink) checkTree(origin)
  const changes: Change[] = [asLink
    ? { type: 'link', target: origin, to, root, previousHash }
    : { type: 'path', from: origin, to, root, sourceHash: hashPath(origin)!, previousHash }]
  if (operation === 'move') changes.push(removal(source, item, library))
  return {
    summary: summary(name, previousHash !== undefined),
    describes: `${previousHash ? 'Replace' : 'Create'} ${to}${asLink ? ` as a link to ${origin}` : ''}${operation === 'move' ? `, then remove ${item.path}` : ''}`,
    warnings: operation === 'link' ? ['A link keeps one real copy. Edits show up everywhere, and removing the original breaks the link.'] : [],
    changes,
  }
}

/** Links in Global and project skill folders that point into `target`. */
function linksInto(target: string, folders: string[]): string[] {
  const real = fs.realpathSync(target)
  return folders.flatMap(folder => {
    let names: string[] = []
    try { names = fs.readdirSync(folder) } catch { return [] }
    return names.map(name => path.join(folder, name)).filter(entry => {
      const to = linkTarget(entry)
      return to !== undefined && (to === real || to.startsWith(real + path.sep))
    })
  })
}

/** Removes a skill, agent, command or server. The old version is saved first, so undo brings it back. */
export function planRemove(account: Account, item: Item, library: string, skillFolders: string[] = []): Plan {
  if (!canCopy(item)) throw new Error('That cannot be removed here.')
  const summary = `Remove ${noun(item)} "${item.name}" from ${placeName(item.scope)}`
  if (item.kind === 'mcpServer') {
    const at = serverFile(account, item.scope, library)
    const { raw } = serverEntry(at.file, at.objectPath, item.name)
    removeMember(fs.readFileSync(at.file, 'utf8'), at.objectPath, item.name) // refuses now, at the preview, rather than at Apply
    return {
      summary, describes: `Take "${item.name}" out of ${at.file}`,
      warnings: ['The server\'s settings, including any keys stored in them, are removed from the file. Undo puts them back.'],
      changes: [{ type: 'member', file: at.file, root: at.root, objectPath: at.objectPath, key: item.name, previousHash: hashJson(raw) }],
    }
  }
  const change = removal(account, item, library)
  const warnings = linkTarget(item.path) ? ['This is a link. Only the link is removed, not the folder it points to.'] : []
  if (item.scope.level === 'library' && item.kind === 'skill') {
    const links = linksInto(item.path, skillFolders)
    if (links.length) warnings.push(`${links.length} skill link${links.length === 1 ? '' : 's'} will stop working: ${links.slice(0, 3).join(', ')}.`)
  }
  return { summary, describes: `Remove ${item.path}`, warnings, changes: [change] }
}
