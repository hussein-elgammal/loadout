import fs from 'node:fs'
import path from 'node:path'

export interface Watched { folder: string; only?: string[] }

/** Tells the window when something it shows changed on disk. Folders are watched, so replaced files are seen. */
export function watcher(changed: () => void) {
  let watchers: fs.FSWatcher[] = []
  let timer: NodeJS.Timeout | undefined
  let watching = ''
  const soon = () => { clearTimeout(timer); timer = setTimeout(changed, 1000) }
  return (targets: Watched[]) => {
    // Rebuilt only when the folders differ, including one that was deleted and made again.
    const next = JSON.stringify(targets.map(({ folder }) => { try { return [folder, fs.statSync(folder).ino] } catch { return [folder] } }))
    if (next === watching) return
    watching = next
    for (const entry of watchers) entry.close()
    watchers = targets.flatMap(({ folder, only }) => {
      try {
        const entry = fs.watch(folder, (_event, name) => { if (!only || only.includes(path.basename(String(name)))) soon() })
        entry.on('error', () => entry.close())
        return [entry]
      } catch { return [] }
    })
  }
}
