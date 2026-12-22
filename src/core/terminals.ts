import path from 'node:path'

/**
 * How to open a terminal on Windows, best first. These run with the project as the working directory, and Windows
 * looks in the working directory first for a program named without a path, so every program here has its full path.
 */
export function windowsTerminals(env: NodeJS.ProcessEnv): { command: string; args: string[] }[] {
  const root = env.SystemRoot && path.win32.isAbsolute(env.SystemRoot) ? env.SystemRoot : 'C:\\Windows'
  const cmd = path.win32.join(root, 'System32', 'cmd.exe')
  const local = env.LOCALAPPDATA
  return [
    ...(local && path.win32.isAbsolute(local) ? [{ command: path.win32.join(local, 'Microsoft', 'WindowsApps', 'wt.exe'), args: ['-d', '.'] }] : []),
    { command: cmd, args: ['/c', 'start', '', cmd] },
  ]
}
