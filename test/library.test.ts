import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { discoverAccounts } from '../src/core/accounts'
import { contextBudget } from '../src/core/budget'
import { claudeCommand } from '../src/core/commands'
import { resolve } from '../src/core/resolver'
import { scan } from '../src/core/scanner'
import { memoryNotes, ownersOf, projectSlug, sessions } from '../src/core/sessions'

function fixture(run: (home: string, write: (file: string, text: string) => void) => void) {
  return () => {
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'loadout-')))
    const write = (file: string, text: string) => {
      const full = path.join(home, file)
      fs.mkdirSync(path.dirname(full), { recursive: true })
      fs.writeFileSync(full, text)
    }
    try { run(home, write) } finally { fs.rmSync(home, { recursive: true, force: true }) }
  }
}

const record = (value: object) => JSON.stringify(value)

test('sessions show a title, what was asked and where they ran, without reading tool results as prompts', fixture((home, write) => {
  const project = path.join(home, 'work/app.v2')
  const folder = `.claude/projects/${projectSlug(project)}`
  write(`${folder}/aaaa-1111.jsonl`, [
    record({ type: 'user', cwd: project, message: { content: '<command-name>/clear</command-name>' } }),
    record({ type: 'user', cwd: project, message: { content: 'fix the login page' } }),
    record({ type: 'user', message: { content: [{ type: 'tool_result', content: 'file text' }] } }),
    record({ type: 'custom-title', customTitle: 'Login fix' }),
    record({ type: 'last-prompt', lastPrompt: 'now add a test' }),
  ].join('\n') + '\n')
  write(`${folder}/bbbb-2222.jsonl`, record({ type: 'mode' }) + '\n')
  write(`${folder}/aaaa-1111/subagents/agent.jsonl`, record({ type: 'user', message: { content: 'inner' } }))
  const [only, ...others] = sessions(discoverAccounts(home)[0]!)
  assert.equal(others.length, 0)
  assert.deepEqual([only!.id, only!.title, only!.firstPrompt, only!.lastPrompt, only!.cwd], ['aaaa-1111', 'Login fix', 'fix the login page', 'now add a test', project])
}))

test('a long log is read from both ends only', fixture((home, write) => {
  const filler = record({ type: 'assistant', message: { content: 'x'.repeat(1000) } })
  write('.claude/projects/-p/cccc.jsonl', [record({ type: 'user', message: { content: 'first' } }), ...Array(400).fill(filler), record({ type: 'ai-title', aiTitle: 'At the end' })].join('\n'))
  const [session] = sessions(discoverAccounts(home)[0]!)
  assert.deepEqual([session!.firstPrompt, session!.title], ['first', 'At the end'])
}))

test('memory notes belong to their account and known project, and count towards the budget', fixture((home, write) => {
  const project = path.join(home, 'work/app')
  write('.claude.json', JSON.stringify({ projects: { [project]: {} } }))
  write('work/app/CLAUDE.md', 'x'.repeat(400))
  write('.claude/skills/deploy/SKILL.md', '---\nname: deploy\ndescription: Ship it\n---\nlong body that is not loaded up front'.padEnd(5000, '.'))
  write(`.claude/projects/${projectSlug(project)}/memory/MEMORY.md`, '- [One](one.md)\n')
  write('.claude/projects/-gone/memory/one.md', '---\ndescription: A note\n---\n')
  write('.claude-work/.claude.json', '{}')
  const [standard, work] = discoverAccounts(home)
  const notes = memoryNotes(standard!, [project])
  assert.deepEqual(notes.map(note => [note.name, note.project, note.description]), [['one.md', undefined, 'A note'], ['MEMORY.md', project, undefined]].sort((a, b) => (a[0] === 'one.md' ? -1 : 1) - (b[0] === 'one.md' ? -1 : 1)))
  assert.deepEqual(memoryNotes(work!, [project]), [])
  const budget = contextBudget(standard!, resolve(scan({ home, account: standard! }), project), project)
  assert.deepEqual(budget.parts.map(part => part.label).sort(), ['CLAUDE.md files', 'Memory index', 'Skill, agent and command descriptions'])
  assert.equal(budget.parts.find(part => part.label === 'CLAUDE.md files')!.tokens, 100)
  assert.equal(budget.parts.find(part => part.label.startsWith('Skill'))!.tokens, Math.ceil(('deploy'.length + 'Ship it'.length + 4) / 4))
}))

test('the resume command changes to the session folder and names the account', fixture((home, write) => {
  write('.claude-work/.claude.json', '{}')
  const work = discoverAccounts(home)[1]!
  assert.equal(claudeCommand(['--resume', 'aaaa-1111'], work, 'darwin', '/p/a b'), `cd '/p/a b' && CLAUDE_CONFIG_DIR='${work.folder}' claude --resume aaaa-1111`)
  assert.equal(claudeCommand(['--resume', 'aaaa-1111'], work, 'darwin', '/p/a\u001b[b'), undefined)
}))

test('a session or note belongs to the project it ran in, or is left for other folders', () => {
  const projects = ['/w/app', '/w/a.b', '/w/a-b']
  assert.deepEqual(ownersOf(projectSlug('/w/app'), '/w/app', projects), ['/w/app'])
  assert.deepEqual(ownersOf(projectSlug('/w/a.b'), '/w/a.b', projects), ['/w/a.b'])
  assert.deepEqual(ownersOf(projectSlug('/w/a.b'), undefined, projects), ['/w/a.b', '/w/a-b'])
  assert.deepEqual(ownersOf(projectSlug('/w/app'), '/w/app/sub', projects), ['/w/app'])
  assert.deepEqual(ownersOf('-gone', '/gone', projects), [])
})
