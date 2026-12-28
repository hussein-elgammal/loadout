// What main sends to the window, and what the window may ask of it.
// The renderer files are plain scripts that share one scope, loaded in order by index.html. They must not use import or export.

interface UiItem { id: string; kind: string; name: string; detail?: string; enabled: boolean; access?: string; remote?: boolean; copyable?: boolean; scope: { level: string; project?: string } }
interface UiRow { item: UiItem; status: string; reason?: string }
interface UiProject { path: string; name: string; exists: boolean; scanned: boolean; hasOwnFiles: boolean }
interface UiState {
  accounts: { name: string; folder: string | null }[]
  current: string | null
  home: string
  mac: boolean
  categories: Record<string, string>
  items: UiItem[]
  projects: UiProject[]
  issues: { path: string; message: string }[]
  effective: Record<string, UiRow[]>
  history: { id: string; summary: string; createdAt: string }[]
  notes: UiNote[]
  sessions: UiSession[]
  budgets: Record<string, { tokens: number; parts: { label: string; tokens: number }[] }>
}
interface UiFinding { runsCode: boolean; text: string; usual?: boolean; partly?: boolean; lines?: { file?: string; line?: number; text: string }[] }
interface UiChanged { since?: string; reviewed: boolean; files: number; lost?: boolean }
interface UiChanges extends UiChanged { partly: boolean; list: { name: string; what: 'new' | 'changed' | 'removed' | 'unread'; added: number; lines: { line?: number; text: string }[] }[] }
interface UiDetails { description: string; path?: string; footprint?: { always: number; whenUsed: number; note?: string }; source?: { origin: string; facts: [string, string][]; links: { title: string; url: string }[] } }
interface UiTool { profile: string; id: string; name: string; folder: string; issues: string[]; items: { id: string; kind: string; name: string; detail: string; openable: boolean }[] }
interface UiNote { id: string; name: string; detail?: string; folder: string; projects: string[] }
interface UiSession { id: string; title: string; firstPrompt?: string; lastPrompt?: string; folder: string; projects: string[]; updatedAt: string; bytes: number }
interface UiDestination { key: string; group: string; title: string; detail: string; hint: string; level: string; work: boolean; operations: string[] }
interface UiCandidate { id: string; kind: string; name: string; fileCount: number; preview: string; findings: UiFinding[]; runsCode: boolean }
interface UiImport { source?: string; ignored?: string[]; candidates?: UiCandidate[]; error?: string }
interface UiListing { name: string; description: string; category?: string; version?: string; author?: string; homepage?: string; mentionsMCP: boolean; mentionsSkills: boolean }
interface UiCatalog { name: string; description?: string; plugins: UiListing[] }
interface UiPreview { planId?: number; summary?: string; lines?: { mark: string; text: string }[]; warnings?: string[]; error?: string; needsSecrets?: boolean }
interface UiResult { done?: string; error?: string }
type UiAccountTool = string
interface UiAgent { id: UiAccountTool; title: string; methods: { id: string; title: string; note: string }[] }
interface UiProfile { tool: UiAccountTool; id: string; name: string; command: string; configDirectory?: string; baseURL?: string; model?: string; opusModel?: string; sonnetModel?: string; haikuModel?: string; timeoutMilliseconds?: number; tokenKind?: string; extraEnvironment: Record<string, string>; problem?: string; commands: { title: string; command: string; note?: string }[] }
interface UiFoundSetup { tool: UiAccountTool; folder: string; name: string; projects: number }
interface UiProfiles { profiles: UiProfile[]; found: UiFoundSetup[]; error?: string }
declare const loadout: {
  profiles(): Promise<UiProfiles>
  accountFolder(): Promise<string | undefined>
  agents(): Promise<UiAgent[]>
  profileDraft(tool: UiAccountTool, name: string, folder: string | null, method: string): Promise<{ folder: string; placeholder: string; command: string }>
  accountAdd(input: object): Promise<UiResult>
  profileEdit(tool: UiAccountTool, id: string, name: string): Promise<UiResult>
  profileRemove(tool: UiAccountTool, id: string): Promise<UiResult>
  profileCopy(tool: UiAccountTool, id: string, index: number): Promise<boolean>
  load(folder: string | null): Promise<UiState>
  checks(): Promise<{ findings: Record<string, UiFinding[]>; changed: Record<string, UiChanged> }>
  changes(id: string): Promise<UiChanges | undefined>
  review(id: string): Promise<UiResult>
  reveal(id: string): Promise<void>
  allow(project: string): Promise<void>
  destinations(id: string): Promise<UiDestination[]>
  preview(id: string, key: string, operation: string, policy: string, allowSecrets: boolean): Promise<UiPreview>
  choices(id: string, project: string | null): Promise<string[]>
  manage(id: string, project: string | null, title: string): Promise<UiPreview>
  importPick(kind: 'any' | 'folder' | 'zip'): Promise<UiImport | undefined>
  importPreview(ids: string[], policy: string, acknowledged: boolean): Promise<UiPreview>
  importClose(): Promise<void>
  marketSources(): Promise<string[]>
  marketAdd(text: string): Promise<{ id?: string; error?: string }>
  marketRemove(id: string): Promise<void>
  marketLoad(id: string, force: boolean): Promise<{ catalog?: UiCatalog; error?: string }>
  marketOpen(id: string, plugin: string | null): Promise<void>
  marketCommands(id: string, plugin: string, destinations: (string | null)[]): Promise<{ title: string; command: string }[]>
  marketRun(id: string, plugin: string, destinations: (string | null)[]): Promise<boolean>
  marketCopy(id: string, plugin: string, destinations: (string | null)[], index: number): Promise<boolean>
  appearance(value: string | null): Promise<string>
  onChanged(run: () => void): void
  apply(planId: number): Promise<UiResult>
  undo(id: string): Promise<UiResult>
  open(id: string): Promise<string>
  tools(): Promise<UiTool[]>
  details(id: string): Promise<UiDetails | undefined>
  link(index: number): Promise<void>
  commands(id: string, project: string | null): Promise<string[]>
  copyCommand(id: string, project: string | null, title: string): Promise<boolean>
  projectFolder(project: string, what: 'open' | 'copy' | 'terminal'): Promise<boolean>
  resume(id: string): Promise<boolean>
}

const TITLES: Record<string, string> = { skill: 'Skills', agent: 'Agents', command: 'Commands', mcpServer: 'MCP Servers', plugin: 'Plugins', memory: 'Memory Files' }
const SCOPES: Record<string, string> = { user: 'Global', project: 'Project', local: 'Local', library: 'Library' }
