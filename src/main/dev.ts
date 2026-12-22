import { app } from 'electron'

// Switches for developing and test-driving the app. A packaged app ignores every one of them.
const dev = !app.isPackaged

/** Points the app at a made-up home folder, so nothing real is read or changed. */
export const fakeHome = dev ? process.env.LOADOUT_HOME || undefined : undefined
/** A scripted run: no system windows are opened and no terminal is started. */
export const testRun = dev && process.argv.includes('--loadout-test-run')
/** With a made-up home, what Import opens instead of asking. */
export const presetImport = fakeHome ? process.env.LOADOUT_IMPORT || undefined : undefined
/** In a scripted run, what the folder picker answers. */
export const presetFolder = testRun ? process.env.LOADOUT_PICK : undefined
