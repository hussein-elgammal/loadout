// Starts the app: opens the window and connects each part of the app to it.
import { app, BrowserWindow } from 'electron'
import path from 'node:path'
import { History } from '../core/executor'
import { Reviewed } from '../core/reviewed'
import * as appearance from './appearance'
import * as changes from './changes'
import * as imports from './import'
import * as items from './items'
import * as load from './load'
import * as market from './market'
import * as profiles from './profiles'
import { dataRoot, session } from './state'

for (const part of [load, items, changes, imports, market, profiles, appearance]) part.register()

function createWindow() {
  const window = new BrowserWindow({
    width: 1100,
    height: 720,
    minWidth: 860,
    minHeight: 560,
    title: 'Loadout',
    // On macOS the sidebar runs to the top of the window, as in the Mac app.
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  void window.loadFile(path.join(__dirname, '../renderer/index.html'))
}

void app.whenReady().then(() => {
  session.history = new History(path.join(dataRoot(), 'history'))
  session.reviewed = new Reviewed(path.join(dataRoot(), 'reviewed'))
  app.dock?.setIcon(path.join(app.getAppPath(), 'assets', 'icon.png'))
  appearance.restore()
  createWindow()
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
})
app.on('will-quit', imports.dropImport)
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
