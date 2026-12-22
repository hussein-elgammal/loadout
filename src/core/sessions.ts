import fs from 'node:fs'
import path from 'node:path'
import { openRegular, isObject, type Json } from './fsutil'
import type { Account } from './types'

/** Claude Code names a project's folder after its path, with everything but letters and digits replaced. */
export const projectSlug = (project: string) => project.replace(/[^A-Za-z0-9]/g, '-')

export interface MemoryNote { name: string; file: string; project?: string; folder: string; description?: string }

export interface Session {
  id: string
  file: string
  folder: string
  /** Where the session ran, as written in the log itself. */
  cwd?: string
  title: string
  firstPrompt?: string
  lastPrompt?: string
  updatedAt: string
  bytes: number
}

/**
 * The known projects a session or note belongs to. Claude Code files both under a folder named after the project,
 * so two paths that differ only in punctuation share one, and then both show it.
 */
export function ownersOf(folder: string, cwd: string | undefined, projects: string[]): string[] {
  if (cwd && projects.includes(cwd)) return [cwd]
  return projects.filter(project => projectSlug(project) === folder)
}

const CHUNK = 128 * 1024
/** Logs already read, so a refresh only opens the ones that changed. */
const seen = new Map<string, { mtime: number; bytes: number; session?: Session }>()

function entries(dir: string): fs.Dirent[] {
  try { return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)) } catch { return [] }
}

/** Auto memory: `<account>/projects/<project>/memory/*.md`. */
export function memoryNotes(account: Account, knownProjects: string[]): MemoryNote[] {
  const root = path.join(account.configDirectory, 'projects')
  // Two paths can share one folder name; both are named then.
  const known = new Map<string, string>()
  for (const project of knownProjects) {
    const slug = projectSlug(project), other = known.get(slug)
    known.set(slug, other ? `${other}, ${project}` : project)
  }
  return entries(root).filter(entry => entry.isDirectory()).flatMap(folder => {
    const dir = path.join(root, folder.name, 'memory')
    return entries(dir).filter(entry => entry.isFile() && entry.name.endsWith('.md')).map(entry => {
      const file = path.join(dir, entry.name)
      const head = readPart(file, 0, 4096)
      const description = /^---\r?\n[\s\S]*?^description:[ \t]*(.+?)\r?$/m.exec(head)?.[1]?.slice(0, 160)
      return { name: entry.name, file, project: known.get(folder.name), folder: folder.name, description }
    })
  })
}

function readPart(file: string, start: number, length: number): string {
  let handle: number | undefined
  try {
    handle = openRegular(file)
    const buffer = Buffer.alloc(length)
    return buffer.toString('utf8', 0, fs.readSync(handle, buffer, 0, length, start))
  } catch { return '' } finally {
    if (handle !== undefined) fs.closeSync(handle)
  }
}

/** Whole lines only: a chunk cut in the middle of a record is left out. */
function records(text: string): Json[] {
  return text.split('\n').flatMap(line => {
    try {
      const value: unknown = JSON.parse(line)
      return isObject(value) ? [value] : []
    } catch { return [] }
  })
}

/** What the person typed, not tool results, hook text or command wrappers. */
function prompt(record: Json): string | undefined {
  if (record.type !== 'user' || record.isMeta || record.isSidechain || record.isCompactSummary) return undefined
  const content = isObject(record.message) ? record.message.content : undefined
  const parts = typeof content === 'string' ? [content]
    : Array.isArray(content) ? content.flatMap(part => (isObject(part) && part.type === 'text' && typeof part.text === 'string' ? [part.text] : [])) : []
  return parts.map(text => text.trim()).find(text => text && !text.startsWith('<') && !text.startsWith('[Request interrupted'))
}

const line = (text: string | undefined, max: number) => text?.replace(/\s+/g, ' ').trim().slice(0, max) || undefined

/** Read only: the start and the end of each log, never the whole file. Subagent logs are left out. */
export function sessions(account: Account): Session[] {
  const root = path.join(account.configDirectory, 'projects')
  const found: Session[] = []
  for (const folder of entries(root).filter(entry => entry.isDirectory())) {
    for (const entry of entries(path.join(root, folder.name))) {
      const id = entry.name.slice(0, -'.jsonl'.length)
      if (!entry.isFile() || !entry.name.endsWith('.jsonl') || !/^[A-Za-z0-9-]+$/.test(id)) continue
      const file = path.join(root, folder.name, entry.name)
      let stat: fs.Stats
      try { stat = fs.statSync(file) } catch { continue }
      const before = seen.get(file)
      if (before && before.mtime === stat.mtimeMs && before.bytes === stat.size) {
        if (before.session) found.push(before.session)
        continue
      }
      seen.set(file, { mtime: stat.mtimeMs, bytes: stat.size })
      const head = records(readPart(file, 0, CHUNK))
      const tail = stat.size > CHUNK ? records(readPart(file, stat.size - CHUNK, CHUNK)) : head
      const latest = (type: string, key: string) => {
        for (const part of [tail, head]) {
          const value = part.findLast(record => record.type === type && typeof record[key] === 'string')?.[key]
          if (typeof value === 'string') return value
        }
        return undefined
      }
      const firstPrompt = line(head.map(prompt).find(Boolean), 300)
      const lastPrompt = line(latest('last-prompt', 'lastPrompt') ?? tail.map(prompt).findLast(Boolean), 300)
      // A file with no conversation in it is not something to resume.
      if (!firstPrompt && !lastPrompt) continue
      const cwd = head.find(record => typeof record.cwd === 'string')?.cwd
      const session: Session = {
        id, file, folder: folder.name, cwd: typeof cwd === 'string' ? cwd : undefined,
        title: line(latest('custom-title', 'customTitle') ?? latest('ai-title', 'aiTitle'), 120) ?? (firstPrompt ?? lastPrompt)!.slice(0, 120),
        firstPrompt, lastPrompt, updatedAt: stat.mtime.toISOString(), bytes: stat.size,
      }
      seen.set(file, { mtime: stat.mtimeMs, bytes: stat.size, session })
      found.push(session)
    }
  }
  return found.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}
