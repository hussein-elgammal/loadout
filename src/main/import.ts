// Bringing skills, agents, commands and servers in from a folder or a zip.
import { BrowserWindow, dialog, ipcMain } from 'electron'
import path from 'node:path'
import { discard, planImport, runsCode, scanImport, stage, type Scan } from '../core/importer'
import { offer, withdraw } from './changes'
import { presetImport } from './dev'
import { asPolicy, home, library, message } from './state'

let importing: Scan | undefined

export function dropImport() {
  if (importing) discard(importing.staged)
  importing = undefined
}

export function register() {
  // The person picks the source in the system's own window, so no path ever comes from the page.
  ipcMain.handle('import-pick', async (event, kind: unknown) => {
    dropImport()
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) return undefined
    // With a fake home, the source can be preset so a test run never has to browse the real disk.
    let source = presetImport
    if (!source) {
      // Only the Mac can offer folders and files in one window; elsewhere the page asks which first.
      const zip = { name: 'Zip archive', extensions: ['zip'] }
      const picked = await dialog.showOpenDialog(window, {
        message: 'Choose a folder or a .zip file with skills, agents, commands or MCP servers', buttonLabel: 'Review…',
        ...(kind === 'zip' ? { properties: ['openFile'], filters: [zip] } : kind === 'folder' ? { properties: ['openDirectory'] }
          : { properties: ['openFile', 'openDirectory'], filters: [zip] }),
      })
      source = picked.canceled ? undefined : picked.filePaths[0]
    }
    if (!source) return undefined
    try {
      const staged = stage(source, path.join(home, '.loadout', 'staging'))
      try { importing = scanImport(staged) } catch (error) { discard(staged); throw error }
    } catch (error) { return { error: message(error) } }
    return {
      source: importing.staged.sourceName,
      ignored: importing.ignored,
      candidates: importing.candidates.map(candidate => ({
        id: candidate.id, kind: candidate.kind, name: candidate.name, fileCount: candidate.fileCount,
        preview: candidate.preview, findings: candidate.findings, runsCode: runsCode(candidate),
      })),
    }
  })

  ipcMain.handle('import-preview', (_event, ids: unknown, policy: unknown, acknowledged: unknown) => {
    withdraw()
    if (!importing || !Array.isArray(ids)) return { error: 'Choose the folder or zip again.' }
    try {
      return offer(planImport(importing, ids.map(String), asPolicy(policy), acknowledged === true, library), dropImport)
    } catch (error) { return { error: message(error) } }
  })

  ipcMain.handle('import-close', () => dropImport())
}
