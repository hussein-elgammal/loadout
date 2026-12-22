import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { discoverAccounts } from '../src/core/accounts'
import { History } from '../src/core/executor'
import { removeMember, setMember } from '../src/core/json-edit'
import { planTransfer, SharedSecrets, type Destination, type Policy } from '../src/core/planner'
import type { Account } from '../src/core/types'
import { scan } from '../src/core/scanner'
import type { Item, Scope } from '../src/core/types'

const planCopy = (source: Account, item: Item, destination: Destination, policy: Policy, allowSharedSecrets = false, accounts: Account[] = [source, destination.account]) =>
  planTransfer({ operation: 'copy', source, item, destination, policy, allowSharedSecrets, accounts, library: path.join(path.dirname(source.globalFile), '.loadout', 'library') })

/** A fake home with the awkward parts: a big number, odd spacing, a secret, and two accounts. */
function fixture() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'loadout-copy-')))
  const file = (name: string) => path.join(home, name)
  const write = (name: string, text: string) => { fs.mkdirSync(path.dirname(file(name)), { recursive: true }); fs.writeFileSync(file(name), text) }
  const read = (name: string) => fs.readFileSync(file(name), 'utf8')
  const project = file('work/app')
  const state = `{\n  "big": 12345678901234567890,\n  "weird" :  [1,2 ],\n  "mcpServers": {\n    "api": {\n      "command": "node",\n      "env": { "API_TOKEN": "TOPSECRET123" }\n    }\n  },\n  "projects": { ${JSON.stringify(project)}: {} }\n}\n`
  write('.claude.json', state)
  write('.claude-work/.claude.json', '{\n  "mcpServers": {}\n}\n')
  write('.claude/skills/deploy/SKILL.md', '---\ndescription: Deploys\n---\n')
  write('.claude/skills/deploy/scripts/run.sh', 'echo hi\n')
  fs.mkdirSync(project, { recursive: true })
  const [mine, work] = discoverAccounts(home)
  const item = (name: string): Item => scan({ home, account: mine! }).items.find(entry => entry.name === name && entry.scope.level === 'user')!
  const history = new History(file('history'))
  const global: Scope = { level: 'user' }, shared: Scope = { level: 'project', project }, local: Scope = { level: 'local', project }
  return { home, file, write, read, project, state, mine: mine!, work: work!, item, history, global, shared, local, done: () => fs.rmSync(home, { recursive: true, force: true }) }
}
type Fixture = ReturnType<typeof fixture>
const using = (body: (fx: Fixture) => void) => () => { const fx = fixture(); try { body(fx) } finally { fx.done() } }

test('planning writes nothing and describes no values', using(fx => {
  const before = fs.readdirSync(fx.home, { recursive: true }).length
  const plan = planCopy(fx.mine, fx.item('api'), { account: fx.work, scope: fx.global }, 'fail')
  assert.equal(fs.readdirSync(fx.home, { recursive: true }).length, before)
  assert.ok(!(plan.summary + plan.describes + plan.warnings.join()).includes('TOPSECRET'))
}))

test('copies a server to the other account and undo restores the exact bytes', using(fx => {
  const target = fx.read('.claude-work/.claude.json')
  const receipt = fx.history.apply(planCopy(fx.mine, fx.item('api'), { account: fx.work, scope: fx.global }, 'fail'))
  assert.equal(JSON.parse(fx.read('.claude-work/.claude.json')).mcpServers.api.env.API_TOKEN, 'TOPSECRET123')
  assert.equal(fx.read('.claude.json'), fx.state, 'the source is not touched')
  fx.history.undo(receipt.id)
  assert.equal(fx.read('.claude-work/.claude.json'), target)
  assert.equal(fx.history.list().length, 0)
}))

test('local copy edits only its own member of the busy state file', using(fx => {
  const receipt = fx.history.apply(planCopy(fx.mine, fx.item('api'), { account: fx.mine, scope: fx.local }, 'fail'))
  const after = fx.read('.claude.json')
  assert.ok(after.includes('12345678901234567890') && after.includes('"weird" :  [1,2 ]'))
  // Something else writes to the file before undo: it must survive.
  fx.write('.claude.json', after.replace('"big": 12345678901234567890', '"big": 1'))
  fx.history.undo(receipt.id)
  assert.equal(fx.read('.claude.json'), fx.state.replace('12345678901234567890', '1'))
}))

test('a secret is not copied into a shared file without consent, and a new .mcp.json is removed on undo', using(fx => {
  const destination = { account: fx.mine, scope: fx.shared }
  assert.throws(() => planCopy(fx.mine, fx.item('api'), destination, 'fail'), SharedSecrets)
  const plan = planCopy(fx.mine, fx.item('api'), destination, 'fail', true)
  const receipt = fx.history.apply(plan)
  assert.ok(fs.existsSync(path.join(fx.project, '.mcp.json')))
  fx.history.undo(receipt.id)
  assert.ok(!fs.existsSync(path.join(fx.project, '.mcp.json')))
}))

test('copies a skill folder and undo removes what it created', using(fx => {
  const receipt = fx.history.apply(planCopy(fx.mine, fx.item('deploy'), { account: fx.mine, scope: fx.shared }, 'fail'))
  assert.equal(fx.read('work/app/.claude/skills/deploy/scripts/run.sh'), 'echo hi\n')
  fx.history.undo(receipt.id)
  assert.ok(!fs.existsSync(path.join(fx.project, '.claude')))
  assert.ok(fs.existsSync(fx.file('.claude/skills/deploy/SKILL.md')))
}))

test('a taken name stops, keeps both, or replaces with a way back', using(fx => {
  fx.write('work/app/.claude/skills/deploy/SKILL.md', 'old')
  const destination = { account: fx.mine, scope: fx.shared }
  assert.throws(() => planCopy(fx.mine, fx.item('deploy'), destination, 'fail'), /already has/)
  assert.ok(planCopy(fx.mine, fx.item('deploy'), destination, 'keepBoth').summary.includes('deploy-copy'))
  const receipt = fx.history.apply(planCopy(fx.mine, fx.item('deploy'), destination, 'overwrite'))
  assert.notEqual(fx.read('work/app/.claude/skills/deploy/SKILL.md'), 'old')
  fx.history.undo(receipt.id)
  assert.equal(fx.read('work/app/.claude/skills/deploy/SKILL.md'), 'old')
}))

test('refuses to apply a stale preview and to undo over newer edits', using(fx => {
  const destination = { account: fx.mine, scope: fx.shared }
  const stale = planCopy(fx.mine, fx.item('deploy'), destination, 'fail')
  fx.write('.claude/skills/deploy/SKILL.md', 'edited after preview')
  assert.throws(() => fx.history.apply(stale), /changed/)
  assert.ok(!fs.existsSync(path.join(fx.project, '.claude')))
  const receipt = fx.history.apply(planCopy(fx.mine, fx.item('deploy'), destination, 'fail'))
  fx.write('work/app/.claude/skills/deploy/SKILL.md', 'my own work')
  assert.throws(() => fx.history.undo(receipt.id), /changed/)
  assert.equal(fx.read('work/app/.claude/skills/deploy/SKILL.md'), 'my own work')
}))

test('refuses links that lead out of the project', { skip: process.platform === 'win32' }, using(fx => {
  const outside = fx.file('outside')
  fs.mkdirSync(outside)
  fs.symlinkSync(outside, path.join(fx.project, '.claude'))
  assert.throws(() => planCopy(fx.mine, fx.item('deploy'), { account: fx.mine, scope: fx.shared }, 'fail'), /outside/)
  assert.deepEqual(fs.readdirSync(outside), [])
}))

test('adding then removing a member gives back the same text', () => {
  for (const text of ['{}', '{"a":{}}', '{\n  "a": {\n    "x": 1\n  },\n  "z": "}\\""\n}\n', '{\r\n\t"a": {\r\n\t\t"x": []\r\n\t}\r\n}']) {
    const path_ = text.includes('"a"') ? ['a'] : []
    const added = setMember(text, path_, 'new', '{\n  "command": "n"\n}')
    assert.deepEqual(JSON.parse(path_.length ? JSON.stringify(JSON.parse(added).a.new) : JSON.stringify(JSON.parse(added).new)), { command: 'n' })
    assert.equal(removeMember(added, path_, 'new'), text)
  }
})

test('the home folder listed as a project never exposes or changes the default Global from another account', using(fx => {
  fx.write('.claude-work/.claude.json', JSON.stringify({ projects: { [fx.home]: {} } }))
  const work = scan({ home: fx.home, account: fx.work })
  assert.deepEqual(work.items.filter(entry => entry.scope.level === 'project' && entry.kind === 'skill'), [])
  fx.write('.claude-work/skills/job/SKILL.md', 'work skill')
  const job = scan({ home: fx.home, account: fx.work }).items.find(entry => entry.name === 'job')!
  const destination = { account: fx.work, scope: { level: 'project' as const, project: fx.home } }
  assert.throws(() => planCopy(fx.work, job, destination, 'fail', false, discoverAccounts(fx.home)), /Global/)
  assert.ok(!fs.existsSync(fx.file('.claude/skills/job')))
}))
