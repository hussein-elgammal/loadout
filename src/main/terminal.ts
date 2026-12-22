import { posixQuote } from '../core/shell'
import { windowsTerminals } from '../core/terminals'
import { testRun } from './dev'
import { app, shell } from 'electron'
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Opens a folder in the computer's default terminal without asking which one. Nothing is typed into it,
 * and the folder is passed as an argument or working directory, never inside a shell command.
 */
export async function openTerminal(folder: string): Promise<boolean> {
  if (process.platform === 'darwin') {
    const terminal = await macTerminal()
    return run('open', ['-a', terminal, folder])
  }
  if (process.platform === 'win32') {
    for (const { command, args } of windowsTerminals(process.env)) if (await start(command, args, folder)) return true
    return false
  }
  for (const command of [process.env.TERMINAL, 'x-terminal-emulator', 'gnome-terminal', 'konsole', 'xfce4-terminal', 'xterm']) {
    if (command && await start(command, [], folder)) return true
  }
  shell.beep()
  return false
}

/**
 * Runs one command in the default terminal, through the person's own shell so `claude` is found as it is for them.
 * Only macOS can do this without guessing at a terminal's options; elsewhere this returns false.
 */
export async function runInTerminal(command: string, title = 'Sign in'): Promise<boolean> {
  if (process.platform !== 'darwin') return false
  const file = path.join(fs.mkdtempSync(path.join(app.getPath('temp'), 'loadout-')), `${title}.command`)
  const quoted = posixQuote(command)
  fs.writeFileSync(file, `#!/bin/sh\nrm -f "$0"\nexec "\${SHELL:-/bin/zsh}" -ilc ${quoted}\n`, { mode: 0o700 })
  if (testRun) { console.log('would open', file); return true }
  return run('open', [file])
}

/**
 * macOS has no "default terminal" setting, but it records which app opens `.command` files, and that is the
 * terminal the person picked. This only asks the system for that app's location. Terminal is the fallback.
 */
function macTerminal(): Promise<string> {
  const probe = path.join(app.getPath('temp'), 'loadout-terminal-probe.command')
  fs.writeFileSync(probe, '')
  const script = 'function run(a) { ObjC.import("AppKit"); const u = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.fileURLWithPath(a[0])); return u.isNil() ? "" : ObjC.unwrap(u.path) }'
  return new Promise(done => execFile('osascript', ['-l', 'JavaScript', '-e', script, probe], { timeout: 5000 }, (error, stdout) => {
    const found = stdout.trim()
    done(!error && found.endsWith('.app') ? found : 'Terminal')
  }))
}

const run = (command: string, args: string[]) => new Promise<boolean>(done => execFile(command, args, error => done(!error)))

const start = (command: string, args: string[], cwd: string) => new Promise<boolean>(done => {
  const child = spawn(command, args, { cwd, detached: true, stdio: 'ignore' })
  child.once('error', () => done(false))
  child.once('spawn', () => { child.unref(); done(true) })
})
