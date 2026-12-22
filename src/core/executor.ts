import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { readJson } from './fsutil'
import { hashJson, hashPath } from './hash'
import { isEmptyObject, memberText, missingLevels, removeMember, setMember } from './json-edit'
import { isInside, realLocation } from './paths'
import type { Change, Plan } from './planner'

interface Step {
  path: string
  /** Fingerprint of what was left there; undo refuses when it differs. undefined: nothing was left. */
  resultHash?: string
  previousHash?: string
  /** Set when what was there before was a link; it is recreated rather than copied. */
  previousLink?: string
  backup?: string
  createdFolders: string[]
  member?: { objectPath: string[]; key: string; previous?: string; createdLevels: number; createdFile: boolean }
}

/** Everything needed to take one change back. Kept in the app's own folder, readable only by its owner. */
export interface Receipt {
  id: string
  createdAt: string
  summary: string
  steps: Step[]
}

const CHANGED = (where: string) => new Error(`${where} changed since the preview or the change. Nothing was written.`)

const isLink = (file: string) => { try { return fs.lstatSync(file).isSymbolicLink() } catch { return false } }
const copy = (from: string, to: string) => fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true })

export class History {
  constructor(private readonly root: string) {}

  private folder = (id: string) => path.join(this.root, id)

  list(): Receipt[] {
    let names: string[] = []
    try { names = fs.readdirSync(this.root) } catch { /* no history yet */ }
    return names.flatMap((name): Receipt[] => {
      const saved = readJson(path.join(this.root, name, 'receipt.json')) as unknown as (Receipt & Step) | undefined
      if (!saved) return []
      // Receipts from the first version held one change without a list.
      if (!saved.steps) return [{ id: saved.id, createdAt: saved.createdAt, summary: saved.summary, steps: [{ ...saved, backup: 'previous' }] }]
      return [saved]
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  private save(receipt: Receipt) {
    writeAtomic(path.join(this.folder(receipt.id), 'receipt.json'), JSON.stringify(receipt), 0o600)
  }

  /** Re-checks everything, saves what undo needs before each step, and rolls back if a later step fails. */
  apply(plan: Plan): Receipt {
    for (const change of plan.changes) check(change)
    const receipt: Receipt = { id: randomUUID(), createdAt: new Date().toISOString(), summary: plan.summary, steps: [] }
    fs.mkdirSync(this.folder(receipt.id), { recursive: true, mode: 0o700 })
    try {
      for (const change of plan.changes) this.perform(change, receipt)
    } catch (error) {
      for (const step of [...receipt.steps].reverse()) this.revert(receipt.id, step, false)
      fs.rmSync(this.folder(receipt.id), { recursive: true, force: true })
      throw error
    }
    return receipt
  }

  private perform(change: Change, receipt: Receipt) {
    check(change)
    if (change.type === 'member') {
      const { objectPath, key, raw } = change
      const exists = fs.existsSync(change.file)
      const file = exists ? fs.realpathSync(change.file) : change.file
      const text = exists ? fs.readFileSync(file, 'utf8') : '{}\n'
      const previous = memberText(text, objectPath, key)
      const next = raw === undefined ? removeMember(text, objectPath, key) : setMember(text, objectPath, key, raw)
      const step: Step = {
        path: file, resultHash: hashJson(raw), previousHash: change.previousHash, createdFolders: missingFolders(file),
        member: { objectPath, key, previous, createdLevels: raw === undefined ? 0 : missingLevels(text, objectPath), createdFile: !exists },
      }
      receipt.steps.push(step)
      this.save(receipt)
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true })
        // Claude Code writes its state file often: check once more right before replacing it.
        if (exists && fs.readFileSync(file, 'utf8') !== text) throw CHANGED(change.file)
        if (exists) writeAtomic(file, next, fs.statSync(file).mode & 0o777)
        else writeNew(file, next, change.root ? 0o644 : 0o600, change.file)
      } catch (error) {
        receipt.steps.pop()
        removeEmpty(step.createdFolders)
        throw error
      }
      return
    }

    const to = change.type === 'remove' ? change.path : change.to
    const previousHash = change.type === 'remove' ? change.hash : change.previousHash
    const step: Step = { path: to, previousHash, createdFolders: missingFolders(to) }
    if (previousHash !== undefined) {
      if (isLink(to)) step.previousLink = fs.readlinkSync(to)
      else {
        step.backup = `previous-${receipt.steps.length}`
        const backup = path.join(this.folder(receipt.id), step.backup)
        copy(to, backup)
        if (hashPath(backup) !== previousHash) throw new Error('The backup did not match, so nothing was changed.')
      }
    }
    if (change.type === 'path') step.resultHash = change.sourceHash
    receipt.steps.push(step)
    this.save(receipt)
    let linked = false
    try {
      if (change.type === 'path') replaceWithCopy(change.from, to, change.sourceHash)
      else if (change.type === 'link') {
        fs.mkdirSync(path.dirname(to), { recursive: true })
        swapIn(to, temp => fs.symlinkSync(change.target, temp, process.platform === 'win32' && fs.statSync(change.target).isDirectory() ? 'junction' : null))
        linked = true
        // Read back what was made: how a link reads differs between systems.
        step.resultHash = hashPath(to)
        this.save(receipt)
      } else fs.rmSync(to, { recursive: true, force: true })
    } catch (error) {
      // A removal can fail halfway, and a link is already in place once it has a fingerprint. Those keep their step,
      // so the rollback in apply() restores them from the backup.
      if (change.type === 'remove' || (change.type === 'link' && linked)) throw error
      receipt.steps.pop()
      removeEmpty(step.createdFolders)
      throw error
    }
  }

  private revert(id: string, step: Step, checked: boolean) {
    const { member } = step
    if (member) {
      if (!fs.existsSync(step.path)) {
        if (step.resultHash !== undefined) throw CHANGED(step.path)
        fs.writeFileSync(step.path, '{}\n', { mode: 0o600 })
      }
      const text = fs.readFileSync(step.path, 'utf8')
      if (checked && hashJson(memberText(text, member.objectPath, member.key)) !== step.resultHash) throw CHANGED(`${step.path} (${member.key})`)
      let next = member.previous === undefined ? removeMember(text, member.objectPath, member.key)
        : setMember(text, member.objectPath, member.key, member.previous)
      // Take away the objects this change created, deepest first, as long as nothing else has moved in.
      for (let level = 0; level < member.createdLevels; level++) {
        const depth = member.objectPath.length - level
        if (depth < 1 || !isEmptyObject(next, member.objectPath.slice(0, depth))) break
        next = removeMember(next, member.objectPath.slice(0, depth - 1), member.objectPath[depth - 1]!)
      }
      if (member.createdFile && isEmptyObject(next, [])) fs.rmSync(step.path)
      else writeAtomic(step.path, next, fs.statSync(step.path).mode & 0o777)
    } else if (step.previousHash === undefined) fs.rmSync(step.path, { recursive: true, force: true })
    else if (step.previousLink !== undefined) {
      fs.mkdirSync(path.dirname(step.path), { recursive: true })
      swapIn(step.path, temp => fs.symlinkSync(step.previousLink!, temp))
    } else {
      const backup = path.join(this.folder(id), step.backup ?? 'previous')
      if (hashPath(backup) !== step.previousHash) throw new Error('The saved copy is damaged, so nothing was changed.')
      replaceWithCopy(backup, step.path, step.previousHash)
    }
    removeEmpty(step.createdFolders)
  }

  /** Refuses when anything left behind has since been edited, so undo never destroys newer work. */
  undo(id: string): void {
    const receipt = this.list().find(entry => entry.id === id)
    if (!receipt) throw new Error('That change is no longer in History.')
    for (const step of receipt.steps) {
      if (step.member) {
        const text = fs.existsSync(step.path) ? fs.readFileSync(step.path, 'utf8') : '{}'
        if (hashJson(memberText(text, step.member.objectPath, step.member.key)) !== step.resultHash) throw CHANGED(`${step.path} (${step.member.key})`)
      } else if (hashPath(step.path) !== step.resultHash) throw CHANGED(step.path)
    }
    for (const step of receipt.steps) {
      if (step.member || step.previousHash === undefined || step.previousLink !== undefined) continue
      if (hashPath(path.join(this.folder(id), step.backup ?? 'previous')) !== step.previousHash) throw new Error('A saved copy is damaged, so nothing was changed.')
    }
    // Each finished step leaves the receipt, so an undo that is interrupted picks up where it stopped.
    while (receipt.steps.length) {
      this.revert(id, receipt.steps.at(-1)!, true)
      receipt.steps.pop()
      if (receipt.steps.length) this.save(receipt)
    }
    fs.rmSync(this.folder(id), { recursive: true, force: true })
  }
}

/** Throws unless the change still matches what is on disk. */
function check(change: Change) {
  if (change.type === 'member') {
    const exists = fs.existsSync(change.file)
    if (exists && change.root && !isInside(change.file, change.root)) throw new Error(`${change.file} leads outside its folder.`)
    if (!exists && change.root && !isInside(path.dirname(change.file), change.root)) throw new Error(`${path.dirname(change.file)} leads outside its folder.`)
    const text = exists ? fs.readFileSync(change.file, 'utf8') : '{}'
    if (hashJson(memberText(text, change.objectPath, change.key)) !== change.previousHash) throw CHANGED(`${change.file} (${change.key})`)
    return
  }
  const to = change.type === 'remove' ? change.path : change.to
  if (hashPath(to) !== (change.type === 'remove' ? change.hash : change.previousHash)) throw CHANGED(to)
  if (!isInside(path.dirname(to), change.root)) throw new Error(`${path.dirname(to)} leads outside the folders Loadout manages.`)
  if (change.type === 'path' && hashPath(change.from) !== change.sourceHash) throw CHANGED(change.from)
  if (change.type === 'link' && !fs.existsSync(change.target)) throw CHANGED(change.target)
}

function writeAtomic(file: string, text: string, mode: number) {
  const temp = path.join(path.dirname(file), `.loadout-tmp-${randomUUID()}`)
  try {
    fs.writeFileSync(temp, text, { mode })
    fs.chmodSync(temp, mode)
    fs.renameSync(temp, file)
  } finally {
    fs.rmSync(temp, { force: true })
  }
}

/** Creates a file that the preview saw as missing. If something else has created it since, that file wins. */
function writeNew(file: string, text: string, mode: number, shown: string) {
  const temp = path.join(path.dirname(file), `.loadout-tmp-${randomUUID()}`)
  try {
    fs.writeFileSync(temp, text, { mode })
    fs.chmodSync(temp, mode)
    try { fs.linkSync(temp, file) } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw CHANGED(shown)
      // Some file systems have no hard links.
      try { fs.writeFileSync(file, text, { mode, flag: 'wx' }) } catch (second) {
        throw (second as NodeJS.ErrnoException).code === 'EEXIST' ? CHANGED(shown) : second
      }
    }
  } finally {
    fs.rmSync(temp, { force: true })
  }
}

/** Builds the new entry beside the target, then swaps it in. The old one is only removed once the new one is there. */
function swapIn(to: string, build: (temp: string) => void) {
  const tag = randomUUID()
  const temp = path.join(path.dirname(to), `.loadout-tmp-${tag}`)
  const aside = path.join(path.dirname(to), `.loadout-old-${tag}`)
  let stranded = false
  try {
    build(temp)
    const occupied = isLink(to) || fs.existsSync(to)
    if (occupied) fs.renameSync(to, aside)
    try { fs.renameSync(temp, to) } catch (error) {
      if (occupied) {
        try { fs.renameSync(aside, to) } catch {
          stranded = true
          throw new Error(`${to} could not be replaced, and could not be put back. Your original is safe at ${aside}`)
        }
      }
      throw error
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
    if (!stranded) fs.rmSync(aside, { recursive: true, force: true })
  }
}

function replaceWithCopy(from: string, to: string, expected: string) {
  fs.mkdirSync(path.dirname(to), { recursive: true })
  swapIn(to, temp => {
    copy(from, temp)
    if (hashPath(temp) !== expected) throw new Error('The copy did not match the original, so it was discarded.')
  })
}

/** Folders that do not exist yet on the way to `target`, outermost first. */
function missingFolders(target: string): string[] {
  const missing: string[] = []
  let parent = path.dirname(isLink(target) ? target : realLocation(target))
  while (!fs.existsSync(parent)) {
    missing.unshift(parent)
    parent = path.dirname(parent)
  }
  return missing
}

function removeEmpty(folders: string[]) {
  for (const folder of [...folders].reverse()) {
    try { fs.rmdirSync(folder) } catch { /* something else is in it now */ }
  }
}
