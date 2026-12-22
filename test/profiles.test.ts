import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { findSetups, HiddenFolders, problemWith, ProfileStore, readProfile, suggestedCommand, type Profile } from '../src/core/profiles'
import { launchCommands, signInCommand } from '../src/core/profile-commands'

const withHome = (run: (home: string) => void) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loadout-'))
  try { run(home) } finally { fs.rmSync(home, { recursive: true, force: true }) }
}
const id = '0A1B2C3D-0000-4000-8000-000000000001'
const make = (extra: Partial<Profile> = {}): Profile => ({ id, name: 'Work', command: 'claude-work', extraEnvironment: {}, ...extra })

test('a file written by the Mac app survives a load and save unchanged', () => withHome(home => {
  const store = new ProfileStore(home)
  const mac = { version: 1, profiles: [{ id, name: 'GLM', command: 'claude-glm', baseURL: 'https://api.z.ai/api/anthropic', timeoutMilliseconds: 3000000, tokenKind: 'authToken', extraEnvironment: {} }] }
  fs.mkdirSync(path.dirname(store.file))
  fs.writeFileSync(store.file, JSON.stringify(mac))
  store.save(store.load()[0]!)
  assert.deepEqual(JSON.parse(fs.readFileSync(store.file, 'utf8')), mac)
}))

test('a new profile gets an uppercase id, no nulls and an extraEnvironment object', () => withHome(home => {
  const store = new ProfileStore(home)
  store.save(readProfile({ name: 'Home', command: 'claude-home', model: '', baseURL: null }))
  const saved = JSON.parse(fs.readFileSync(store.file, 'utf8')).profiles[0]
  assert.deepEqual(Object.keys(saved).sort(), ['command', 'extraEnvironment', 'id', 'name'])
  assert.equal(saved.id, saved.id.toUpperCase())
  if (process.platform !== 'win32') assert.equal(fs.statSync(store.file).mode & 0o777, 0o600)
}))

test('a file that cannot be understood is never overwritten', () => withHome(home => {
  const store = new ProfileStore(home)
  fs.mkdirSync(path.dirname(store.file))
  fs.writeFileSync(store.file, 'not json')
  assert.throws(() => store.save(make()), /left alone/)
  assert.throws(() => store.remove(id), /left alone/)
  assert.equal(fs.readFileSync(store.file, 'utf8'), 'not json')
}))

test('two profiles cannot share a command', () => withHome(home => {
  const store = new ProfileStore(home)
  store.save(make())
  assert.throws(() => store.save(make({ id: id.replace(/1$/, '2') })), /already uses/)
}))

test('unsafe profiles are refused', () => {
  const home = os.tmpdir()
  assert.equal(problemWith(make(), home), undefined)
  assert.equal(problemWith(make({ baseURL: 'http://localhost:4000' }), home), undefined)
  const bad: Partial<Profile>[] = [
    { name: '' }, { name: 'x'.repeat(61) }, { name: 'a\nb' }, { command: '1abc' }, { command: 'a; rm -rf' }, { id: '$(touch x)' },
    { configDirectory: 'relative' }, { configDirectory: `${home}/a/../b` }, { configDirectory: path.join(home, '.claude') },
    { baseURL: 'http://example.com' }, { baseURL: 'https://user:pw@example.com' }, { baseURL: 'https://example.com/?key=1' }, { baseURL: 'nope' },
    { model: 'a\nb' }, { timeoutMilliseconds: 0 }, { timeoutMilliseconds: NaN },
    { extraEnvironment: { lower: '1' } }, { extraEnvironment: { ANTHROPIC_API_KEY: 'x' } }, { extraEnvironment: { MY_SECRET: 'x' } }, { extraEnvironment: { OK: 'a\nb' } },
  ]
  for (const change of bad) assert.ok(problemWith(make(change), home), JSON.stringify(change))
})

test('command names are suggested from a name', () => {
  assert.equal(suggestedCommand('Work Laptop'), 'claude-work-laptop')
  assert.equal(suggestedCommand('!!!'), 'claude-new')
})

test('discovery finds account folders, counts their projects and skips other providers', () => withHome(home => {
  fs.mkdirSync(path.join(home, '.claude-glm'))
  fs.writeFileSync(path.join(home, '.claude-glm', 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://api.z.ai/api/anthropic' } }))
  fs.mkdirSync(path.join(home, '.claude-work', 'projects', 'a'), { recursive: true })
  fs.mkdirSync(path.join(home, '.claude-work', 'projects', 'b'))
  fs.mkdirSync(path.join(home, '.claude-empty'))
  assert.deepEqual(findSetups(home, []), [{ folder: path.join(home, '.claude-work'), projects: 2, name: 'Work' }])
  assert.deepEqual(findSetups(home, [make({ configDirectory: path.join(home, '.claude-work') })]), [])
}))

test('each way of signing in gets its own flag', () => {
  assert.equal(signInCommand('/h/.claude-acme', 'plan'), "CLAUDE_CONFIG_DIR='/h/.claude-acme' claude auth login --claudeai")
  assert.match(signInCommand('/h/a', 'console'), /--console$/)
  assert.match(signInCommand('/h/a', 'sso'), /--sso$/)
  assert.throws(() => signInCommand('/h/a', 'key'))
})

test('values reach the program unchanged when a real shell runs the command', { skip: process.platform === 'win32' }, () => withHome(home => {
  const awkward = `it's $(touch ${home}/pwned) \`x\` "q"`
  const bin = path.join(home, 'claude')
  fs.writeFileSync(bin, '#!/bin/sh\nprintf %s "$ANTHROPIC_MODEL"\n', { mode: 0o755 })
  const run = launchCommands(make({ model: awkward }), 'darwin').find(entry => entry.title === 'Run it once')!.command
  assert.equal(execFileSync('/bin/sh', ['-c', run], { env: { PATH: `${home}:/usr/bin:/bin` }, encoding: 'utf8' }), awkward)
  assert.ok(!fs.existsSync(path.join(home, 'pwned')))
}))

test('each system gets its own way to hold the key', () => {
  const profile = make({ tokenKind: 'authToken' })
  const text = (platform: NodeJS.Platform) => JSON.stringify(launchCommands(profile, platform))
  assert.match(text('darwin'), /security find-generic-password -s dev\.loadout\.profile -a 0A1B2C3D/)
  assert.match(text('linux'), /secret-tool lookup service dev\.loadout\.profile account 0A1B2C3D/)
  assert.doesNotMatch(text('linux'), /security /)
  assert.doesNotMatch(text('win32'), /security|secret-tool/)
  assert.match(text('win32'), /Set ANTHROPIC_AUTH_TOKEN yourself/)
})

test('a removed folder stays hidden until it is added again', () => withHome(home => {
  const hidden = new HiddenFolders(home), folder = path.join(home, '.claude-lol')
  assert.equal(hidden.list().size, 0)
  hidden.set(folder, true)
  assert.ok(new HiddenFolders(home).list().has(folder))
  hidden.set(folder, false)
  assert.equal(hidden.list().size, 0)
}))

test('the sign-in command that is shown is the one that runs, with ~ expanded', async () => {
  const { signInPlan, signInCommand } = await import('../src/core/profile-commands.js')
  assert.equal(signInPlan('/home/sam', '/data/work', 'plan', 'claude').command, "CLAUDE_CONFIG_DIR='/data/work' claude auth login --claudeai")
})

test('every agent in the registry can be signed in to, and suggests a folder of its own', async () => {
  const { AGENTS, TOOL_IDS, asTool } = await import('../src/core/agents.js')
  const { suggestedFolder } = await import('../src/core/profiles.js')
  const { signInPlan } = await import('../src/core/profile-commands.js')
  for (const tool of TOOL_IDS) {
    assert.equal(suggestedFolder('Acme Inc.', tool), `~/.${tool}-acme-inc`)
    for (const method of Object.keys(AGENTS[tool].methods)) assert.match(signInPlan('/home/sam', '/data/x', method, tool).command, new RegExp(`${AGENTS[tool].variable}='/data/x' ${tool}`))
  }
  assert.equal(asTool('toString'), 'claude')
  assert.equal(new Set(TOOL_IDS.map(tool => AGENTS[tool].file)).size, TOOL_IDS.length)
})
