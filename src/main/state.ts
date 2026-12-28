import { app } from 'electron'
import os from 'node:os'
import path from 'node:path'
import { TOOL_IDS, type Tool } from '../core/agents'
import type { History } from '../core/executor'
import type { Policy } from '../core/planner'
import type { Reviewed } from '../core/reviewed'
import { HiddenFolders, ProfileStore } from '../core/profiles'
import { libraryRoot } from '../core/scanner'
import type { Session } from '../core/sessions'
import type { Account, Snapshot } from '../core/types'
import { fakeHome } from './dev'

// What the handlers share. There is one copy of it, here; the other files read and change these fields.

export const home = fakeHome || os.homedir()
export const library = libraryRoot(home)
/** Where the app keeps its own files. A made-up home keeps them inside itself, so test runs never mix with real changes. */
export const dataRoot = () => (fakeHome ? path.join(home, '.loadout') : app.getPath('userData'))

export const session = {
  /** Every account on disk, including removed ones: safety checks need them all. */
  accounts: [] as Account[],
  /** The account on screen, and what was last read for it. */
  account: undefined as Account | undefined,
  snapshot: undefined as Snapshot | undefined,
  /** Created once the app is ready. */
  history: undefined as unknown as History,
  reviewed: undefined as unknown as Reviewed,
  /** Links of the details window on screen; the window asks for one by number. */
  listedLinks: [] as string[],
  /** Files and sessions the window may ask to open or resume, by the id it was given. */
  listedNotes: new Map<string, string>(),
  listedToolFiles: new Map<string, string>(),
  listedSessions: new Map<string, Session>(),
}

export const hiddenFolders = new HiddenFolders(home)
/** The accounts to offer: all of them except folders removed on the Profiles page. */
export function shownAccounts() {
  const hidden = hiddenFolders.list()
  return session.accounts.filter(entry => !entry.folder || !hidden.has(path.resolve(entry.folder)))
}

export const accountStores = Object.fromEntries(TOOL_IDS.map(tool => [tool, new ProfileStore(home, tool)])) as Record<Tool, ProfileStore>

export const findItem = (id: unknown) => session.snapshot?.items.find(entry => entry.id === id)
export const message = (error: unknown) => (error instanceof SyntaxError ? 'A file involved is not valid JSON, so Loadout will not edit it.' : error instanceof Error ? error.message : 'Something went wrong.')
export const asPolicy = (policy: unknown): Policy => (policy === 'keepBoth' || policy === 'overwrite' ? policy : 'fail')
