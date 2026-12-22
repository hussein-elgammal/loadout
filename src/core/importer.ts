import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { isDirectory, isObject } from './fsutil'
import { hashJson, hashPath } from './hash'
import { memberText } from './json-edit'
import { isSafeName } from './paths'
import { redact, secretWarnings } from './secrets'
import { isJunk, safeParts, unzip, LIMITS } from './zip'
import type { Change, Plan, Policy } from './planner'

/**
 * Importing: the chosen folder or zip is first copied to a private staging folder, and everything after that
 * (scanning, reading, copying into the Library) uses that copy, so the original cannot change under us.
 */
export interface Staged { folder: string; content: string; sourceName: string }
export interface Finding { runsCode: boolean; text: string }
export interface Candidate {
  id: string
  kind: 'skill' | 'agent' | 'command' | 'mcpServer'
  name: string
  /** Staged file or folder. Absent for servers, which live in `raw`. */
  path?: string
  raw?: string
  fileCount: number
  /** Start of the main file, so the user can read what Claude would be told. Never filled for servers. */
  preview: string
  findings: Finding[]
}
export interface Scan { staged: Staged; candidates: Candidate[]; ignored: string[] }

export const runsCode = (candidate: Candidate) => candidate.findings.some(finding => finding.runsCode)

export function stage(source: string, stagingRoot: string): Staged {
  const folder = path.join(stagingRoot, randomUUID())
  const content = path.join(folder, 'content')
  fs.mkdirSync(content, { recursive: true, mode: 0o700 })
  try {
    const real = fs.realpathSync(source)
    if (isDirectory(real)) copyFolder(real, content)
    else {
      if (fs.statSync(real).size > LIMITS.archive) throw new Error('The archive is larger than 100 MB.')
      for (const entry of unzip(fs.readFileSync(real))) {
        const to = path.join(content, ...entry.parts)
        fs.mkdirSync(entry.data ? path.dirname(to) : to, { recursive: true })
        if (entry.data) fs.writeFileSync(to, entry.data, { mode: entry.executable ? 0o755 : 0o644, flag: 'wx' })
      }
    }
    return { folder, content, sourceName: path.basename(real) }
  } catch (error) {
    fs.rmSync(folder, { recursive: true, force: true })
    throw error
  }
}

export const discard = (staged: Staged) => fs.rmSync(staged.folder, { recursive: true, force: true })

function copyFolder(root: string, content: string) {
  let files = 0, total = 0
  const walk = (parts: string[]) => {
    for (const entry of fs.readdirSync(path.join(root, ...parts), { withFileTypes: true })) {
      const next = safeParts([...parts, entry.name].join('/'))
      if (isJunk(next) || entry.name === 'node_modules') continue
      const from = path.join(root, ...next), to = path.join(content, ...next)
      if (entry.isSymbolicLink()) throw new Error(`It contains a link (${next.join('/')}), so it was not imported.`)
      if (entry.isDirectory()) { fs.mkdirSync(to); walk(next); continue }
      if (!entry.isFile()) throw new Error(`It contains a special file (${next.join('/')}).`)
      const info = fs.statSync(from)
      total += info.size
      if (++files > LIMITS.entries) throw new Error('More than 2000 files.')
      if (info.size > LIMITS.file) throw new Error(`${next.join('/')} is larger than 10 MB.`)
      if (total > LIMITS.total) throw new Error('The contents are larger than 50 MB.')
      fs.writeFileSync(to, fs.readFileSync(from), { mode: info.mode & 0o100 ? 0o755 : 0o644 })
    }
  }
  walk([])
}

/** The `key: value` lines and `- item` lists between the leading `---` lines. */
function frontmatter(text: string): Record<string, string> {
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
  const header = lines.slice(first + 1, end < 0 ? undefined : end).join('\n')
  const has = (names: string) => new RegExp(`(^|[\\s{,])["']?(${names})["']?\\s*:`, 'm').test(header)
  const out: Finding[] = []
  if (has('hooks')) out.push({ runsCode: true, text: 'Defines hooks that run commands' })
  if (has('mcpServers')) out.push({ runsCode: true, text: 'Defines its own MCP servers, which can start programs' })
  if (has('permissionMode')) out.push({ runsCode: true, text: 'Changes when Claude Code asks for your permission' })
  if (has('allowed-tools') && /\bBash\b/.test(header)) out.push({ runsCode: true, text: 'Pre-approves shell commands (allowed-tools)' })
  return out
}

/** Anything that makes the computer run a program is flagged and needs a yes. */
function textFindings(text: string, kind: Candidate['kind']): Finding[] {
  const fields = frontmatter(text)
  const out = headerFindings(text)
  // A skill runs !`command` and ```! blocks. Elsewhere in a skill a ! is ordinary Markdown, such as an image.
  const runs = kind === 'skill' ? /(^|\s)!`/m.test(text) || /^[ \t]*```!/m.test(text) : text.includes('!`') || /^[ \t]*!/m.test(text)
  if (runs) out.push({ runsCode: true, text: 'Runs shell commands when it is used' })
  if (kind === 'agent' && fields.tools?.includes('Bash')) out.push({ runsCode: false, text: `Can use the shell (tools: ${fields.tools.slice(0, 80)})` })
  return out
}

const SCRIPTS = new Set(['sh', 'bash', 'zsh', 'fish', 'py', 'rb', 'pl', 'js', 'mjs', 'cjs', 'ts', 'php', 'command', 'ps1', 'bat', 'cmd', 'lua', 'swift', 'exe', 'vbs'])
const COMPILED = ['cffaedfe', 'feedfacf', 'cafebabe', '7f454c46']

function scriptFindings(folder: string): { findings: Finding[]; fileCount: number } {
  const scripts: string[] = [], binaries: string[] = []
  let fileCount = 0
  for (const entry of fs.readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    fileCount++
    const file = path.join(entry.parentPath, entry.name), name = path.relative(folder, file)
    const head = Buffer.alloc(4)
    const handle = fs.openSync(file, 'r')
    try { fs.readSync(handle, head, 0, 4, 0) } finally { fs.closeSync(handle) }
    if (COMPILED.includes(head.toString('hex')) || head.subarray(0, 2).toString() === 'MZ') binaries.push(name)
    else if (fs.statSync(file).mode & 0o111 && process.platform !== 'win32' || head.subarray(0, 2).toString() === '#!' || SCRIPTS.has(path.extname(name).slice(1).toLowerCase())) scripts.push(name)
  }
  const findings: Finding[] = []
  if (scripts.length) findings.push({ runsCode: true, text: `Contains ${scripts.length} script${scripts.length === 1 ? '' : 's'} Claude can run: ${scripts.sort().slice(0, 4).join(', ')}${scripts.length > 4 ? ', …' : ''}` })
  if (binaries.length) findings.push({ runsCode: true, text: `Contains compiled programs: ${binaries.sort().slice(0, 3).join(', ')}` })
  return { findings, fileCount }
}

/** Server settings that are understood and checked. Anything else might make Claude Code run something. */
const KNOWN_SERVER_KEYS = new Set(['type', 'command', 'args', 'env', 'url', 'headers'])

function serverFindings(raw: string): Finding[] {
  const config: unknown = JSON.parse(raw)
  if (!isObject(config)) return [{ runsCode: true, text: 'Could not be read, so it cannot be checked' }]
  const out: Finding[] = []
  if (typeof config.command === 'string') {
    const name = path.basename(config.command), count = Array.isArray(config.args) ? config.args.length : 0
    const downloads = ['npx', 'uvx', 'bunx', 'pipx', 'pnpx', 'dlx'].includes(name) ? ' It downloads and runs a package.' : ''
    out.push({ runsCode: true, text: `Starts a program on your computer when Claude Code connects: ${name} with ${count} argument${count === 1 ? '' : 's'}.${downloads}` })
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

function fileCandidate(kind: 'skill' | 'agent' | 'command', name: string, file: string): Candidate {
  const main = kind === 'skill' ? path.join(file, 'SKILL.md') : file
  let text = ''
  try { text = fs.readFileSync(main, 'utf8') } catch { /* shown empty */ }
  const scripts = kind === 'skill' ? scriptFindings(file) : { findings: [], fileCount: 1 }
  return { id: `${kind}|${name}`, kind, name, path: file, fileCount: scripts.fileCount, preview: text.slice(0, 3000), findings: [...textFindings(text, kind), ...scripts.findings] }
}

const list = (folder: string) => { try { return fs.readdirSync(folder, { withFileTypes: true }) } catch { return [] } }

export function scanImport(staged: Staged): Scan {
  const hasContent = (folder: string) => ['skills', 'agents', 'commands', '.claude', '.mcp.json', 'mcp.json', 'SKILL.md'].some(name => fs.existsSync(path.join(folder, name)))
  let root = staged.content
  // GitHub-style zips wrap everything in one folder.
  for (let depth = 0; depth < 2 && !hasContent(root); depth++) {
    const children = list(root)
    if (children.length !== 1 || !children[0]!.isDirectory()) break
    root = path.join(root, children[0]!.name)
  }
  const candidates = new Map<string, Candidate>()
  const ignored: string[] = []
  const add = (candidate: Candidate) => { if (!candidates.has(candidate.id)) candidates.set(candidate.id, candidate) }
  const addFile = (kind: 'skill' | 'agent' | 'command', name: string, file: string) => {
    if (isSafeName(name)) add(fileCandidate(kind, name, file))
    else ignored.push(`${name} (unsafe name)`)
  }
  for (const base of [path.join(root, '.claude'), root]) {
    for (const entry of list(path.join(base, 'skills'))) {
      const folder = path.join(base, 'skills', entry.name)
      if (fs.existsSync(path.join(folder, 'SKILL.md'))) addFile('skill', entry.name, folder)
    }
    for (const kind of ['agent', 'command'] as const) {
      for (const entry of list(path.join(base, `${kind}s`))) {
        if (entry.isFile() && entry.name.endsWith('.md')) addFile(kind, entry.name.slice(0, -3), path.join(base, `${kind}s`, entry.name))
      }
    }
  }
  // A folder that is itself one skill.
  if (fs.existsSync(path.join(root, 'SKILL.md')) && ![...candidates.values()].some(candidate => candidate.kind === 'skill')) {
    const named = frontmatter(fs.readFileSync(path.join(root, 'SKILL.md'), 'utf8')).name
    const fallback = (root === staged.content ? staged.sourceName.replace(/\.zip$/i, '') : path.basename(root)).replace(/-(main|master)$/, '')
    addFile('skill', named || fallback, root)
  }
  for (const file of [path.join(root, '.mcp.json'), path.join(root, 'mcp.json')]) {
    try {
      const text = fs.readFileSync(file, 'utf8')
      const servers = (JSON.parse(text) as { mcpServers?: unknown }).mcpServers
      if (!isObject(servers)) continue
      for (const name of Object.keys(servers).sort()) {
        const raw = memberText(text, ['mcpServers'], name)
        if (name && raw !== undefined) add({ id: `mcpServer|${name}`, kind: 'mcpServer', name, raw, fileCount: 1, preview: '', findings: serverFindings(raw) })
      }
    } catch { /* no server file, or not JSON */ }
  }
  for (const name of ['settings.json', 'settings.local.json', 'hooks', '.claude/settings.json', '.claude/settings.local.json', '.claude/hooks']) {
    if (fs.existsSync(path.join(root, name))) ignored.push(`${name}: settings and hooks can run commands or change permissions, so they are never imported`)
  }
  if (fs.existsSync(path.join(root, 'CLAUDE.md'))) ignored.push('CLAUDE.md: memory files are not importable')
  if (!candidates.size) throw new Error('No skills, agents, commands or servers were found in that.')
  return { staged, candidates: [...candidates.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)), ignored }
}

/** One change that brings the chosen items into the Library, so one undo takes them all out. */
export function planImport(scan: Scan, ids: string[], policy: Policy, acknowledged: boolean, library: string): Plan {
  const chosen = scan.candidates.filter(candidate => ids.includes(candidate.id))
  if (!chosen.length) throw new Error('Tick the items you want to bring in.')
  if (!acknowledged && chosen.some(runsCode)) throw new Error('Some chosen items run code on your computer. Read them, then tick the box to confirm.')
  const changes: Change[] = []
  const warnings: string[] = []
  const serversFile = path.join(library, 'mcp.json')
  const current = fs.existsSync(serversFile) ? fs.readFileSync(serversFile, 'utf8') : undefined
  /** Names already given to earlier items of this same import. */
  const reserved = new Set<string>()
  const free = (name: string, taken: (candidate: string) => boolean) => {
    if (!taken(name) || policy === 'overwrite') return name
    if (policy === 'fail') throw new Error(`The Library already has something called "${name}". Choose "Keep both" or "Replace".`)
    let suffix = 1, next = `${name}-copy`
    while (taken(next)) next = `${name}-copy-${++suffix}`
    return next
  }
  for (const candidate of chosen) {
    if (candidate.kind === 'mcpServer') {
      const safe = redact(candidate.raw!)
      if (!safe) throw new Error(`Could not safely remove the secrets from ${candidate.name}.`)
      if (safe.replaced) warnings.push(`${candidate.name}: ${safe.replaced} secret value${safe.replaced === 1 ? '' : 's'} will not be saved; references are kept instead.`)
      if (safe.variables.length) warnings.push(`${candidate.name} needs these environment variables: ${safe.variables.join(', ')}.`)
      const entry = (name: string) => (current === undefined ? undefined : memberText(current, ['mcpServers'], name))
      const key = free(candidate.name, name => entry(name) !== undefined || reserved.has(`server:${name}`))
      reserved.add(`server:${key}`)
      changes.push({ type: 'member', file: serversFile, root: library, objectPath: ['mcpServers'], key, raw: safe.text, previousHash: hashJson(entry(key)) })
      continue
    }
    const file = (name: string) => path.join(library, `${candidate.kind}s`, candidate.kind === 'skill' ? name : `${name}.md`)
    const to = file(free(candidate.name, name => hashPath(file(name)) !== undefined || reserved.has(file(name))))
    reserved.add(to)
    changes.push({ type: 'path', from: candidate.path!, to, root: library, sourceHash: hashPath(candidate.path!)!, previousHash: hashPath(to) })
  }
  const count = chosen.length === 1 ? '1 item' : `${chosen.length} items`
  return { summary: `Import ${count} from ${scan.staged.sourceName} into the Library`, describes: `Add ${chosen.map(c => c.name).join(', ')} to ${library}`, warnings, changes }
}
