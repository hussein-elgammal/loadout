import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { discoverAccounts } from '../src/core/accounts'
import { History } from '../src/core/executor'
import { planImport, runsCode, scanImport, stage } from '../src/core/importer'
import { fetchCatalog, parseCatalog, parseSource } from '../src/core/marketplace'
import { planAccess } from '../src/core/access'
import { planRemove, planTransfer, type Operation } from '../src/core/planner'
import { libraryRoot, scan } from '../src/core/scanner'
import { redact } from '../src/core/secrets'
import { safeParts, unzip } from '../src/core/zip'
import type { Item, Scope } from '../src/core/types'

function fixture() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'loadout-manage-')))
  const file = (name: string) => path.join(home, name)
  const write = (name: string, text: string) => { fs.mkdirSync(path.dirname(file(name)), { recursive: true }); fs.writeFileSync(file(name), text) }
  const read = (name: string) => fs.readFileSync(file(name), 'utf8')
  const project = file('work/app')
  const state = `{\n  "mcpServers": {\n    "api": {\n      "command": "node",\n      "env": { "API_TOKEN": "TOPSECRET123" }\n    }\n  },\n  "projects": { ${JSON.stringify(project)}: {} }\n}\n`
  write('.claude.json', state)
  write('.claude/settings.json', '{\n  "enabledPlugins": { "tool@market": true },\n  "model": "x"\n}\n')
  write('.claude/plugins/installed_plugins.json', '{ "plugins": { "tool@market": [{}] } }')
  write('.claude/skills/deploy/SKILL.md', '---\ndescription: Deploys\n---\n')
  write('.claude/agents/reviewer.md', '---\ndescription: Reviews\n---\n')
  fs.mkdirSync(project, { recursive: true })
  const accounts = discoverAccounts(home), mine = accounts[0]!
  const library = libraryRoot(home)
  const items = () => scan({ home, account: mine }).items
  const item = (name: string, level: Scope['level'] = 'user'): Item => items().find(entry => entry.name === name && entry.scope.level === level)!
  const history = new History(file('history'))
  const transfer = (operation: Operation, source: Item, scope: Scope) =>
    planTransfer({ operation, source: mine, item: source, destination: { account: mine, scope }, policy: 'fail', accounts, library })
  return { home, file, write, read, project, state, accounts, mine, library, items, item, history, transfer, done: () => fs.rmSync(home, { recursive: true, force: true }) }
}
type Fixture = ReturnType<typeof fixture>
const using = (body: (fx: Fixture) => void) => () => { const fx = fixture(); try { body(fx) } finally { fx.done() } }
const shared = (fx: Fixture): Scope => ({ level: 'project', project: fx.project })

test('moving a skill takes it out of the source, and undo puts both sides back', using(fx => {
  const receipt = fx.history.apply(fx.transfer('move', fx.item('deploy'), shared(fx)))
  assert.ok(!fs.existsSync(fx.file('.claude/skills/deploy')))
  assert.ok(fs.existsSync(fx.file('work/app/.claude/skills/deploy/SKILL.md')))
  fx.history.undo(receipt.id)
  assert.ok(fs.existsSync(fx.file('.claude/skills/deploy/SKILL.md')))
  assert.ok(!fs.existsSync(fx.file('work/app/.claude')))
}))

test('a linked skill keeps one real copy, and removing a link leaves the original', using(fx => {
  const linked = fx.history.apply(fx.transfer('link', fx.item('deploy'), shared(fx)))
  const link = fx.file('work/app/.claude/skills/deploy')
  assert.ok(fs.lstatSync(link).isSymbolicLink())
  fx.history.apply(planRemove(fx.mine, fx.item('deploy', 'project'), fx.library))
  assert.ok(!fs.existsSync(link) && fs.existsSync(fx.file('.claude/skills/deploy/SKILL.md')))
  assert.equal(fx.history.list().length, 2)
  assert.ok(linked.id)
}))

test('undo of a link removes it', using(fx => {
  const receipt = fx.history.apply(fx.transfer('link', fx.item('deploy'), shared(fx)))
  fx.history.undo(receipt.id)
  assert.ok(!fs.existsSync(fx.file('work/app/.claude')))
}))

test('moving a server edits both places and undo restores the exact bytes', using(fx => {
  const receipt = fx.history.apply(fx.transfer('move', fx.item('api'), { level: 'local', project: fx.project }))
  const after = JSON.parse(fx.read('.claude.json'))
  assert.equal(after.mcpServers.api, undefined)
  assert.equal(after.projects[fx.project].mcpServers.api.command, 'node')
  fx.history.undo(receipt.id)
  assert.equal(fx.read('.claude.json'), fx.state)
}))

test('never removes through a skills folder that leads somewhere else', using(fx => {
  fx.write('elsewhere/precious/SKILL.md', '---\ndescription: Not ours\n---\n')
  fs.mkdirSync(fx.file('work/app/.claude'), { recursive: true })
  fs.symlinkSync(fx.file('elsewhere'), fx.file('work/app/.claude/skills'))
  const item = fx.item('precious', 'project')
  assert.throws(() => planRemove(fx.mine, item, fx.library), /outside/)
  assert.throws(() => fx.transfer('move', item, { level: 'user' }), /outside/)
  assert.ok(fs.existsSync(fx.file('elsewhere/precious/SKILL.md')))
  assert.ok(!fs.existsSync(fx.file('.claude/skills/precious')))
}))

test('the Library gets a template, never the secret, and refuses a move that would lose it', using(fx => {
  assert.throws(() => fx.transfer('move', fx.item('api'), { level: 'library' }), /lose/)
  fx.history.apply(fx.transfer('copy', fx.item('api'), { level: 'library' }))
  const saved = fx.read('.loadout/library/mcp.json')
  assert.ok(!saved.includes('TOPSECRET123') && saved.includes('${API_TOKEN}'))
  assert.equal(fx.item('api', 'library').scope.level, 'library')
}))

test('redaction covers headers, arguments and URLs', () => {
  const out = redact(JSON.stringify({ headers: { Authorization: 'Bearer abcdefgh12345' }, args: ['--api-key', 'zzzzzzzzzz', '--token=yyyyyyyyyy'], url: 'https://me:pa55word99@x.test/?key=qqqqqqqqqq' }))!
  for (const secret of ['abcdefgh12345', 'zzzzzzzzzz', 'yyyyyyyyyy', 'pa55word99', 'qqqqqqqqqq']) assert.ok(!out.text.includes(secret), secret)
  assert.equal(out.replaced, 6)
})

test('switches write the settings Claude Code reads and undo exactly', using(fx => {
  const before = fx.read('.claude/settings.json')
  const run = (item: Item, action: Parameters<typeof planAccess>[2]) => fx.history.apply(planAccess(fx.mine, item, action, fx.accounts, [fx.project]))
  const plugin = run(fx.item('tool'), { type: 'plugin', enabled: false })
  assert.equal(JSON.parse(fx.read('.claude/settings.json')).enabledPlugins['tool@market'], false)
  const skill = run(fx.item('deploy'), { type: 'skill', level: 'name-only' })
  assert.equal(fx.item('deploy').access, 'name-only')
  const agent = run(fx.item('reviewer'), { type: 'agent', allowed: false })
  assert.deepEqual(JSON.parse(fx.read('.claude/settings.json')).permissions.deny, ['Agent(reviewer)'])
  assert.equal(fx.item('reviewer').enabled, false)
  for (const receipt of [agent, skill, plugin]) fx.history.undo(receipt.id)
  assert.equal(fx.read('.claude/settings.json'), before)

  const server = run(fx.item('api'), { type: 'serverEverywhere', enabled: false })
  assert.deepEqual(JSON.parse(fx.read('.claude.json')).projects[fx.project].disabledMcpServers, ['api'])
  assert.throws(() => planAccess(fx.mine, fx.item('api'), { type: 'server', enabled: false, project: fx.project }, fx.accounts, []), /already/)
  fx.history.undo(server.id)
  assert.equal(fx.read('.claude.json'), fx.state)
}))

test('imports a zip through staging, flags code, and one undo takes everything out', using(fx => {
  fx.write('pack/repo-main/skills/build/SKILL.md', '---\ndescription: Builds\n---\n')
  fx.write('pack/repo-main/skills/build/run.sh', '#!/bin/sh\n' + 'echo hi\n'.repeat(200))
  fx.write('pack/repo-main/agents/helper.md', '---\ndescription: Helps\n---\n')
  fx.write('pack/repo-main/.mcp.json', '{ "mcpServers": { "far": { "command": "npx", "env": { "K": "SECRETSECRET1" } } } }')
  fx.write('pack/repo-main/settings.json', '{}')
  execFileSync('zip', ['-qr', fx.file('pack.zip'), 'repo-main'], { cwd: fx.file('pack') })
  const found = scanImport(stage(fx.file('pack.zip'), fx.file('.loadout/staging')))
  assert.deepEqual(found.candidates.map(c => `${c.kind}:${c.name}:${runsCode(c)}`), ['agent:helper:false', 'mcpServer:far:true', 'skill:build:true'])
  assert.ok(found.ignored.some(line => line.startsWith('settings.json')))
  const ids = found.candidates.map(c => c.id)
  assert.throws(() => planImport(found, ids, 'fail', false, fx.library), /run code/)
  const receipt = fx.history.apply(planImport(found, ids, 'fail', true, fx.library))
  assert.ok(fs.existsSync(fx.file('.loadout/library/skills/build/run.sh')))
  assert.ok(!fx.read('.loadout/library/mcp.json').includes('SECRETSECRET1'))
  fx.history.undo(receipt.id)
  assert.ok(!fs.existsSync(fx.file('.loadout/library')))
}))

test('refuses archive names that escape and folders with links', using(fx => {
  for (const name of ['../x', '/x', 'a/../../x', 'a\\b', 'c:/x']) assert.throws(() => safeParts(name), /Unsafe/, name)
  assert.throws(() => unzip(Buffer.from('not a zip at all, but long enough to look')), /zip/)
  fx.write('linked/skills/a/SKILL.md', 'x')
  fs.symlinkSync(fx.file('.claude.json'), fx.file('linked/skills/a/peek'))
  assert.throws(() => stage(fx.file('linked'), fx.file('.loadout/staging')), /link/)
  assert.deepEqual(fs.readdirSync(fx.file('.loadout/staging')), [])
}))

test('marketplaces: only GitHub addresses, plain names, and clear network errors', async () => {
  assert.deepEqual(parseSource('https://github.com/a/b.git/'), { owner: 'a', repo: 'b' })
  assert.equal(parseSource('https://evil.test/a/b'), undefined)
  assert.equal(parseSource('a/b;rm'), undefined)
  const catalog = parseCatalog(JSON.stringify({ name: 'm', plugins: [{ name: 'ok', mcpServers: {} }, { name: 'bad name; x' }, { name: 'ok' }] }))
  assert.deepEqual(catalog.plugins.map(p => p.name), ['ok'])
  await assert.rejects(fetchCatalog({ owner: 'a', repo: 'b' }, async () => { throw new TypeError('fetch failed') }), /Network error/)
  await assert.rejects(fetchCatalog({ owner: 'a', repo: 'b' }, async () => new Response('', { status: 404 })), /No marketplace/)
})
