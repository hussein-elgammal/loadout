// Profiles of Claude Code, and what the other agents have set up.
import { BrowserWindow, clipboard, dialog, ipcMain } from 'electron'
import os from 'node:os'
import path from 'node:path'
import { AGENTS, asTool, TOOL_IDS } from '../core/agents'
import { findSetups, problemWith, readProfile, suggestedCommand, suggestedFolder } from '../core/profiles'
import { expandHome, finishAdding, launchCommands, signInPlan } from '../core/profile-commands'
import { toolProfiles } from '../core/tools'
import { presetFolder, testRun } from './dev'
import { accountStores, hiddenFolders, home, message, session } from './state'
import { openTerminal, runInTerminal } from './terminal'

export function register() {
  ipcMain.handle('tools', () => {
    // A fake home must never follow the real machine's overrides.
    const tools = toolProfiles(home, home === os.homedir() ? process.env : {})
    session.listedToolFiles = new Map()
    return tools.map(tool => ({
      id: tool.id, name: tool.name, profile: tool.profile, folder: tool.folder, issues: tool.issues,
      items: tool.items.map((item, index) => {
        const id = `${tool.id}:${index}`
        session.listedToolFiles.set(id, item.path)
        return { id, kind: item.kind, name: item.name, detail: item.detail ?? item.path, openable: item.path.endsWith('.md') }
      }),
    }))
  })

  ipcMain.handle('profiles', () => {
    try {
      const all = TOOL_IDS.map(tool => {
        const saved = accountStores[tool].load()
        return {
          // An account that does not pass the checks (say, edited by hand) is shown with its problem and no command.
          profiles: saved.map(profile => {
            const problem = problemWith(profile, home, tool)
            return { ...profile, tool, problem, commands: problem ? [] : launchCommands(profile, process.platform, tool) }
          }),
          found: findSetups(home, saved, tool).map(setup => ({ ...setup, tool })),
        }
      })
      return { profiles: all.flatMap(group => group.profiles), found: all.flatMap(group => group.found) }
    } catch (error) { return { profiles: [], found: [], error: message(error) } }
  })

  /** `method` is how to sign in, or empty to add a folder that is already signed in. */
  ipcMain.handle('account-add', async (_event, input: unknown) => {
    try {
      const raw = (input ?? {}) as Record<string, unknown>
      const tool = asTool(raw.tool), store = accountStores[tool]
      const typed = String(raw.folder ?? '').trim()
      if (!typed) return { error: 'Choose a folder for this profile.' }
      const folder = expandHome(typed, home)
      const name = String(raw.name ?? '')
      const profile = readProfile({ name, configDirectory: folder, command: suggestedCommand(name, tool) })
      const problem = problemWith(profile, home, tool)
      if (problem) return { error: problem }
      const same = store.load().find(other => other.configDirectory && path.resolve(other.configDirectory) === path.resolve(folder))
      if (same) return { error: `${same.name} already uses that folder.` }
      const method = String(raw.method ?? '')
      const command = method ? signInPlan(home, typed, method, tool).command : undefined
      store.save(profile)
      hiddenFolders.set(folder, false)
      if (!command) return { done: `Added ${profile.name}.` }
      return { done: await finishAdding(profile.name, command, { run: runInTerminal, copy: text => clipboard.writeText(text), open: () => openTerminal(home) }) }
    } catch (error) { return { error: message(error) } }
  })

  ipcMain.handle('agents', () => TOOL_IDS.map(id => ({
    id, title: AGENTS[id].title,
    methods: Object.entries(AGENTS[id].methods).map(([method, { title, note }]) => ({ id: method, title, note })),
  })))

  /** What the Add profile form shows as you type. `folder` is null until the person picks one, and is then suggested from the name. */
  ipcMain.handle('profile-draft', (_event, tool: unknown, name: unknown, folder: unknown, method: unknown) => {
    const agent = asTool(tool), typedName = String(name ?? ''), placeholder = suggestedFolder('', agent)
    const value = typeof folder === 'string' ? folder : typedName.trim() ? suggestedFolder(typedName, agent) : ''
    let command = ''
    try { command = signInPlan(home, value || placeholder, String(method ?? ''), agent).command } catch { /* no such method */ }
    return { folder: value, placeholder, command }
  })

  ipcMain.handle('account-folder', async event => {
    if (testRun) return presetFolder
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) return undefined
    const picked = await dialog.showOpenDialog(window, { title: 'Choose a folder for this profile', buttonLabel: 'Choose', defaultPath: home, properties: ['openDirectory', 'createDirectory', 'showHiddenFiles'] })
    return picked.canceled ? undefined : picked.filePaths[0]
  })

  ipcMain.handle('profile-edit', (_event, tool: unknown, id: unknown, name: unknown) => {
    try {
      const store = accountStores[asTool(tool)]
      const current = store.load().find(entry => entry.id === id)
      if (!current) return { error: 'That profile is no longer in the list.' }
      const profile = readProfile({ ...current, name })
      const problem = problemWith(profile, home, asTool(tool))
      if (problem) return { error: problem }
      store.save(profile)
      return { done: `Saved ${profile.name}.` }
    } catch (error) { return { error: message(error) } }
  })

  ipcMain.handle('profile-remove', (_event, tool: unknown, id: unknown) => {
    try {
      const store = accountStores[asTool(tool)]
      const folder = store.load().find(profile => profile.id === id)?.configDirectory
      store.remove(String(id))
      if (folder) hiddenFolders.set(folder, true)
      return { done: 'Profile removed from Loadout. Its folder and login were not touched.' }
    } catch (error) { return { error: message(error) } }
  })

  ipcMain.handle('profile-copy', (_event, tool: unknown, id: unknown, index: unknown) => {
    try {
      const profile = accountStores[asTool(tool)].load().find(entry => entry.id === id)
      const found = profile && !problemWith(profile, home, asTool(tool)) && typeof index === 'number' ? launchCommands(profile, process.platform, asTool(tool))[index] : undefined
      if (found) clipboard.writeText(found.command)
      return Boolean(found)
    } catch { return false }
  })
}
