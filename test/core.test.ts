import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { discoverAccounts } from '../src/core/accounts'
import { claudeCommand } from '../src/core/commands'
import { resolve } from '../src/core/resolver'
import { scan } from '../src/core/scanner'

function fixture() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'loadout-')))
  const write = (file: string, value: unknown) => {
    const full = path.join(home, file)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, typeof value === 'string' ? value : JSON.stringify(value))
    return full
  }
  const project = path.join(home, 'work', 'app')
  const plugin = path.join(home, '.claude', 'plugins', 'cache', 'db')
  write('.claude.json', {
    mcpServers: { shared: { command: '/usr/bin/uvx', args: ['--token', 'ARGSECRET'], env: { KEY: 'ENVSECRET' } } },
    projects: { [project]: { mcpServers: { web: { type: 'http', url: 'https://mcp.example.com/x?key=URLSECRET', headers: { Authorization: 'HEADERSECRET' } } } } },
  })
  write('work/app/.mcp.json', { mcpServers: { shared: { command: 'node' } } })
  write('.claude/skills/deploy/SKILL.md', '---\ndescription: Deploys\n---\nbody')
  write('work/app/.claude/skills/deploy/SKILL.md', '---\ndescription: Project deploy\n---')
  write('.claude/settings.json', { enabledPlugins: { 'db@market': true } })
  write('.claude/plugins/installed_plugins.json', { plugins: { 'db@market': [{ installPath: plugin }] } })
  write('.claude/plugins/cache/db/.mcp.json', { mcpServers: { db: { url: 'https://db.example.com' } } })
  write('.claude-work/.claude.json', { mcpServers: { job: { command: 'job' } } })
  write('.claude-store/settings.json', {}) // not an account
  return { home, project, write, done: () => fs.rmSync(home, { recursive: true, force: true }) }
}

test('reads each account and never keeps a secret', () => {
  const fx = fixture()
  try {
    const accounts = discoverAccounts(fx.home)
    assert.deepEqual(accounts.map(account => account.name), ['Default', 'Work'])
    const mine = scan({ home: fx.home, account: accounts[0]! })
    const work = scan({ home: fx.home, account: accounts[1]! })
    assert.ok(mine.items.some(item => item.name === 'plugin:db:db' && item.remote))
    assert.deepEqual(work.items.map(item => item.name), ['job'])
    assert.ok(!JSON.stringify([mine, work]).includes('SECRET'))
  } finally { fx.done() }
})

test('applies the precedence rule of each kind', () => {
  const fx = fixture()
  try {
    const snapshot = scan({ home: fx.home, account: discoverAccounts(fx.home)[0]! })
    const rows = resolve(snapshot, fx.project)
    const winner = (kind: string, name: string) => rows.find(row => row.item.kind === kind && row.item.name === name && row.status === 'active')?.item.scope.level
    assert.equal(winner('skill', 'deploy'), 'user')
    assert.equal(winner('mcpServer', 'shared'), 'project')
  } finally { fx.done() }
})

test('reports a damaged file without quoting it, and waits on protected folders', () => {
  const fx = fixture()
  try {
    const guarded = path.join(fx.home, 'Documents', 'client')
    fx.write('.claude.json', { projects: { [guarded]: {} } })
    fx.write('.claude/settings.json', '{"token": SECRET')
    const snapshot = scan({ home: fx.home, account: discoverAccounts(fx.home)[0]!, protect: true })
    assert.equal(snapshot.projects[0]?.scanned, false)
    assert.equal(snapshot.issues.length, 1)
    assert.ok(!JSON.stringify(snapshot.issues).includes('SECRET'))
  } finally { fx.done() }
})

test('writes commands for the right shell and refuses odd names', () => {
  const work = { name: 'Work', folder: "/home/a b/.claude-work", configDirectory: '', globalFile: '' }
  assert.equal(claudeCommand(['mcp', 'login', 'plugin:db:db'], work, 'linux', "/tmp/it's"),
    "cd '/tmp/it'\\''s' && CLAUDE_CONFIG_DIR='/home/a b/.claude-work' claude mcp login plugin:db:db")
  assert.equal(claudeCommand(['mcp', 'login', 'x'], work, 'win32'),
    "$env:CLAUDE_CONFIG_DIR='/home/a b/.claude-work'; claude mcp login x; Remove-Item Env:CLAUDE_CONFIG_DIR")
  assert.equal(claudeCommand(['mcp', 'login', 'x; rm -rf ~'], work, 'linux'), undefined)
})
