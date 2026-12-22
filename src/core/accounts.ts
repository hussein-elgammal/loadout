import fs from 'node:fs'
import path from 'node:path'
import type { Account } from './types'
import { isDirectory } from './fsutil'
import { realLocation } from './paths'

export function standardAccount(home: string): Account {
  return { name: 'Default', configDirectory: path.join(home, '.claude'), globalFile: path.join(home, '.claude.json') }
}

/** The standard setup first, then every `~/.claude-*` folder with its own state file or session history. */
export function discoverAccounts(home: string): Account[] {
  let names: string[] = []
  try { names = fs.readdirSync(home) } catch { /* no home, only the standard entry */ }
  const others = names.filter(name => name.startsWith('.claude-')).sort().flatMap((name): Account[] => {
    const folder = path.join(home, name)
    const own = ['.claude.json', 'projects'].some(entry => fs.existsSync(path.join(folder, entry)))
    if (!isDirectory(folder) || !own) return []
    const suffix = name.slice('.claude-'.length)
    return [{ name: suffix.charAt(0).toUpperCase() + suffix.slice(1), folder, configDirectory: folder, globalFile: path.join(folder, '.claude.json') }]
  })
  return [standardAccount(home), ...others]
}

/** True when `dir` is the Global folder of any account, so it must never be treated as a project's files. */
export function isAccountFolder(dir: string, accounts: Account[]): boolean {
  const same = (folder: string) => {
    try { return realLocation(folder) === realLocation(dir) } catch { return path.resolve(folder) === path.resolve(dir) }
  }
  return accounts.some(account => same(account.configDirectory))
}
