import fs from 'node:fs'
import path from 'node:path'
import { installed, serverConfig } from './details'
import { isDirectory, isObject, object, openRegular, readRegular } from './fsutil'
import { pluginServers } from './scanner'
import { secretWarnings } from './secrets'
import type { Item } from './types'

/**
 * What an item could run on this computer. The same checks are used for something about to be imported and for what is
 * already installed. Files are only read, never run, and finding nothing does not prove that an item is safe.
 */
export interface Finding {
  runsCode: boolean
  text: string
  /** Ordinary for this kind of item, such as a script in a skill. Shown more quietly than a command that runs by itself. */
  usual?: boolean
  /** Something could not be looked at, so the item is not fully checked. */
  partly?: boolean
  /** Where it says so. `file` is relative to the item's folder. */
  lines?: Line[]
}
export interface Line { file?: string; line?: number; text: string }

type TextKind = 'skill' | 'agent' | 'command'

/** The `key: value` lines and `- item` lists between the leading `---` lines. */
export function frontmatter(text: string): Record<string, string> {
  const lines = text.split(/\r?\n/)
  if (lines[0]?.trim() !== '---') return {}
  const fields: Record<string, string> = {}
  let list: string | undefined
  for (const line of lines.slice(1)) {
    if (line.trim() === '---') break
    if (list && /^[ \t-]/.test(line)) {
      fields[list] = [fields[list], line.replace(/^[\s-]+/, '').trim()].filter(Boolean).join(', ')
      continue
    }
    list = undefined
    const match = /^([^\s:][^:]*):(.*)$/.exec(line)
    if (!match) continue
    const key = match[1]!.trim(), value = match[2]!.trim().replace(/^["']|["']$/g, '')
    fields[key] = value
    if (!value) list = key
  }
  return fields
}

const SHOWN = 3
const clip = (text: string) => { const line = text.trim(); return line.length > 200 ? `${line.slice(0, 200)}…` : line }
const pick = (lines: string[], wanted: (line: string, index: number) => boolean, from = 0): Line[] =>
  lines.flatMap((text, index) => (wanted(text, index) ? [{ line: from + index + 1, text: clip(text) }] : [])).slice(0, SHOWN)

// A shell runs whatever it is given. For the others only a bare name counts: `| python -m json.tool` just reads the text.
const RUNNER = String.raw`(?:sudo\s+(?:-\w+\s+)*)?(?:\/\S*\/)?(?:env\s+)?(?:(?:ba|z|da|k|fi)?sh\b|(?:python[\d.]*|node|perl|ruby)\s*-?\s*(?:$|[;&"'${'`'})]))`
/** Commands that fetch or unpack something and run it straight away, without anyone seeing it first. */
const FETCH_AND_RUN = [
  // An address, a variable or an option has to follow, so a table or a sentence that only names curl is left alone.
  new RegExp(String.raw`\b(?:curl|wget)\s(?:[^|]*\s)?["']?(?:https?:|\$|-\w|[\w-]+\.[\w.-]+\/).*\|\s*${RUNNER}`, 'i'),
  new RegExp(String.raw`\bbase64\s+(?:-d|-D|--decode)\b.*\|\s*${RUNNER}`),
  /(?:\b(?:ba|z|da|k|fi)?sh|\bsource|\beval|(?:^|\s)\.)(?:\s+-\w+)*\s+["']?(?:<\(|\$\()\s*(?:curl|wget)\s/i,
  /\b(?:iex|Invoke-Expression)\b.*\b(?:iwr|irm|Invoke-WebRequest|Invoke-RestMethod|DownloadString)\b/i,
  /\b(?:iwr|irm|Invoke-WebRequest|Invoke-RestMethod|DownloadString)\b.*\|\s*(?:iex|Invoke-Expression)\b/i,
]
function fetchLines(text: string): Line[] {
  const all = text.split(/\r\n?|\n/)
  return pick(all, (line, index) => {
    // A row of a Markdown table separates its cells with the same character as a pipe.
    if (/^\s*\|/.test(line) || /\\\s*$/.test(all[index - 1] ?? '')) return false
    // A command can go on over several lines, each ending in a backslash or a pipe. It is reported at its first line.
    let whole = line
    for (let next = index + 1; next < all.length && next < index + 20 && /(\\|\|)\s*$/.test(whole); next++) whole = `${whole.replace(/\\\s*$/, '')} ${all[next]!.trim()}`
    return FETCH_AND_RUN.some(pattern => pattern.test(whole))
  })
}
const fetchFinding = (lines: Line[]): Finding[] => (lines.length ? [{ runsCode: true, text: 'Has a command that downloads something and runs it straight away', lines }] : [])

const keyed = (names: string) => new RegExp(`(^|[\\s{,])["']?(${names})["']?\\s*:`, 'm')

/** The lines of one key: its own, and the ones indented under it. Empty when the key is not there. */
function under(lines: string[], name: string): { from: number; to: number } {
  const from = lines.findIndex(line => keyed(name).test(line))
  if (from < 0) return { from: 0, to: 0 }
  const indent = (line: string) => /^\s*/.exec(line)![0].length
  const next = lines.findIndex((line, index) => index > from && line.trim() !== '' && indent(line) <= indent(lines[from]!))
  return { from, to: next < 0 ? lines.length : next }
}

/** A server's settings can hold keys, so the text of those lines is never shown. */
export function hideServers(text: string, lines: Line[]): Line[] {
  const { from, to } = under(text.split(/\r\n?|\n/), 'mcpServers')
  return lines.map(line => (line.line && line.line > from && line.line <= to ? { ...line, text: 'Not shown, because it is part of an MCP server and can hold a key' } : line))
}

/**
 * Claude Code reads the header as YAML, which allows many ways to write the same key. This does not try to parse it:
 * it looks for the dangerous names anywhere up to the last line that could end the header, and errs towards asking.
 */
function headerFindings(text: string): Finding[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n?|\n/)
  const first = lines.findIndex(line => line.trim() !== '')
  if (first < 0 || lines[first]!.trim() !== '---') return []
  // Only an unindented --- surely ends it. With none, the whole file is looked at.
  const end = lines.findIndex((line, index) => index > first && /^---\s*$/.test(line))
  const head = lines.slice(first + 1, end < 0 ? undefined : end), header = head.join('\n')
  const has = (names: string) => keyed(names).test(header)
  const where = (names: string, part = { from: 0, to: head.length }) =>
    hideServers(text, pick(head, (line, index) => index >= part.from && index < part.to && keyed(names).test(line), first + 1))
  const out: Finding[] = []
  if (has('hooks')) {
    const commands = where('command', under(head, 'hooks'))
    out.push({ runsCode: true, text: 'Defines hooks that run commands', lines: commands.length ? commands : where('hooks') })
  }
  // No line is shown for servers: it can hold a key.
  if (has('mcpServers')) out.push({ runsCode: true, text: 'Defines its own MCP servers, which can start programs' })
  if (has('permissionMode')) out.push({ runsCode: true, text: 'Changes when Claude Code asks for your permission', lines: where('permissionMode') })
  if (has('allowed-tools') && /\bBash\b/.test(header)) out.push({ runsCode: true, text: 'Pre-approves shell commands (allowed-tools)', lines: where('allowed-tools') })
  return out
}

/** Anything that makes the computer run a program is flagged and needs a yes. */
export function textFindings(text: string, kind: TextKind): Finding[] {
  const fields = frontmatter(text)
  const out = headerFindings(text)
  // A skill runs !`command` and ```! blocks. Elsewhere in a skill a ! is ordinary Markdown, such as an image.
  const runs = kind === 'skill' ? /(^|\s)!`/m.test(text) || /^[ \t]*```!/m.test(text) : text.includes('!`') || /^[ \t]*!/m.test(text)
  if (runs) {
    const all = text.split(/\r\n?|\n/), block = (line: string | undefined) => line !== undefined && /^[ \t]*```!/.test(line)
    // For a block, the line after its opening is the command itself.
    out.push({ runsCode: true, text: 'Runs shell commands when it is used',
      lines: pick(all, (line, index) => block(all[index - 1]) || !block(line) && (kind === 'skill' ? /(^|\s)!`/.test(line) : line.includes('!`') || /^[ \t]*!/.test(line))) })
  }
  out.push(...fetchFinding(hideServers(text, fetchLines(text))))
  if (kind === 'agent' && fields.tools?.includes('Bash')) out.push({ runsCode: false, text: `Can use the shell (tools: ${fields.tools.slice(0, 80)})` })
  return out
}

export const SCRIPTS = new Set(['sh', 'bash', 'zsh', 'fish', 'py', 'rb', 'pl', 'js', 'mjs', 'cjs', 'ts', 'php', 'command', 'ps1', 'bat', 'cmd', 'lua', 'swift', 'exe', 'vbs'])
const COMPILED = ['cffaedfe', 'feedfacf', 'cafebabe', '7f454c46']
const MOST_FILES = 2000, LARGEST_TEXT = 1_000_000

interface Look { stamp: string; is?: 'script' | 'program'; fetches: Line[] }
/** Files already looked at, so a refresh only opens the ones that changed. */
const looked = new Map<string, Look>()

function lookAt(file: string): Look {
  const info = fs.lstatSync(file), stamp = [info.ino, info.size, info.mtimeMs, info.ctimeMs].join(' ')
  const known = looked.get(file)
  if (known?.stamp === stamp) return known
  const found: Look = { stamp, fetches: [] }
  const handle = openRegular(file)
  try {
    const head = Buffer.alloc(4), type = path.extname(file).slice(1).toLowerCase()
    fs.readSync(handle, head, 0, 4, 0)
    if (COMPILED.includes(head.toString('hex')) || head.subarray(0, 2).toString() === 'MZ') found.is = 'program'
    else if (info.mode & 0o111 && process.platform !== 'win32' || head.subarray(0, 2).toString() === '#!' || SCRIPTS.has(type)) found.is = 'script'
    if ((found.is === 'script' || type === 'md') && info.size <= LARGEST_TEXT) {
      const text = Buffer.alloc(info.size)
      fs.readSync(handle, text, 0, info.size, 0)
      found.fetches = fetchLines(text.toString('utf8'))
    }
  } finally { fs.closeSync(handle) }
  looked.set(file, found)
  return found
}

/** The scripts and programs in a folder. Links are not followed. `skip` names text files that were already looked at. */
export function folderFindings(folder: string, skip: ReadonlySet<string> = new Set(['SKILL.md'])): { findings: Finding[]; fileCount: number } {
  const scripts: string[] = [], binaries: string[] = [], links: string[] = [], unread: string[] = [], fetches: Line[] = []
  let fileCount = 0, more = false
  const look = (file: string, name: string) => {
    const found = lookAt(file)
    if (found.is === 'program') binaries.push(name)
    if (found.is === 'script') scripts.push(name)
    if (!skip.has(name)) fetches.push(...found.fetches.map(line => ({ ...line, file: name })))
  }
  const walk = (dir: string) => {
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)) } catch { return void unread.push(path.relative(folder, dir) || '.') }
    const folders: string[] = []
    for (const entry of entries) {
      const file = path.join(dir, entry.name), name = path.relative(folder, file)
      if (entry.isSymbolicLink()) links.push(name)
      else if (entry.isDirectory()) { if (entry.name !== '.git') folders.push(file) }
      else if (entry.isFile()) {
        if (fileCount >= MOST_FILES) { more = true; return }
        fileCount++
        try { look(file, name) } catch { unread.push(name) }
      }
    }
    // The files beside the main one are looked at before anything deeper.
    for (const next of folders) { if (more) return; walk(next) }
  }
  walk(folder)
  const some = (names: string[], count: number) => `${names.slice(0, count).join(', ')}${names.length > count ? ', …' : ''}`
  const findings = fetchFinding(fetches.slice(0, SHOWN))
  if (scripts.length) findings.push({ runsCode: true, usual: true, text: `Contains ${scripts.length} script${scripts.length === 1 ? '' : 's'} Claude can run: ${some(scripts.sort(), 4)}` })
  if (binaries.length) findings.push({ runsCode: true, text: `Contains compiled programs: ${some(binaries.sort(), 3)}` })
  if (links.length) findings.push({ runsCode: false, partly: true, text: `Has links to other files, which were not checked: ${some(links, 3)}` })
  if (unread.length) findings.push({ runsCode: false, partly: true, text: `Could not read, so not checked: ${some(unread, 3)}` })
  if (more) findings.push({ runsCode: false, partly: true, text: `Has more than ${MOST_FILES.toLocaleString('en')} files. Only the first ones were checked.` })
  return { findings, fileCount }
}

/** Server settings that are understood and checked. Anything else might make Claude Code run something. */
const KNOWN_SERVER_KEYS = new Set(['type', 'command', 'args', 'env', 'url', 'headers'])

export function serverFindings(config: unknown): Finding[] {
  if (!isObject(config)) return [{ runsCode: true, text: 'Could not be read, so it cannot be checked' }]
  const out: Finding[] = []
  if (typeof config.command === 'string') {
    const name = path.basename(config.command), count = Array.isArray(config.args) ? config.args.length : 0
    const downloads = ['npx', 'uvx', 'bunx', 'pipx', 'pnpx', 'dlx'].includes(name) ? ' It downloads and runs a package.' : ''
    out.push({ runsCode: true, usual: true, text: `Starts a program on your computer when Claude Code connects: ${name} with ${count} argument${count === 1 ? '' : 's'}.${downloads}` })
  }
  // Only the program's name is shown. The rest of the line can hold a key.
  if (config.headersHelper !== undefined) {
    const program = typeof config.headersHelper === 'string' ? path.basename(config.headersHelper.trim().split(/\s+/)[0] ?? '') : ''
    out.push({ runsCode: true, text: `Runs a command on your computer each time Claude Code connects, to make its headers${/^[\w.-]{1,40}$/.test(program) ? `: ${program}` : ''}` })
  }
  const unknown = Object.keys(config).filter(key => !KNOWN_SERVER_KEYS.has(key) && key !== 'headersHelper')
  if (unknown.length) out.push({ runsCode: true, text: `Has settings Loadout cannot check, which could run code: ${unknown.slice(0, 4).map(key => key.slice(0, 40)).join(', ')}` })
  if (typeof config.url === 'string') {
    try { out.push({ runsCode: false, text: `Connects to ${new URL(config.url).host}` }) } catch { /* not a URL */ }
  }
  if (secretWarnings(config).length) out.push({ runsCode: false, text: 'Contains secret values. Loadout saves only references, never the values.' })
  return out
}

const read = (file: string) => { try { return fs.statSync(file).size <= LARGEST_TEXT ? readRegular(file) : undefined } catch { return undefined } }
const unreadable: Finding = { runsCode: false, partly: true, text: 'Its main file could not be read, so it was not checked' }

/** Every command in a hooks table, at any depth. */
function hookCommands(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(hookCommands)
  if (!isObject(value)) return []
  return Object.entries(value).flatMap(([key, inner]) => (key === 'command' && typeof inner === 'string' ? [inner] : hookCommands(inner)))
}

/** A plugin brings its own hooks, skills, agents and commands. The servers of an enabled plugin are items of their own. */
function pluginFindings(item: Item): Finding[] {
  const found = installed(item)
  if (!found?.root || !isDirectory(found.root)) return []
  const root = fs.realpathSync(found.root), out: Finding[] = [], seen = new Set<string>(), looks = new Set<string>()
  /** The real place of a path in the plugin. Nothing when it is missing, or when a link leads out of the plugin. */
  const inside = (relative: string) => {
    try {
      const file = fs.realpathSync(path.resolve(root, relative))
      return file === root || file.startsWith(root + path.sep) ? file : undefined
    } catch { return undefined }
  }
  // One entry or a list of them, each either written out or the name of a file.
  const declared = (key: string) => [found.manifest[key]].flat()
  const names = (key: string) => declared(key).filter((entry): entry is string => typeof entry === 'string').map(entry => path.normalize(entry))
  const tables: [string, unknown][] = declared('hooks').filter(isObject).map(table => ['plugin.json', table])
  const files = new Set([path.normalize('hooks/hooks.json'), ...names('hooks')])
  for (const name of files) {
    const file = inside(name), text = file && read(file)
    if (!text) continue
    try { tables.push([name, object(JSON.parse(text.replace(/^\uFEFF/, ''))).hooks]) } catch { out.push({ runsCode: false, partly: true, text: `Could not read its hooks, so they were not checked: ${name}` }) }
  }
  const lines = tables.flatMap(([file, table]) => hookCommands(table).map((text): Line => ({ file, text: clip(text) })))
  if (lines.length) out.push({ runsCode: true, text: `Defines ${lines.length === 1 ? 'a hook that runs a command' : `${lines.length} hooks that run commands`}`, lines: lines.slice(0, SHOWN) })
  let left = MOST_FILES
  /** What is in a folder, and with `deep` in the folders under it, as paths from the plugin's root. Stops at a limit. */
  const list = (name: string, deep = false): string[] => {
    const folder = inside(name), names: string[] = []
    let entries: fs.Dirent[] = []
    try { if (folder) entries = fs.readdirSync(folder, { withFileTypes: true }) } catch { /* not a folder */ }
    for (const entry of entries) {
      if (left <= 0) break
      left--
      names.push(path.join(name, entry.name))
      if (deep && entry.isDirectory()) names.push(...list(path.join(name, entry.name), true))
    }
    return names
  }
  const look = (name: string, kind: TextKind) => {
    const key = `${kind} ${path.normalize(name)}`
    if (looks.has(key)) return
    looks.add(key)
    const file = inside(name), text = file && read(file)
    if (text === undefined) return
    seen.add(path.normalize(name))
    for (const finding of textFindings(text, kind)) {
      if (finding.runsCode) out.push({ ...finding, text: `${name}: ${finding.text}`, lines: finding.lines?.map(line => ({ ...line, file: name })) })
    }
  }
  // The usual folders, and any others the manifest names.
  for (const folder of ['skills', ...names('skills')]) {
    look(path.join(folder, 'SKILL.md'), 'skill')
    for (const name of list(folder)) look(path.join(name, 'SKILL.md'), 'skill')
  }
  for (const [key, kind] of [['agents', 'agent'], ['commands', 'command']] as const) {
    // Commands can also be a table of names, each with the file it comes from.
    const sources = declared(key).filter(isObject).flatMap(table => Object.values(table)).map(entry => object(entry).source).filter(entry => typeof entry === 'string')
    for (const place of [key, ...names(key), ...sources]) {
      for (const name of place.endsWith('.md') ? [place] : list(place, true).filter(entry => entry.endsWith('.md'))) look(name, kind)
    }
  }
  if (left <= 0) out.push({ runsCode: false, partly: true, text: 'Has too many skills, agents and commands to check them all' })
  if (!item.enabled) {
    for (const { name, value } of pluginServers(root)) {
      for (const finding of serverFindings(value)) if (finding.runsCode) out.push({ ...finding, text: `Server ${name.slice(0, 60)}: ${finding.text}` })
    }
  }
  return [...out, ...folderFindings(root, seen).findings]
}

/** What something that is already installed could run. */
export function itemFindings(item: Item): Finding[] {
  if (item.kind === 'memory') return []
  if (item.kind === 'plugin') return pluginFindings(item)
  if (item.kind === 'mcpServer') {
    const config = serverConfig(item)
    // Whether it holds secrets matters when it is copied, which has its own warning.
    return config ? serverFindings(config).filter(finding => finding.runsCode) : [{ runsCode: false, partly: true, text: 'Its settings could not be read, so they were not checked' }]
  }
  const text = read(item.kind === 'skill' ? path.join(item.path, 'SKILL.md') : item.path)
  return [...(text === undefined ? [unreadable] : textFindings(text, item.kind)), ...(item.kind === 'skill' ? folderFindings(item.path).findings : [])]
}

/** By item id, only the items with something to say. Pauses between items, so the app keeps answering meanwhile. */
export async function checkAll(items: Item[]): Promise<Record<string, Finding[]>> {
  const all: [string, Finding[]][] = []
  for (const item of items) {
    const findings = itemFindings(item)
    if (findings.length) all.push([item.id, findings])
    await new Promise(next => setImmediate(next))
  }
  return Object.fromEntries(all)
}
