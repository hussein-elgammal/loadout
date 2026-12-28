import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { hideServers, SCRIPTS, type Line } from './checks'
import { installed } from './details'
import { openRegular } from './fsutil'
import type { Item } from './types'

/**
 * Remembers what an item looked like, so a skill that was fine when it was added and changed later can be pointed out.
 * Only fingerprints of files and lines are kept, never their text: new lines are read from the file as it is now.
 */

/** A file in an item. No `sum` means that it could not be read. `lines` has a short fingerprint per line of text. */
interface Mark { sum?: string; lines?: string[] }
interface Print { files: Map<string, Mark>; /** The item is one file and not a folder. */ single: boolean; /** There were too many files to look at all of them. */ more: boolean; newest: number }
interface Saved { version: 1; key: string; at: string; reviewed: boolean; more: boolean; files: Record<string, Mark> }

/** What a row says about a changed item. `lost`: Loadout's own record is damaged, so it cannot tell what changed. */
export interface Changed { since?: string; reviewed: boolean; files: number; lost?: boolean }
export interface ChangedFile { name: string; what: 'new' | 'changed' | 'removed' | 'unread'; added: number; lines: Line[] }
export interface Changes extends Changed { list: ChangedFile[]; /** Not every file could be compared. */ partly: boolean }

const MOST_FILES = 5000, LARGEST_TEXT = 500_000, MOST_LINES = 200, LONGEST_LINE = 500
/** A file touched this recently may still be part of an install, so what is there is not remembered as the start yet. */
export const SETTLED = 5000

const sha = (data: string | Buffer) => createHash('sha256').update(data)
const lineSum = (line: string) => sha(line).digest('base64').slice(0, 12)
const splitLines = (text: string) => text.split(/\r\n?|\n/)

/** Files already read, so a refresh only opens the ones that changed. */
const marked = new Map<string, { stamp: string; mark: Mark }>()

/** Settings files can hold keys, so only Markdown and scripts are ever compared line by line. */
const isText = (name: string, head: Buffer) => /\.(md|txt)$/i.test(name) || SCRIPTS.has(path.extname(name).slice(1).toLowerCase()) || head.subarray(0, 2).toString() === '#!'

function markOf(file: string, info: fs.Stats): Mark {
  const stamp = [info.ino, info.size, info.mtimeMs, info.ctimeMs].join(' '), known = marked.get(file)
  if (known?.stamp === stamp) return known.mark
  const handle = openRegular(file), hash = createHash('sha256'), kept: Buffer[] = []
  try {
    const buffer = Buffer.alloc(1 << 20)
    for (let size; (size = fs.readSync(handle, buffer, 0, buffer.length, null)) > 0;) {
      hash.update(buffer.subarray(0, size))
      if (info.size <= LARGEST_TEXT) kept.push(Buffer.from(buffer.subarray(0, size)))
    }
  } finally { fs.closeSync(handle) }
  const mark: Mark = { sum: hash.digest('base64') }, data = Buffer.concat(kept)
  if (info.size <= LARGEST_TEXT && isText(file, data)) mark.lines = splitLines(data.toString('utf8')).filter(line => line.trim()).map(lineSum)
  marked.set(file, { stamp, mark })
  return mark
}

/** Where an item's files really are. A skill is often a link to a folder somewhere else. */
function rootOf(item: Item): string | undefined {
  if (item.kind === 'memory' || item.kind === 'mcpServer') return undefined
  const place = item.kind === 'plugin' ? installed(item)?.root : item.path
  try { return place ? fs.realpathSync(place) : undefined } catch { return undefined }
}

/** Written by Git, the system, Python or Claude Code while an item is only being used. */
function ignored(name: string, entry: fs.Dirent, plugin: boolean): boolean {
  if (entry.name === '.git' || entry.name === '.DS_Store') return true
  if (entry.isFile() && entry.name.endsWith('.pyc') && path.basename(path.dirname(name)) === '__pycache__') return true
  return plugin && (name === '.orphaned_at' || path.dirname(name) === '.in_use' && /^\d+$/.test(entry.name))
}

function printOf(root: string, plugin: boolean): Print {
  const print: Print = { files: new Map(), single: !fs.statSync(root).isDirectory(), more: false, newest: 0 }
  const add = (file: string, name: string) => {
    try {
      const info = fs.lstatSync(file)
      print.newest = Math.max(print.newest, info.ctimeMs)
      // A link inside the item is not followed. Where it points is what counts.
      print.files.set(name, info.isSymbolicLink() ? { sum: `link ${fs.readlinkSync(file)}` } : info.isFile() ? markOf(file, info) : { sum: 'special' })
    } catch { print.files.set(name, {}) }
  }
  const walk = (dir: string) => {
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)) } catch { return void print.files.set(`${path.relative(root, dir)}${path.sep}`, {}) }
    const folders: string[] = []
    for (const entry of entries) {
      const file = path.join(dir, entry.name), name = path.relative(root, file)
      if (ignored(name, entry, plugin)) continue
      if (entry.isDirectory()) { folders.push(file); continue }
      if (print.files.size >= MOST_FILES) { print.more = true; return }
      add(file, name)
    }
    for (const next of folders) { if (print.more) return; walk(next) }
  }
  if (print.single) add(root, path.basename(root))
  else walk(root)
  return print
}

/** What differs, by file name. An unreadable file or folder is never reported as removed or changed. */
function differences(before: Saved, now: Print): { name: string; what: ChangedFile['what'] }[] {
  const out: { name: string; what: ChangedFile['what'] }[] = []
  const unreadFolders = [...now.files].flatMap(([name, mark]) => (!mark.sum && name.endsWith(path.sep) ? [name] : []))
  const under = (name: string, folders: string[]) => folders.some(folder => folder === path.sep || name.startsWith(folder))
  const unreadBefore = Object.keys(before.files).filter(name => !before.files[name]!.sum && name.endsWith(path.sep))
  for (const [name, mark] of now.files) {
    const old = Object.hasOwn(before.files, name) ? before.files[name] : undefined
    if (!mark.sum) { if (old?.sum || !old) out.push({ name, what: 'unread' }) }
    else if (!old) { if (!before.more || under(name, unreadBefore)) out.push({ name, what: 'new' }) }
    else if (old.sum !== mark.sum) out.push({ name, what: 'changed' })
  }
  // With too many files, one that was not reached may still be there.
  if (!now.more) for (const name of Object.keys(before.files)) if (!now.files.has(name) && !name.endsWith(path.sep) && !under(name, unreadFolders)) out.push({ name, what: 'removed' })
  return out
}

/** The lines that were not there before. One that was only moved does not count. */
function newLines(file: string, name: string, before: string[] | undefined): Line[] {
  let text: string
  const handle = openRegular(file)
  try { text = fs.readFileSync(handle, 'utf8') } finally { fs.closeSync(handle) }
  const left = new Map<string, number>()
  for (const sum of before ?? []) left.set(sum, (left.get(sum) ?? 0) + 1)
  const lines = splitLines(text).flatMap((line, index): Line[] => {
    if (!line.trim()) return []
    const sum = lineSum(line), count = left.get(sum) ?? 0
    if (count) { left.set(sum, count - 1); return [] }
    const shown = line.trimEnd()
    return [{ line: index + 1, text: shown.length > LONGEST_LINE ? `${shown.slice(0, LONGEST_LINE)}… (${shown.length - LONGEST_LINE} more characters)` : shown }]
  })
  return /\.md$/i.test(name) ? hideServers(text, lines) : lines
}

const digest = (print: Print) => sha(JSON.stringify([print.more, [...print.files].map(([name, mark]) => [name, mark.sum])])).digest('hex')
// The path tells accounts and projects apart. For a plugin it is the plugins folder, which stays the same after an update.
const keyOf = (item: Item) => `${item.kind}\n${item.name}\n${item.path}`

export class Reviewed {
  /** What the details window shows, so that only this is accepted as reviewed. */
  private shown?: { key: string; digest: string }
  constructor(private readonly folder: string) {}

  private file(key: string) { return path.join(this.folder, `${sha(key).digest('hex')}.json`) }

  /** undefined: never seen before. 'lost': there is a record, but it cannot be used, and that must not pass as unchanged. */
  private saved(key: string): Saved | 'lost' | undefined {
    try {
      const found = JSON.parse(fs.readFileSync(this.file(key), 'utf8')) as Saved
      const good = found?.version === 1 && found.key === key && typeof found.at === 'string' && found.files && typeof found.files === 'object'
        && Object.values(found.files).every(mark => mark && typeof mark === 'object' && (mark.lines === undefined || Array.isArray(mark.lines)))
      return good ? found : 'lost'
    } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : 'lost' }
  }

  private save(key: string, print: Print, reviewed: boolean) {
    const data: Saved = { version: 1, key, at: new Date().toISOString(), reviewed, more: print.more, files: Object.fromEntries(print.files) }
    fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 })
    const file = this.file(key), temporary = `${file}.${process.pid}.tmp`
    try {
      fs.writeFileSync(temporary, JSON.stringify(data), { mode: 0o600 })
      fs.renameSync(temporary, file)
    } finally { fs.rmSync(temporary, { force: true }) }
  }

  private look(item: Item) {
    const root = rootOf(item)
    if (!root) return undefined
    const key = keyOf(item)
    try { return { key, root, print: printOf(root, item.kind === 'plugin'), before: this.saved(key) } } catch { return undefined }
  }

  /**
   * By item id, only the items that changed. One seen for the first time is remembered as it is now, unless it may
   * still be installing. `again` asks for another check for those.
   */
  async check(items: Item[]): Promise<{ changed: Record<string, Changed>; again: boolean }> {
    const all: [string, Changed][] = []
    let again = false
    for (const item of items) {
      const found = this.look(item)
      if (found?.before === 'lost') all.push([item.id, { reviewed: false, files: 0, lost: true }])
      else if (found?.before) {
        const files = differences(found.before, found.print).filter(entry => entry.what !== 'unread').length
        if (files) all.push([item.id, { since: found.before.at, reviewed: found.before.reviewed, files }])
      } else if (found) {
        const age = Date.now() - found.print.newest
        // A time in the future comes from a clock that was set back, and waiting for it could take forever.
        if (Math.abs(age) <= SETTLED) again = true
        else try { this.save(found.key, found.print, false) } catch { /* tried again at the next check */ }
      }
      await new Promise(next => setImmediate(next))
    }
    return { changed: Object.fromEntries(all), again }
  }

  /** Everything that changed in one item, for its details. */
  show(item: Item): Changes | undefined {
    this.shown = undefined
    const found = this.look(item)
    if (!found?.before) return undefined
    const { key, root, print, before } = found
    this.shown = { key, digest: digest(print) }
    if (before === 'lost') return { reviewed: false, files: 0, lost: true, list: [], partly: false }
    const different = differences(before, print), changed = different.filter(entry => entry.what !== 'unread')
    if (!changed.length) return undefined
    let left = MOST_LINES
    const list = changed.map(({ name, what }): ChangedFile => {
      const mark = print.files.get(name), old = Object.hasOwn(before.files, name) ? before.files[name] : undefined
      if (what === 'removed' || !mark?.lines || what === 'changed' && !old?.lines) return { name, what, added: 0, lines: [] }
      try {
        const lines = newLines(print.single ? root : path.join(root, name), name, old?.lines), shown = lines.slice(0, left)
        left -= shown.length
        return { name, what, added: lines.length, lines: shown }
      } catch { return { name, what, added: 0, lines: [] } }
    })
    return { since: before.at, reviewed: before.reviewed, files: changed.length, list, partly: print.more || before.more || [...print.files.values()].some(mark => !mark.sum) }
  }

  /** Remembers the item as it was shown. Refuses when it changed again in the meantime. */
  accept(item: Item): { done?: string; error?: string } {
    const found = this.look(item), shown = this.shown
    this.shown = undefined
    if (!found || !shown || shown.key !== found.key || shown.digest !== digest(found.print)) return { error: 'It changed again since you opened this. Look at it once more.' }
    try { this.save(found.key, found.print, true) } catch { return { error: 'Loadout could not save that. Check that there is room on the disk.' } }
    return { done: `${item.name} is marked as reviewed.` }
  }
}
