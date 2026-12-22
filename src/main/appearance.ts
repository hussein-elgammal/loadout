// Light, dark, or whatever the system uses.
import { ipcMain, nativeTheme } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { dataRoot } from './state'

type Appearance = 'system' | 'light' | 'dark'
const appearanceFile = () => path.join(dataRoot(), 'appearance.json')
const asAppearance = (value: unknown): Appearance => (value === 'light' || value === 'dark' ? value : 'system')

function savedAppearance(): Appearance {
  try { return asAppearance(JSON.parse(fs.readFileSync(appearanceFile(), 'utf8'))) } catch { return 'system' }
}

/** Puts the saved choice into effect. Called once, before the window opens. */
export function restore() { nativeTheme.themeSource = savedAppearance() }

export function register() {
  ipcMain.handle('appearance', (_event, value: unknown) => {
    if (value !== undefined && value !== null) {
      nativeTheme.themeSource = asAppearance(value)
      fs.mkdirSync(dataRoot(), { recursive: true })
      fs.writeFileSync(appearanceFile(), JSON.stringify(nativeTheme.themeSource))
    }
    return nativeTheme.themeSource
  })
}
