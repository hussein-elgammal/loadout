import fs from 'node:fs'
import path from 'node:path'
import { readRegular, isObject, object, readJson, type Json } from './fsutil'
import type { Item } from './types'

/** Everything the details window shows about one item. Built from files on this computer only. */
export interface Details {
  description: string
  path?: string
  /** About, at four bytes per token. `always` is loaded into every session, `whenUsed` when the item is called. */
  footprint?: { always: number; whenUsed: number; note?: string }
  source?: { origin: string; facts: [string, string][]; links: { title: string; url: string }[] }
}

const tokens = (text: string) => Math.ceil(Buffer.byteLength(text) / 4)

function read(file: string): string | undefined {
  try { return fs.statSync(file).size <= 2_000_000 ? readRegular(file) : undefined } catch { return undefined }
}

const json = (file: string): Json => { const text = read(file); if (text === undefined) return {}; try { return object(JSON.parse(text.replace(/^\uFEFF/, ''))) } catch { return {} } }
const string = (value: unknown) => (typeof value === 'string' && value ? value : undefined)

/** The `description:` of the leading block, including folded or multi-line values, and the text after the block. */
export function frontmatter(text: string): { description?: string; body: string } {
  const lines = text.split('\n').map(line => line.replace(/\r$/, ''))
  const end = lines.findIndex((line, index) => index > 0 && line.startsWith('---'))
  if (!lines[0]?.startsWith('---') || end < 0) return { body: text }
  let description: string | undefined, collecting = false
  for (const line of lines.slice(1, end)) {
    if (line.startsWith('description:')) {
      const value = line.slice('description:'.length).trim()
      description = ['>', '|', '>-', '|-'].includes(value) ? '' : value
      collecting = true
    } else if (collecting && /^[ \t]/.test(line)) description = `${description} ${line.trim()}`.trim()
    else collecting = false
  }
  if (description && /^(".*"|'.*')$/.test(description)) description = description.slice(1, -1)
  return { description: description || undefined, body: lines.slice(end + 1).join('\n') }
}

/** Repository or site address to a link that is safe to show and open: https only, no user, password, query or fragment. */
export function safeLink(text: string): string | undefined {
  let value = text.trim().replace(/^git\+/, '')
  const scp = /^[A-Za-z0-9._-]+@([A-Za-z0-9.-]+):(.+)$/.exec(value)
  if (scp && !value.includes('://')) value = `https://${scp[1]}/${scp[2]}`
  value = value.replace(/^(ssh|git):\/\//, 'https://')
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || !url.hostname.includes('.')) return undefined
    return `https://${url.host}${url.pathname.replace(/\.git$/, '').replace(/\/$/, '')}`
  } catch { return undefined }
}

/** The package a launcher runs. A value that follows some other flag could be a secret, so it is never taken. */
export function packageOf(command: string, args: string[]): { label: string; name: string; url: string } | undefined {
  const npm = ['npx', 'bunx', 'pnpx'].includes(command)
  if (!npm && command !== 'uvx') return undefined
  const at = args.findIndex(arg => !arg.startsWith('-'))
  if (at < 0 || args.slice(0, at).some(arg => !['-y', '--yes', '-q', '--quiet', '--'].includes(arg))) return undefined
  const name = args[at]!.replace(/(?<=.)@[^@/]*$/, '')
  const valid = npm ? /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/ : /^[A-Za-z0-9][A-Za-z0-9._-]*$/
  if (!valid.test(name)) return undefined
  return { label: npm ? 'npm package' : 'Python package', name, url: `${npm ? 'https://www.npmjs.com/package/' : 'https://pypi.org/project/'}${name}` }
}

function source(origin: string) {
  const facts: [string, string][] = [], links: { title: string; url: string }[] = []
  return {
    origin, facts, links,
    fact(label: string, value: unknown) { const text = string(value); if (text) facts.push([label, text.slice(0, 120)]) },
    link(title: string, url: string | undefined) { if (url && !links.some(entry => entry.url === url)) links.push({ title, url }) },
  }
}

function marketplace(name: string, pluginsDir: string): { origin: string; repo?: string } {
  const from = object(object(json(path.join(pluginsDir, 'known_marketplaces.json'))[name]).source)
  const repo = string(from.repo)
  if (from.source === 'github' && repo) return { origin: `the ${name} marketplace (github.com/${repo})`, repo: safeLink(`https://github.com/${repo}`) }
  if (from.source === 'directory' || from.source === 'file') return { origin: `a local marketplace folder named ${name}` }
  return { origin: `the ${name} marketplace`, repo: safeLink(string(from.url) ?? '') }
}

/** The first install of a plugin, found by its name in installed_plugins.json. */
export function installed(item: Item): { key: string; entry: Json; manifest: Json; root?: string } | undefined {
  const table = object(json(path.join(item.path, 'installed_plugins.json')).plugins)
  const key = Object.keys(table).find(entry => entry.startsWith(`${item.name}@`))
  const list = key ? table[key] : undefined
  if (!key || !Array.isArray(list)) return undefined
  const entry = object(list[0]), root = string(entry.installPath)
  let manifest: Json = {}
  if (root) {
    manifest = json(path.join(root, '.claude-plugin', 'plugin.json'))
    if (!Object.keys(manifest).length) manifest = json(path.join(root, 'plugin.json'))
  }
  return { key, entry, manifest, root }
}

/** The `origin` remote of the git checkout around a file. Reads .git/config only. */
function gitRemote(start: string): string | undefined {
  let directory = path.dirname(start)
  for (let depth = 0; depth < 7; depth++) {
    const config = read(path.join(directory, '.git', 'config'))
    if (config !== undefined) {
      const block = /\[remote\s+"origin"\]([^[]*)/.exec(config)?.[1]
      return safeLink(/^\s*url\s*=\s*(.+?)\s*$/m.exec(block ?? '')?.[1] ?? '')
    }
    if (path.dirname(directory) === directory) break
    directory = path.dirname(directory)
  }
  return undefined
}

function pluginDetails(item: Item): Details {
  const found = installed(item)
  if (!found) return { description: item.detail ?? 'No description.' }
  const { key, entry, manifest, root } = found
  const market = key.slice(item.name.length + 1)
  const from = marketplace(market, item.path)
  const about = source(`Installed from ${from.origin}`)
  about.fact('Version', entry.version ?? manifest.version)
  about.fact('Commit', string(entry.gitCommitSha)?.slice(0, 7))
  about.fact('Installed', string(entry.installedAt)?.slice(0, 10))
  about.fact('Updated', string(entry.lastUpdated)?.slice(0, 10))
  about.fact('Author', isObject(manifest.author) ? manifest.author.name : manifest.author)
  about.fact('License', manifest.license)
  about.link('Marketplace repository', from.repo)
  const repository = isObject(manifest.repository) ? manifest.repository.url : manifest.repository
  about.link('Repository', safeLink(string(repository) ?? ''))
  about.link('Homepage', safeLink(string(manifest.homepage) ?? ''))

  let always = 0, whenUsed = 0, count = 0
  const add = (file: string, name: string) => {
    const text = read(file)
    if (text === undefined) return
    const parts = frontmatter(text)
    always += tokens(`${name} ${parts.description ?? ''}`)
    whenUsed += tokens(parts.body)
    count++
  }
  if (root) {
    const list = (dir: string) => { try { return fs.readdirSync(dir) } catch { return [] } }
    for (const name of list(path.join(root, 'skills'))) add(path.join(root, 'skills', name, 'SKILL.md'), name)
    for (const sub of ['agents', 'commands']) for (const file of list(path.join(root, sub)).filter(name => name.endsWith('.md'))) add(path.join(root, sub, file), file.slice(0, -3))
  }
  return {
    description: string(manifest.description) ?? item.detail ?? 'No description.',
    footprint: root ? { always, whenUsed, note: count ? `Adds up its ${count} skills, agents and commands. MCP servers it ships are not counted.` : 'No skills, agents or commands found in this plugin.' } : undefined,
    source: about,
  }
}

export function serverConfig(item: Item): Json | undefined {
  const root = json(item.path)
  const name = item.name.startsWith('plugin:') ? item.name.split(':').slice(2).join(':') : item.name
  const project = item.scope.level === 'user' ? undefined : item.scope.project
  const local = item.scope.level === 'local' && project ? object(object(root.projects)[project]).mcpServers : undefined
  for (const servers of [local, root.mcpServers, root]) {
    const found = object(servers)[name]
    if (isObject(found)) return found
  }
  return undefined
}

/** Arguments, environment values and headers stay here: only the program, a package name and host names come out. */
function serverDetails(item: Item): Details {
  const description = 'Only the running server knows its tool list, and tool definitions are what fill the window. Loadout does not start servers.'
  const config = serverConfig(item)
  if (!config) return { description, path: item.path }
  const url = string(config.url), command = string(config.command)
  const type = /^[a-z-]{1,20}$/.test(String(config.type)) ? String(config.type) : undefined
  const host = (text: string) => { try { return new URL(text).hostname } catch { return '' } }
  if (url && host(url)) {
    const about = source(`A remote server run by ${host(url)}. Loadout never connects to it.`)
    about.fact('Transport', type ?? 'http')
    about.link('Website', safeLink(`https://${host(url)}`))
    return { description, path: item.path, source: about }
  }
  const tool = command ? command.split(/[\\/]/).pop()!.split(/\s/)[0]! : undefined
  const about = source(tool ? `Runs on this computer with ${tool}` : 'Defined in a configuration file')
  if (tool) {
    const args = Array.isArray(config.args) ? config.args.filter((arg): arg is string => typeof arg === 'string') : []
    about.fact('Transport', type ?? 'stdio')
    const pack = packageOf(tool, args)
    if (pack) { about.fact(pack.label, pack.name); about.link('Package page', pack.url) }
    const remote = args.find(arg => arg.startsWith('https://') && host(arg))
    if (remote) { about.fact('Connects to', host(remote)); about.link('Website', safeLink(`https://${host(remote)}`)) }
  }
  return { description, path: item.path, source: about }
}

/** Plain data only: it crosses to the window, which refuses anything with functions on it. */
export function details(item: Item): Details {
  const { source: from, ...about } = collect(item)
  return from ? { ...about, source: { origin: from.origin, facts: from.facts, links: from.links } } : about
}

function collect(item: Item): Details {
  if (item.kind === 'plugin') return pluginDetails(item)
  if (item.kind === 'mcpServer') return serverDetails(item)
  const file = item.kind === 'skill' ? path.join(item.path, 'SKILL.md') : item.path
  const text = read(file) ?? ''
  if (item.kind === 'memory') {
    return { description: 'Instructions Claude Code reads.', path: file, footprint: { always: tokens(text), whenUsed: 0, note: 'Loaded in full at the start of every session.' } }
  }
  const parts = frontmatter(text)
  let real = file
  try { real = fs.realpathSync(file) } catch { /* shown as it is */ }
  const pieces = real.split(path.sep), plugins = pieces.lastIndexOf('plugins')
  let about: ReturnType<typeof source>
  const remote = gitRemote(real)
  if (plugins >= 0 && ['cache', 'marketplaces'].includes(pieces[plugins + 1] ?? '') && pieces[plugins + 2]) {
    const from = marketplace(pieces[plugins + 2]!, pieces.slice(0, plugins + 1).join(path.sep))
    about = source(pieces[plugins + 1] === 'cache' ? `Comes with the ${pieces[plugins + 3]} plugin, from ${from.origin}` : `Comes from ${from.origin}`)
    about.link('Marketplace repository', from.repo)
  } else if (remote) {
    about = source('Part of a git repository on this computer')
    about.link('Repository', remote)
  } else {
    // Installed with the skills CLI into ~/.agents/skills, tracked by ~/.agents/.skill-lock.json.
    const agents = pieces.lastIndexOf('.agents')
    const entry = agents >= 0 && pieces[agents + 1] === 'skills'
      ? object(object(json(path.join(pieces.slice(0, agents + 1).join(path.sep), '.skill-lock.json')).skills)[pieces[agents + 2] ?? '']) : {}
    about = source(Object.keys(entry).length ? `Installed from ${string(entry.source) ?? 'a repository'} with the skills CLI` : 'A file on this computer, not tied to a repository')
    about.fact('Added', string(entry.installedAt)?.slice(0, 10))
    about.link('Repository', safeLink(string(entry.sourceUrl) ?? ''))
  }
  return {
    description: parts.description ?? item.detail ?? 'No description.',
    path: file,
    footprint: { always: tokens(`${item.name} ${parts.description ?? ''}`), whenUsed: tokens(parts.body) },
    source: about,
  }
}

/** `plugin@marketplace` to the category in the marketplace's catalog, read from the copy Claude Code keeps on disk. */
export function pluginCategories(pluginsDir: string): Map<string, string> {
  const root = path.join(pluginsDir, 'marketplaces')
  const found = new Map<string, string>()
  let markets: string[] = []
  try { markets = fs.readdirSync(root) } catch { return found }
  for (const market of markets) {
    const catalog = readJson(path.join(root, market, '.claude-plugin', 'marketplace.json'))
    for (const entry of Array.isArray(catalog?.plugins) ? catalog.plugins : []) {
      const name = string(object(entry).name), category = string(object(entry).category)?.trim()
      if (name && category) found.set(`${name}@${market}`, category.slice(0, 40))
    }
  }
  return found
}
