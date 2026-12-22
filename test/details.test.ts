import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { details, packageOf, pluginCategories, safeLink } from '../src/core/details'
import type { Item } from '../src/core/types'

test('server details never carry arguments, env values, headers or URL secrets', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loadout-'))
  const file = path.join(dir, '.mcp.json')
  fs.writeFileSync(file, JSON.stringify({ mcpServers: {
    local: { command: '/usr/bin/npx', args: ['-y', '@acme/server@1.2.3', '--token', 's3cret'], env: { KEY: 's3cret' } },
    remote: { url: 'https://user:s3cret@mcp.example.com/s3cret?k=s3cret', headers: { Authorization: 's3cret' } },
  } }))
  try {
    for (const name of ['local', 'remote']) {
      const item: Item = { id: name, kind: 'mcpServer', name, scope: { level: 'user' }, path: file, enabled: true }
      assert.ok(!JSON.stringify(details(item)).includes('s3cret'))
      structuredClone(details(item)) // throws if anything in it cannot reach the window
    }
    assert.ok(JSON.stringify(details({ id: 'l', kind: 'mcpServer', name: 'local', scope: { level: 'user' }, path: file, enabled: true })).includes('@acme/server'))
    assert.equal(packageOf('npx', ['--token', 's3cret', 'pkg']), undefined)
    assert.equal(safeLink('git@github.com:o/r.git'), 'https://github.com/o/r')
    assert.equal(safeLink('file:///etc/passwd'), undefined)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('a skill shows its full description and size, and plugins their category', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loadout-'))
  const write = (file: string, text: string) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text) }
  try {
    write('skills/a/SKILL.md', '---\ndescription: >\n  Does one\n  thing\n---\n' + 'x'.repeat(400))
    const about = details({ id: 'a', kind: 'skill', name: 'a', scope: { level: 'user' }, path: path.join(dir, 'skills/a'), enabled: true })
    assert.equal(about.description, 'Does one thing')
    assert.equal(about.footprint!.whenUsed, 100)
    structuredClone(about)
    write('plugins/marketplaces/m/.claude-plugin/marketplace.json', JSON.stringify({ plugins: [{ name: 'p', category: 'database' }] }))
    assert.equal(pluginCategories(path.join(dir, 'plugins')).get('p@m'), 'database')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
