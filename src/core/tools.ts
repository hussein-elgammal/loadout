import fs from 'node:fs'
import path from 'node:path'
import { readRegular, isDirectory } from './fsutil'

/** Other coding tools, Global setup only, read only. Paths follow each tool's own documented layout. */
export interface ToolItem { kind: 'Instructions' | 'Skills' | 'Agents' | 'Commands' | 'MCP Servers' | 'Memories' | 'Settings' | 'Profiles'; name: string; path: string; detail?: string }
type ToolId = 'dsh'
export interface Tool { id: ToolId; name: string; folder: string; items: ToolItem[]; issues: string[] }

function entries(dir: string): string[] {
  try { return fs.readdirSync(dir).filter(name => !name.startsWith('.')).sort() } catch { return [] }
}

function read(file: string): string | undefined {
  try { return fs.statSync(file).size <= 2_000_000 ? readRegular(file) : undefined } catch { return undefined }
}

function documents(dir: string, kind: ToolItem['kind'], suffix = '.md'): ToolItem[] {
  return entries(dir).filter(name => name.endsWith(suffix)).map(name => ({ kind, name: name.slice(0, -suffix.length), path: path.join(dir, name) }))
}

function skills(dir: string): ToolItem[] {
  return entries(dir).filter(name => fs.existsSync(path.join(dir, name, 'SKILL.md')))
    .map(name => ({ kind: 'Skills', name, path: path.join(dir, name, 'SKILL.md') }))
}

function file(folder: string, name: string, kind: ToolItem['kind']): ToolItem[] {
  return fs.existsSync(path.join(folder, name)) ? [{ kind, name, path: path.join(folder, name) }] : []
}

/** Only tools whose folder exists are returned. `env` honours each tool's own override of that folder. */
export function otherTools(home: string, env: Record<string, string | undefined> = {}): Tool[] {
  const tools: Tool[] = []
  const add = (id: ToolId, name: string, folder: string, scan: (tool: Tool) => void) => {
    if (!isDirectory(folder)) return
    const tool: Tool = { id, name, folder, items: [], issues: [] }
    scan(tool)
    tools.push(tool)
  }

  add('dsh', 'DeepSeek Harness', env.DSH_HOME || path.join(home, '.dsh'), tool => {
    const profiles = path.join(tool.folder, 'profiles')
    tool.items.push(
      ...file(tool.folder, 'settings.yaml', 'Settings'),
      ...entries(profiles).filter(name => isDirectory(path.join(profiles, name))).map(name => ({ kind: 'Profiles' as const, name, path: path.join(profiles, name) })),
      ...skills(path.join(tool.folder, 'skills')), ...skills(env.DSH_AGENTS_HOME ? path.join(env.DSH_AGENTS_HOME, 'skills') : path.join(home, '.agents', 'skills')),
    )
  })
  return tools
}

export interface ToolProfile extends Omit<Tool, 'id'> { id: string; profile: string }

/** Every other tool that is on disk, read from its default folder. */
export function toolProfiles(home: string, env: Record<string, string | undefined> = {}): ToolProfile[] {
  return otherTools(home, env).map(tool => ({ ...tool, profile: 'Default' }))
}
