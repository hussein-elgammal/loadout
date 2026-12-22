import fs from 'node:fs'
import path from 'node:path'

/** Real location of a path, resolving links in the part that already exists. */
export function realLocation(target: string): string {
  const rest: string[] = []
  let current = path.resolve(target)
  for (;;) {
    try { return path.join(fs.realpathSync(current), ...rest) } catch { /* not there yet */ }
    try { fs.lstatSync(current); throw new Error(`${current} is a broken link.`) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    const parent = path.dirname(current)
    if (parent === current) return path.resolve(target)
    rest.unshift(path.basename(current))
    current = parent
  }
}

export function isInside(target: string, root: string): boolean {
  const relative = path.relative(realLocation(root), realLocation(target))
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
}

/** A name becomes one path component, so it must not be able to climb out or hide. */
export function isSafeName(name: string): boolean {
  return name.length > 0 && name.length <= 128 && !name.startsWith('.') && !/[\\/\0:*?"<>|]/.test(name) && !/[. ]$/.test(name)
}

/** Refuses trees that hold links or are unreasonably large, before anything is copied or replaced. */
export function checkTree(root: string): void {
  let files = 0, bytes = 0
  const walk = (current: string) => {
    const stat = fs.lstatSync(current)
    if (stat.isSymbolicLink()) throw new Error(`${current} is a link. Loadout does not copy or replace links yet.`)
    if (stat.isDirectory()) for (const name of fs.readdirSync(current)) walk(path.join(current, name))
    else if (!stat.isFile()) throw new Error(`${current} is not a normal file.`)
    else { files += 1; bytes += stat.size }
    if (files > 2000 || bytes > 50_000_000) throw new Error('This item is too large to copy (over 2,000 files or 50 MB).')
  }
  walk(root)
}

/** Whether opening this folder could start a program instead of showing its files. */
export function mayLaunch(folder: string, platform: NodeJS.Platform): boolean {
  // macOS treats many folder names with an extension as one launchable package. There is no full list, so any extension counts.
  return platform === 'darwin' && path.extname(folder) !== ''
}
