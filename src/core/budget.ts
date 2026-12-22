import { readRegular } from './fsutil'
import fs from 'node:fs'
import path from 'node:path'
import { projectSlug } from './sessions'
import type { Account, Row } from './types'

export interface Budget { tokens: number; parts: { label: string; tokens: number }[] }

/** A rough rule for English text. Claude Code's own /context gives the real figure. */
const estimate = (characters: number) => Math.ceil(characters / 4)

function text(file: string): string {
  try { return fs.statSync(file).size <= 1_000_000 ? readRegular(file) : '' } catch { return '' }
}

/**
 * What is read into every session, as far as files alone can tell: instruction files in full, the memory index,
 * and one name-and-description line per skill, agent and command. MCP tools and plugin contents are not counted.
 */
export function contextBudget(account: Account, rows: Row[], project?: string): Budget {
  const totals = new Map<string, number>()
  const add = (label: string, characters: number) => { if (characters) totals.set(label, (totals.get(label) ?? 0) + characters) }
  for (const { item, status } of rows) {
    if (status !== 'active') continue
    if (item.kind === 'memory') add('CLAUDE.md files', text(item.path).length)
    else if (item.kind === 'skill' || item.kind === 'agent' || item.kind === 'command') {
      const manifest = text(item.kind === 'skill' ? path.join(item.path, 'SKILL.md') : item.path)
      const description = /^---\r?\n[\s\S]*?^description:[ \t]*(.+?)\r?$/m.exec(manifest.slice(0, 4096))?.[1] ?? ''
      add('Skill, agent and command descriptions', item.name.length + description.length + 4)
    }
  }
  if (project) {
    const index = text(path.join(account.configDirectory, 'projects', projectSlug(project), 'memory', 'MEMORY.md'))
    add('Memory index', index.split('\n').slice(0, 200).join('\n').length)
  }
  const parts = [...totals].map(([label, characters]) => ({ label, tokens: estimate(characters) }))
  return { tokens: parts.reduce((sum, part) => sum + part.tokens, 0), parts }
}
