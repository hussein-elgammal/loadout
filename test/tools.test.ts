import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { otherTools, toolProfiles } from '../src/core/tools'

test('only installed tools are listed, and a tool that is not there is not shown', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loadout-'))
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true })
    fs.writeFileSync(path.join(home, file), text)
  }
  try {
    assert.deepEqual(otherTools(home), [])
    // Folders of agents Loadout does not read are ignored.
    write('.codex/AGENTS.md', 'x'); write('.gemini/GEMINI.md', 'x')
    assert.deepEqual(otherTools(home), [])
    write('.dsh/skills/tidy/SKILL.md', 'Tidy')
    write('.dsh/settings.yaml', 'a: b')
    const tools = otherTools(home)
    assert.deepEqual(tools.map(tool => tool.id), ['dsh'])
    assert.ok(tools[0]!.items.some(item => item.kind === 'Skills' && item.name === 'tidy'))
    assert.deepEqual(toolProfiles(home).map(tool => `${tool.name} / ${tool.profile}`), ['DeepSeek Harness / Default'])
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})
